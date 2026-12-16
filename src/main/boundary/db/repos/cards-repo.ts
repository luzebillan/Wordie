import { sql, type Kysely } from 'kysely';
import { createNewCardDefaults } from '../../../../domain/cards';
import { resolveTaxonomyTags } from '../../../../domain/cards/taxonomy';
import type { CardCounter, NewCardDefaults, NormalizedCardDraft } from '../../../../domain/cards';
import type { CardEntity, CardKind } from '../../../../shared/contracts/cards';
import type { SrsState, TaxonomyTag } from '../../../../shared/contracts/cards';
import { err, ok, type Result } from '../../../../shared/contracts/result';
import { zhLanguagePack } from '../../../../text/lang/zh';
import type { DbHandle, DbTransaction } from '../connection';
import { mapCardRowToEntity, serializeCardPayload } from '../mappers';
import { toDbError } from '../migrations';
import type { CardRow, DatabaseSchema } from '../schema';

type WriteBase = Readonly<{ draft: NormalizedCardDraft; embeddingBlob: Buffer; nowIso: string }>;
export type CardFilter = Readonly<{
  kind?: CardKind;
  state?: SrsState;
  tag?: TaxonomyTag;
  ids?: readonly number[];
  dueBeforeIso?: string;
  limit?: number;
}>;
export type InsertCardParams = WriteBase & Readonly<{ id?: number; initial?: NewCardDefaults }>;
export type UpdateCardParams = WriteBase & Readonly<{ id: number }>;
export type FtsSearchParams = CardFilter & Readonly<{ query: string }>;
export type CardEmbeddingRow = Readonly<{
  id: number;
  kind: CardKind;
  expression: string;
  meaning: string;
  embedding: Float32Array;
}>;
type DbExec = Kysely<DatabaseSchema> | DbTransaction;
type Res<T> = Promise<Result<T>>;
type CardsRes = Res<readonly CardEntity[]>;
type Ids = readonly number[];
type CounterCol = 'encounter_count' | 'use_count' | 'manual_review_count';

const CTR_COL: Readonly<Record<CardCounter, CounterCol>> = {
  encounterCount: 'encounter_count',
  useCount: 'use_count',
  manualReviewCount: 'manual_review_count',
};
const KINDS: Readonly<Record<string, CardKind>> = {
  useful_expression: 'useful_expression',
  daily_word: 'daily_word',
  glossary: 'glossary',
  ready_version: 'ready_version',
};
const EMB_COLS = ['id', 'kind', 'expression', 'meaning', 'embedding_blob'] as const;
const SRS_RESET = { state: 0, repetitions: 0, interval_days: 0, ease_factor: 2.5, lapses: 0 };
const noCard = (id: number): Result<never> =>
  err({ code: 'NOT_FOUND', entity: 'card', id, message: `Card ${String(id)} not found` });
const isEmpty = (f?: CardFilter): boolean =>
  f?.ids?.length === 0 || (f?.limit !== undefined && f.limit <= 0);
const tryRes = async <T>(action: string, fn: () => Res<T>): Res<T> => {
  try {
    return await fn();
  } catch (cause: unknown) {
    return toDbError(action, cause);
  }
};
const draftCols = (d: NormalizedCardDraft) => ({
  language_pair: d.languagePair,
  kind: d.kind,
  expression: d.expression,
  meaning: d.meaning,
  payload_json: serializeCardPayload(d),
  style: d.kind === 'useful_expression' ? d.style : null,
  syntactic_category: d.kind === 'ready_version' ? d.syntacticCategory : null,
  image_filename: d.kind === 'daily_word' ? (d.imageFilename ?? null) : null,
});
const loadTags = async (exec: DbExec, ids: Ids): Promise<Map<number, TaxonomyTag[]>> => {
  const map = new Map<number, TaxonomyTag[]>();
  if (ids.length === 0) return map;
  const q = exec.selectFrom('card_tags').select(['card_id', 'domain', 'field']);
  const rows = await q.where('card_id', 'in', ids).orderBy('domain').orderBy('field').execute();
  for (const { card_id, domain, field } of rows) {
    const list = map.get(card_id);
    if (list === undefined) map.set(card_id, [{ domain, field }]);
    else list.push({ domain, field });
  }
  return map;
};
const hydrate = async (exec: DbExec, rows: readonly CardRow[]): Res<CardEntity[]> => {
  if (rows.length === 0) return ok([]);
  const ids = rows.map((r) => r.id);
  const tagsMap = await loadTags(exec, ids);
  const out: CardEntity[] = [];
  for (const row of rows) {
    const mapped = mapCardRowToEntity(row, tagsMap.get(row.id) ?? []);
    if (!mapped.ok) return mapped;
    out.push(mapped.value);
  }
  return ok(out);
};
const hydrateOne = async (exec: DbExec, row: CardRow): Res<CardEntity> =>
  mapCardRowToEntity(row, (await loadTags(exec, [row.id])).get(row.id) ?? []);
