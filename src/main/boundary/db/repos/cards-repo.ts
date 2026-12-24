import { sql, type Kysely } from 'kysely';
import { createNewCardDefaults } from '../../../../domain/cards';
import { resolveTaxonomyTags } from '../../../../domain/cards/taxonomy';
import type { CardCounter, NewCardDefaults, NormalizedCardDraft } from '../../../../domain/cards';
import type { TagFilterToken } from '../../../../domain/search';
import type {
  CardEntity,
  CardKind,
  LibraryQueryResult,
  LibrarySort,
  RegisterStyle,
  SrsState,
  SyntacticCategory,
  TaxonomyTag,
} from '../../../../shared/contracts/cards';
import { err, ok, type Result } from '../../../../shared/contracts/result';
import { zhLanguagePack } from '../../../../text/lang/zh';
import type { DbHandle, DbTransaction } from '../connection';
import { mapCardRowToEntity, serializeCardPayload } from '../mappers';
import { toDbError } from '../migrations';
import type { CardMetaRow, DatabaseSchema } from '../schema';

type WriteBase = Readonly<{ draft: NormalizedCardDraft; embeddingBlob: Buffer; nowIso: string }>;
export type CardFilter = Readonly<{
  kind?: CardKind;
  state?: SrsState;
  tag?: TaxonomyTag;
  ids?: readonly number[];
  dueBeforeIso?: string;
  requeuedSinceIso?: string;
  limit?: number;
}>;
export type InsertCardParams = WriteBase & Readonly<{ id?: number; initial?: NewCardDefaults }>;
export type UpdateCardParams = WriteBase & Readonly<{ id: number }>;
export type FtsSearchParams = CardFilter & Readonly<{ query: string }>;
export type LibraryPageRepoParams = Readonly<{
  kind?: CardKind;
  state?: SrsState;
  queryState?: SrsState;
  domain?: string;
  field?: string;
  style?: RegisterStyle;
  syntacticCategory?: SyntacticCategory;
  withImageOnly?: boolean;
  dueBeforeIso?: string;
  tagFilters?: readonly TagFilterToken[];
  ftsText?: string;
  sort: LibrarySort;
  offset: number;
  limit: number;
}>;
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
const CARD_COLS = [
  'cards.id',
  'cards.language_pair',
  'cards.kind',
  'cards.expression',
  'cards.meaning',
  'cards.payload_json',
  'cards.style',
  'cards.syntactic_category',
  'cards.image_filename',
  'cards.encounter_count',
  'cards.use_count',
  'cards.manual_review_count',
  'cards.state',
  'cards.repetitions',
  'cards.interval_days',
  'cards.ease_factor',
  'cards.lapses',
  'cards.next_review_date',
  'cards.created_at',
  'cards.updated_at',
] as const;
const EMB_COLS = ['id', 'kind', 'expression', 'meaning', 'embedding_blob'] as const;
const EMPTY_STAGES: Readonly<Record<SrsState, number>> = { 0: 0, 1: 0, 2: 0, 3: 0 };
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
const hydrate = async (exec: DbExec, rows: readonly CardMetaRow[]): Res<CardEntity[]> => {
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
const hydrateOne = async (exec: DbExec, row: CardMetaRow): Res<CardEntity> =>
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
  let q = db.kysely.selectFrom('cards').select(CARD_COLS);
  if (f.kind !== undefined) q = q.where('cards.kind', '=', f.kind);
  if (f.state !== undefined) q = q.where('cards.state', '=', f.state);
  if (f.ids !== undefined) q = q.where('cards.id', 'in', f.ids);
  const due = f.dueBeforeIso,
    since = f.requeuedSinceIso;
  if (due !== undefined)
    q =
      since === undefined
        ? q.where('cards.next_review_date', '<=', due)
        : q.where(
            sql<boolean>`(cards.next_review_date <= ${due} OR (cards.state IN (1,3) AND EXISTS (SELECT 1 FROM review_logs WHERE card_id=cards.id AND reviewed_at BETWEEN ${since} AND ${due})))`,
          );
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
    const rows = await trx.selectFrom('cards').select(CARD_COLS).where('id', 'in', ids).execute();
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
    const q = db.kysely.selectFrom('cards').select(CARD_COLS);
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
        let q = db.kysely.selectFrom('cards').select(CARD_COLS);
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
const buildFtsMatch = (raw: string | undefined): string | null | undefined => {
  if (raw === undefined || raw.trim().length === 0) return undefined;
  const toks = zhLanguagePack.ftsTokens(raw);
  return toks.length === 0 ? null : toks.map((t) => `"${t}"*`).join(' ');
};

const startCardsQuery = (db: DbHandle) => db.kysely.selectFrom('cards');
type CardsSelect = ReturnType<typeof startCardsQuery>;

const applyTaxonomyWhere = (base: CardsSelect, p: LibraryPageRepoParams): CardsSelect => {
  let q = base;
  if (p.domain !== undefined) {
    const { domain, field } = p;
    q = q.where('cards.kind', '=', 'glossary').where((eb) => {
      let sub = eb
        .selectFrom('card_tags')
        .select('card_id')
        .whereRef('card_id', '=', 'cards.id')
        .where('domain', '=', domain);
      if (field !== undefined) sub = sub.where('field', '=', field);
      return eb.exists(sub);
    });
  }
  if (p.tagFilters === undefined || p.tagFilters.length === 0) return q;
  q = q.where('cards.kind', '=', 'glossary');
  for (const tf of p.tagFilters) {
    const field = tf.field.toLowerCase();
    const dom = tf.domain?.toLowerCase();
    q = q.where((eb) => {
      const sub = eb.selectFrom('card_tags').select('card_id').whereRef('card_id', '=', 'cards.id');
      const cond =
        dom !== undefined
          ? sql<boolean>`lower(domain) = ${dom} AND lower(field) = ${field}`
          : sql<boolean>`(lower(domain) = ${field} OR lower(field) = ${field})`;
      return eb.exists(sub.where(cond));
    });
  }
  return q;
};

const applyLibraryTagFilters = (db: DbHandle, p: LibraryPageRepoParams, match?: string) => {
  let q = applyTaxonomyWhere(startCardsQuery(db), p);
  if (p.kind !== undefined) q = q.where('cards.kind', '=', p.kind);
  if (p.queryState !== undefined) q = q.where('cards.state', '=', p.queryState);
  if (p.dueBeforeIso !== undefined) q = q.where('cards.next_review_date', '<=', p.dueBeforeIso);
  if (p.style !== undefined) {
    q = q.where('cards.kind', '=', 'useful_expression').where('cards.style', '=', p.style);
  }
  if (p.syntacticCategory !== undefined) {
    q = q
      .where('cards.kind', '=', 'ready_version')
      .where('cards.syntactic_category', '=', p.syntacticCategory);
  }
  if (p.withImageOnly === true) {
    q = q.where('cards.kind', '=', 'daily_word').where('cards.image_filename', 'is not', null);
  }
  if (match !== undefined) {
    return q
      .innerJoin('cards_fts', 'cards_fts.rowid', 'cards.id')
      .where(sql<boolean>`cards_fts MATCH ${match}`);
  }
  return q;
};

const toStageCounts = (
  rows: ReadonlyArray<{ state: number; count: number }>,
): Readonly<Record<SrsState, number>> => {
  const counts: Record<SrsState, number> = { 0: 0, 1: 0, 2: 0, 3: 0 };
  for (const row of rows) {
    if (row.state === 0 || row.state === 1 || row.state === 2 || row.state === 3) {
      counts[row.state] = row.count;
    }
  }
  return counts;
};

const applyLibraryOrder = (q: ReturnType<typeof applyLibraryTagFilters>, sort: LibrarySort) => {
  if (sort === 'oldest') return q.orderBy('cards.created_at', 'asc').orderBy('cards.id', 'asc');
  if (sort === 'expression_asc') {
    return q.orderBy(sql`cards.expression COLLATE NOCASE`, 'asc').orderBy('cards.id', 'asc');
  }
  if (sort === 'due_soonest') {
    return q.orderBy('cards.next_review_date', 'asc').orderBy('cards.id', 'desc');
  }
  if (sort === 'used_most') {
    return q.orderBy('cards.use_count', 'desc').orderBy('cards.id', 'desc');
  }
  return q.orderBy('cards.created_at', 'desc').orderBy('cards.id', 'desc');
};

export const queryLibraryPage = (
  db: DbHandle,
  p: LibraryPageRepoParams,
): Res<LibraryQueryResult> => {
  const match = buildFtsMatch(p.ftsText);
  if (match === null) {
    return Promise.resolve(
      ok({ items: [], totalFiltered: 0, hasMore: false, stageCounts: EMPTY_STAGES }),
    );
  }
  return tryRes('query_library_page', async () => {
    const countRows = await applyLibraryTagFilters(db, p, match)
      .select(['cards.state', sql<number>`count(*)`.as('count')])
      .groupBy('cards.state')
      .execute();
    const stageCounts = toStageCounts(countRows);
    const totalFiltered =
      p.state !== undefined
        ? stageCounts[p.state]
        : stageCounts[0] + stageCounts[1] + stageCounts[2] + stageCounts[3];
    if (totalFiltered === 0 || p.limit <= 0 || p.offset >= totalFiltered) {
      return ok({ items: [], totalFiltered, hasMore: false, stageCounts });
    }
    let pageQ = applyLibraryTagFilters(db, p, match);
    if (p.state !== undefined) pageQ = pageQ.where('cards.state', '=', p.state);
    const rows = await applyLibraryOrder(pageQ, p.sort)
      .select(CARD_COLS)
      .limit(p.limit)
      .offset(p.offset)
      .execute();
    const hydrated = await hydrate(db.kysely, rows);
    if (!hydrated.ok) return hydrated;
    return ok({
      items: hydrated.value,
      totalFiltered,
      hasMore: p.offset + hydrated.value.length < totalFiltered,
      stageCounts,
    });
  });
};

export const clearAllCards = (db: DbHandle): Res<void> =>
  db.runTransaction('clear_all_cards', async (trx) => {
    await trx.deleteFrom('cards_fts').execute();
    await trx.deleteFrom('cards').execute();
    return ok(undefined);
  });
