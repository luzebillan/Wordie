import { createHash } from 'node:crypto';
import { ok, type Result } from '../../../../shared/contracts/result';
import type { DbHandle } from '../connection';
import { toDbError } from '../migrations';

const limits = { corpus: 30, exercise: 10 };
type Kind = keyof typeof limits;
type History = Record<Kind, string[]>;

export function fingerprint(sentence: string): string {
  const normalized = sentence
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\p{P}\s]+/gu, ' ')
    .trim();
  return createHash('sha256').update(normalized).digest('hex');
}

export async function recentClozeHistory(db: DbHandle, cardId: number): Promise<Result<History>> {
  try {
    const rows = await db.kysely
      .selectFrom('cloze_history')
      .select(['kind', 'fingerprint'])
      .where('card_id', '=', cardId)
      .orderBy('id')
      .execute();
    const history: History = { corpus: [], exercise: [] };
    for (const row of rows) history[row.kind].push(row.fingerprint);
    return ok(history);
  } catch (cause) {
    return toDbError('read_cloze_history', cause);
  }
}

export async function rememberSentences(
  db: DbHandle,
  cardId: number,
  kind: Kind,
  sentences: readonly string[],
): Promise<Result<void>> {
  if (!sentences.length) return ok(undefined);
  const rows = sentences.map((text) => ({ card_id: cardId, kind, fingerprint: fingerprint(text) }));
  return db.runTransaction('remember_sentences', async (trx) => {
    // Replacing a reused fingerprint moves it to the newest position.
    await trx.replaceInto('cloze_history').values(rows).execute();
    const keep = trx
      .selectFrom('cloze_history')
      .select('id')
      .where('card_id', '=', cardId)
      .where('kind', '=', kind)
      .orderBy('id', 'desc')
      .limit(limits[kind]);
    await trx
      .deleteFrom('cloze_history')
      .where('card_id', '=', cardId)
      .where('kind', '=', kind)
      .where('id', 'not in', keep)
      .execute();
    return ok(undefined);
  });
}