const writeTagsAndFts = async (
  trx: DbTransaction,
  id: number,
  d: NormalizedCardDraft,
  del: boolean,
): Res<void> => {
  let indexed = d;
  if (del) {
    await trx.deleteFrom('card_tags').where('card_id', '=', id).execute();
    await trx.deleteFrom('cards_fts').where('rowid', '=', id).execute();
  }
  if (d.kind === 'glossary' && d.tags.length > 0) {
    const existing = await trx.selectFrom('taxonomy_fields').select(['domain', 'field']).execute();
    const tags = resolveTaxonomyTags(existing, d.tags);
    if (!tags.ok) return tags;
    indexed = { ...d, tags: tags.value };
    const tf = tags.value.map((t) => ({ ...t, sort_order: 0 }));
    const ins = trx.insertInto('taxonomy_fields').values(tf);
    await ins.onConflict((o) => o.columns(['domain', 'field']).doNothing()).execute();
    const ct = tags.value.map((t) => ({ card_id: id, ...t }));
    await trx.insertInto('card_tags').values(ct).execute();
  }
  const fts = { rowid: id, segmented_text: buildCardFtsText(indexed) };
  await trx.insertInto('cards_fts').values(fts).execute();
  return ok(undefined);
};

const filteredQuery = (db: DbHandle, f: CardFilter) => {
  let q = db.kysely.selectFrom('cards').selectAll('cards');
  if (f.kind !== undefined) q = q.where('cards.kind', '=', f.kind);
  if (f.state !== undefined) q = q.where('cards.state', '=', f.state);
  if (f.ids !== undefined) q = q.where('cards.id', 'in', f.ids);
  if (f.dueBeforeIso !== undefined) q = q.where('cards.next_review_date', '<=', f.dueBeforeIso);
  if (f.tag !== undefined) {
    const { domain, field } = f.tag;
    q = q.where((eb) => {
      const sub = eb.selectFrom('card_tags').select('card_id').whereRef('card_id', '=', 'cards.id');
      return eb.exists(sub.where('domain', '=', domain).where('field', '=', field));
    });
  }
  return f.limit !== undefined ? q.limit(f.limit) : q;
};

const queryAndHydrate = (
  db: DbHandle,
  action: string,
  f: CardFilter = {},
  match?: string,
): CardsRes =>
  tryRes(action, async () => {
    const q = filteredQuery(db, f);
    if (match !== undefined) {
      const j = q.innerJoin('cards_fts', 'cards_fts.rowid', 'cards.id');
      const m = j.where(sql<boolean>`cards_fts MATCH ${match}`);
      return hydrate(
        db.kysely,
        await m
          .orderBy(sql`bm25(cards_fts)`)
          .orderBy('cards.id')
          .execute(),
      );
    }
    const ord = f.dueBeforeIso !== undefined ? q.orderBy('cards.next_review_date') : q;
    return hydrate(db.kysely, await ord.orderBy('cards.id').execute());
  });

export const buildCardFtsText = (c: NormalizedCardDraft | CardEntity): string => {
  const parts: string[] = [c.expression, c.meaning];
  if (c.kind === 'useful_expression') {
    if (c.nuance !== undefined) parts.push(c.nuance);
    parts.push(...c.examples);
  } else if (c.kind === 'glossary') {
    parts.push(c.termCn, c.defCn, ...c.tags.flatMap((t) => [t.domain, t.field]));
  }
  return zhLanguagePack.ftsTokens(parts.join(' ')).join(' ');
};

export const syncCardsFts = (trx: DbTransaction, cardIds: Ids): Res<void> => {
  const ids = [...new Set(cardIds)];
  if (ids.length === 0) return Promise.resolve(ok(undefined));
  return tryRes('sync_cards_fts', async () => {
    await trx.deleteFrom('cards_fts').where('rowid', 'in', ids).execute();
    const rows = await trx.selectFrom('cards').selectAll().where('id', 'in', ids).execute();
    const ents = await hydrate(trx, rows);
    if (!ents.ok) return ents;
    if (ents.value.length > 0) {
      const vals = ents.value.map((c) => ({ rowid: c.id, segmented_text: buildCardFtsText(c) }));
      await trx.insertInto('cards_fts').values(vals).execute();
    }
    return ok(undefined);
  });
};

export const insertCard = (db: DbHandle, p: InsertCardParams): Res<CardEntity> =>
  db.runTransaction('insert_card', async (trx) => {
    const i = p.initial ?? createNewCardDefaults(p.nowIso);
    const vals = {
      ...(p.id !== undefined ? { id: p.id } : {}),
      ...draftCols(p.draft),
      embedding_blob: p.embeddingBlob,
      encounter_count: i.encounterCount,
      use_count: i.useCount,
      manual_review_count: i.manualReviewCount,
      state: i.state,
      repetitions: i.repetitions,
      interval_days: i.intervalDays,
      ease_factor: i.easeFactor,
      lapses: i.lapses,
      next_review_date: i.nextReviewDate,
      created_at: i.createdAt,
      updated_at: i.updatedAt,
    };
    const ins = trx.insertInto('cards').values(vals);
    const row = await ins.returningAll().executeTakeFirstOrThrow();
    const written = await writeTagsAndFts(trx, row.id, p.draft, false);
    return written.ok ? hydrateOne(trx, row) : written;
  });

