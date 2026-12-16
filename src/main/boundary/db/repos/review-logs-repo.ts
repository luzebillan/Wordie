import { sql } from 'kysely';
import { z } from 'zod';
import { logicalDayAt3AM } from '../../../../domain/srs';
import type { CardEntity } from '../../../../shared/contracts/cards';
import type { ReviewRating } from '../../../../shared/contracts/ipc';
import { err, ok, type Result } from '../../../../shared/contracts/result';
import type { DbHandle, DbTransaction } from '../connection';
import {
  mapCardRowToEntity,
  mapReviewLogRow,
  serializePreviousState,
  type PreviousSrsState,
  type ReviewLogRecord,
} from '../mappers';
import { toDbError } from '../migrations';

type ReviewBase = Readonly<{
  cardId: number;
  rating: ReviewRating;

  reviewedAt: string;
}>;
export type RecordReviewParams = ReviewBase & Readonly<{ nextSrs: PreviousSrsState }>;
export type RecordReviewResult = Readonly<{ card: CardEntity; reviewLog: ReviewLogRecord }>;
export type ImportReviewLogParams = ReviewBase &
  Readonly<{
    id?: number;
    isFirstTry: boolean;
    isCorrect: boolean;
    previousState: PreviousSrsState;
  }>;
type ReviewLogFilter = Readonly<{ cardId?: number; sinceIso?: string; limit?: number }>;
type Res<T> = Promise<Result<T>>;
const notFound = (entity: 'card' | 'review_log', id: number): Result<never> =>
  err({ code: 'NOT_FOUND', entity, id, message: `${entity} ${String(id)} not found` });

const insertLogInTx = async (
  trx: DbTransaction,
  p: ImportReviewLogParams,
): Res<ReviewLogRecord> => {
  const ins = trx.insertInto('review_logs').values({
    ...(p.id !== undefined ? { id: p.id } : {}),
    card_id: p.cardId,
    rating: p.rating,
    is_correct: p.isCorrect ? 1 : 0,
    is_first_try: p.isFirstTry ? 1 : 0,
    reviewed_at: p.reviewedAt,
    previous_state_json: serializePreviousState(p.previousState),
  });
  return mapReviewLogRow(await ins.returningAll().executeTakeFirstOrThrow());
};

const setSrsInTx = async (
  trx: DbTransaction,
  cardId: number,
  s: PreviousSrsState,
  nowIso: string,
): Res<CardEntity> => {
  const upd = trx.updateTable('cards').set({
    state: s.state,
    repetitions: s.repetitions,
    interval_days: s.intervalDays,
    ease_factor: s.easeFactor,
    lapses: s.lapses,
    next_review_date: s.nextReviewDate,
    updated_at: nowIso,
  });
  const row = await upd.where('id', '=', cardId).returningAll().executeTakeFirst();
  if (row === undefined) return notFound('card', cardId);
  const tags = await trx
    .selectFrom('card_tags')
    .select(['domain', 'field'])
    .where('card_id', '=', cardId)
    .orderBy('domain')
    .orderBy('field')
    .execute();
  return mapCardRowToEntity(row, tags);
};

export const recordReview = (db: DbHandle, p: RecordReviewParams): Res<RecordReviewResult> =>
  db.runTransaction('record_review', async (trx) => {
    const q = trx.selectFrom('cards').selectAll();
    const curRow = await q.where('id', '=', p.cardId).executeTakeFirst();
    if (curRow === undefined) return notFound('card', p.cardId);
    const cur = mapCardRowToEntity(curRow);
    if (!cur.ok) return cur;
    const { state, repetitions, intervalDays, easeFactor, lapses, nextReviewDate } = cur.value;
    const previousState = { state, repetitions, intervalDays, easeFactor, lapses, nextReviewDate };
    const updated = await setSrsInTx(trx, p.cardId, p.nextSrs, p.reviewedAt);
    if (!updated.ok) return updated;
    const prior = await trx
      .selectFrom('review_logs')
      .select('id')
      .where('card_id', '=', p.cardId)
      .where('reviewed_at', '>=', logicalDayAt3AM(new Date(p.reviewedAt), 0))
      .where('reviewed_at', '<=', p.reviewedAt)
      .limit(1)
      .executeTakeFirst();
    const log = await insertLogInTx(trx, {
      cardId: p.cardId,
      rating: p.rating,
      isCorrect: p.rating !== 'forgot',
      isFirstTry: prior === undefined,
      reviewedAt: p.reviewedAt,
      previousState,
    });
    return log.ok ? ok({ card: updated.value, reviewLog: log.value }) : log;
  });

