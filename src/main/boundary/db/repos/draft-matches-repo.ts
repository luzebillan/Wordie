import { sql } from 'kysely';
import type { CardKind, CardEntity } from '../../../../shared/contracts/cards';
import { ok, type Result } from '../../../../shared/contracts/result';
import { zhLanguagePack } from '../../../../text/lang/zh';
import type { DbHandle } from '../connection';
import { toDbError } from '../migrations';
import { listCards } from './cards-repo';
export async function draftTextMatches(
  db: DbHandle,
  terms: readonly string[],
  kind: CardKind,
): Promise<Result<readonly { card: CardEntity; exact: boolean }[]>> {
  const groups = terms
    .map((t) =>
      zhLanguagePack
        .ftsTokens(t)
        .slice(0, 16)
        .map((token) => '"' + token + '"*')
        .join(' '),
    )
    .filter(Boolean);
  try {
    // Literal equality includes punctuation-only terms and individual translations that FTS may miss.
    const values = sql.join(terms);
    const exact = sql<boolean>`(cards.expression COLLATE NOCASE IN (${values})
 OR (cards.kind IN ('daily_word','ready_version') AND cards.meaning COLLATE NOCASE IN (${values}))
 OR (cards.kind='glossary' AND json_extract(cards.payload_json,'$.termCn') COLLATE NOCASE IN (${values}))
 OR (cards.kind IN ('daily_word','ready_version') AND EXISTS (
 SELECT 1 FROM json_each(cards.payload_json, CASE cards.kind WHEN 'daily_word' THEN '$.candidates' ELSE '$.translationsEn' END) WHERE value COLLATE NOCASE IN (${values}))))`;
    const rows = await db.kysely
      .selectFrom('cards')
      .select('id')
      .where(exact)
      .orderBy(sql`cards.kind=${kind}`, 'desc')
      .orderBy('cards.id', 'desc')
      .limit(6)
      .execute();
    const ids = rows.map((r) => r.id);
    const pinned = new Set(ids);
    if (groups.length > 0 && ids.length < 6) {
      const partial = await db.kysely
        .selectFrom('cards_fts')
        .innerJoin('cards', 'cards.id', 'cards_fts.rowid')
        .select('cards.id')
        .where(sql<boolean>`cards_fts MATCH ${groups.join(' OR ')}`)
        .orderBy(sql`cards.kind=${kind}`, 'desc')
        .orderBy(sql`bm25(cards_fts)`)
        .orderBy('cards.id')
        .limit(24)
        .execute();
      ids.push(...partial.map((row) => row.id).filter((id) => !pinned.has(id)));
    }
    if (ids.length === 0) return ok([]);
    const cards = await listCards(db, { ids });
    if (!cards.ok) return cards;
    const byId = new Map(cards.value.map((card) => [card.id, card]));
    return ok(
      ids.flatMap((id) => {
        const card = byId.get(id);
        return card === undefined ? [] : [{ card, exact: pinned.has(id) }];
      }),
    );
  } catch (cause: unknown) {
    return toDbError('draft_text_matches', cause);
  }
}