export const getCardById = (db: DbHandle, id: number): Res<CardEntity> =>
  tryRes('get_card_by_id', async () => {
    const q = db.kysely.selectFrom('cards').selectAll();
    const row = await q.where('id', '=', id).executeTakeFirst();
    return row === undefined ? noCard(id) : hydrateOne(db.kysely, row);
  });
export const listCards = (db: DbHandle, f?: CardFilter): CardsRes =>
  isEmpty(f) ? Promise.resolve(ok([])) : queryAndHydrate(db, 'list_cards', f);
export const updateCard = (db: DbHandle, p: UpdateCardParams): Res<CardEntity> =>
  db.runTransaction('update_card', async (trx) => {
    const set = { ...draftCols(p.draft), embedding_blob: p.embeddingBlob, updated_at: p.nowIso };
    const upd = trx.updateTable('cards').set(set);
    const row = await upd.where('id', '=', p.id).returningAll().executeTakeFirst();
    if (row === undefined) return noCard(p.id);
    const written = await writeTagsAndFts(trx, p.id, p.draft, true);
    return written.ok ? hydrateOne(trx, row) : written;
  });
export const deleteCards = (db: DbHandle, ids: Ids): Res<Readonly<{ deletedCount: number }>> =>
  ids.length === 0
    ? Promise.resolve(ok({ deletedCount: 0 }))
    : db.runTransaction('delete_cards', async (trx) => {
        await trx.deleteFrom('cards_fts').where('rowid', 'in', ids).execute();
        const r = await trx.deleteFrom('cards').where('id', 'in', ids).executeTakeFirst();
        return ok({ deletedCount: Number(r.numDeletedRows) });
      });
export const resetCardsProgress = (
  db: DbHandle,
  ids: Ids,
  nowIso: string,
): Res<Readonly<{ resetCount: number }>> =>
  ids.length === 0
    ? Promise.resolve(ok({ resetCount: 0 }))
    : db.runTransaction('reset_cards_progress', async (trx) => {
        const s0 = { ...SRS_RESET, next_review_date: nowIso, updated_at: nowIso };
        const r = await trx.updateTable('cards').set(s0).where('id', 'in', ids).executeTakeFirst();
        return ok({ resetCount: Number(r.numUpdatedRows) });
      });
export const incrementCardCounter = (
  db: DbHandle,
  id: number,
  counter: CardCounter,
  nowIso: string,
): Res<CardEntity> =>
  db.runTransaction('increment_card_counter', async (trx) => {
    const col = CTR_COL[counter];
    const upd = trx
      .updateTable('cards')
      .set((eb) => ({ [col]: eb(col, '+', 1), updated_at: nowIso }));
    const row = await upd.where('id', '=', id).returningAll().executeTakeFirst();
    return row === undefined ? noCard(id) : hydrateOne(trx, row);
  });
export const getRandomCards = (db: DbHandle, limit: number, kind?: CardKind): CardsRes =>
  limit <= 0
    ? Promise.resolve(ok([]))
    : tryRes('get_random_cards', async () => {
        let q = db.kysely.selectFrom('cards').selectAll();
        if (kind !== undefined) q = q.where('kind', '=', kind);
        const ord = q.orderBy(sql`RANDOM()`);
        return hydrate(db.kysely, await ord.limit(limit).execute());
      });
export const searchCardsFts = (db: DbHandle, p: FtsSearchParams): CardsRes => {
  if (p.query.trim().length === 0) return listCards(db, p);
  const toks = isEmpty(p) ? [] : zhLanguagePack.ftsTokens(p.query);
  return toks.length === 0
    ? Promise.resolve(ok([]))
    : queryAndHydrate(db, 'search_cards_fts', p, toks.map((t) => `"${t}"*`).join(' '));
};
export const listCardEmbeddings = (
  db: DbHandle,
  filterKind?: CardKind,
): Res<readonly CardEmbeddingRow[]> =>
  tryRes('list_card_embeddings', async () => {
    let q = db.kysely.selectFrom('cards').select(EMB_COLS);
    if (filterKind !== undefined) q = q.where('kind', '=', filterKind);
    const out: CardEmbeddingRow[] = [];
    for (const r of await q.orderBy('id').execute()) {
      const kind = KINDS[r.kind];
      const b = r.embedding_blob;
      if (kind === undefined || b.byteLength !== 1536) {
        return toDbError('list_card_embeddings', `Corrupt row ${String(r.id)}`);
      }
      const embedding = new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
      out.push({ id: r.id, kind, expression: r.expression, meaning: r.meaning, embedding });
    }
    return ok(out);
  });
export const clearAllCards = (db: DbHandle): Res<void> =>
  db.runTransaction('clear_all_cards', async (trx) => {
    await trx.deleteFrom('cards_fts').execute();
    await trx.deleteFrom('cards').execute();
    return ok(undefined);
  });