export const undoReview = (db: DbHandle, reviewLogId: number, nowIso: string): Res<CardEntity> =>
  db.runTransaction('undo_review', async (trx) => {
    const q = trx.selectFrom('review_logs').selectAll();
    const logRow = await q.where('id', '=', reviewLogId).executeTakeFirst();
    if (logRow === undefined) return notFound('review_log', reviewLogId);
    const parsed = mapReviewLogRow(logRow);
    if (!parsed.ok) return parsed;
    const later = await trx
      .selectFrom('review_logs')
      .select('id')
      .where('card_id', '=', parsed.value.cardId)
      .where('id', '>', reviewLogId)
      .limit(1)
      .executeTakeFirst();
    if (later !== undefined) {
      const message = 'Undo the most recent review of this card first.';
      return err({ code: 'VALIDATION_ERROR', issues: [{ path: 'reviewLogId', message }], message });
    }
    const restored = await setSrsInTx(trx, parsed.value.cardId, parsed.value.previousState, nowIso);
    if (!restored.ok) return restored;
    await trx.deleteFrom('review_logs').where('id', '=', reviewLogId).execute();
    return restored;
  });

export const listReviewLogs = async (
  db: DbHandle,
  f: ReviewLogFilter = {},
): Res<readonly ReviewLogRecord[]> => {
  if (f.limit !== undefined && f.limit <= 0) return ok([]);
  try {
    let q = db.kysely.selectFrom('review_logs').selectAll();
    if (f.cardId !== undefined) q = q.where('card_id', '=', f.cardId);
    if (f.sinceIso !== undefined) q = q.where('reviewed_at', '>=', f.sinceIso);
    q = q.orderBy('reviewed_at', 'desc').orderBy('id', 'desc');
    if (f.limit !== undefined) q = q.limit(f.limit);
    const out: ReviewLogRecord[] = [];
    for (const row of await q.execute()) {
      const mapped = mapReviewLogRow(row);
      if (!mapped.ok) return mapped;
      out.push(mapped.value);
    }
    return ok(out);
  } catch (cause: unknown) {
    return toDbError('list_review_logs', cause);
  }
};

export const importReviewLog = (db: DbHandle, p: ImportReviewLogParams): Res<ReviewLogRecord> =>
  db.runTransaction('import_review_log', (trx) => insertLogInTx(trx, p));

const count = z.number().int().nonnegative();
const dailyRow = z.object({
  kind: z.enum(['useful_expression', 'daily_word', 'glossary', 'ready_version']),
  total: count,
  due: count,
  reviewedToday: count,
  attempted: count,
  correct: count,
  nextDueAt: z.string().datetime().nullable(),
});
export async function readDailyStats(
  db: DbHandle,
  since: string,
  now: string,
): Res<readonly z.infer<typeof dailyRow>[]> {
  try {
    const result = await sql`WITH attempts AS (
 SELECT card_id, rating, row_number() OVER (PARTITION BY card_id ORDER BY reviewed_at,id) AS position
 FROM review_logs WHERE reviewed_at BETWEEN ${since} AND ${now}
), daily AS (
 SELECT c.kind,c.next_review_date,a.rating,
 (c.next_review_date <= ${now} OR (c.state IN (1,3) AND a.card_id IS NOT NULL)) AS pending
 FROM cards c LEFT JOIN attempts a ON a.card_id=c.id AND a.position=1
)
SELECT kind, count(*) AS total, sum(pending) AS due,
 count(rating) FILTER (WHERE NOT pending) AS reviewedToday,
 count(rating) AS attempted, count(*) FILTER (WHERE rating <> 'forgot') AS correct,
 min(next_review_date) FILTER (WHERE NOT pending) AS nextDueAt
 FROM daily GROUP BY kind`.execute(db.kysely);
    return ok(z.array(dailyRow).parse(result.rows));
  } catch (cause: unknown) {
    return toDbError('daily_stats', cause);
  }
}
