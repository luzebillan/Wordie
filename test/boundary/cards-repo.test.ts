import { afterEach, describe, expect, it } from 'vitest';
import { createNewCardDefaults, validateCreateCardInput } from '../../src/domain/cards';
import type { CardCounter, NewCardDefaults, NormalizedCardDraft } from '../../src/domain/cards';
import { openDatabase } from '../../src/main/boundary/db/connection';
import type { DbHandle, DbTransaction } from '../../src/main/boundary/db/connection';
import { serializePreviousState } from '../../src/main/boundary/db/mappers';
import * as C from '../../src/main/boundary/db/repos/cards-repo';
import type { CardEntity, CardKind, SrsState, TaxonomyTag } from '../../src/shared/contracts/cards';
import { ok, type Result } from '../../src/shared/contracts/result';

const [T0, T1] = ['2026-11-23T08:00:00.000Z', '2026-11-24T08:00:00.000Z'];
const [T2, T3] = ['2026-11-25T08:00:00.000Z', '2026-11-26T08:00:00.000Z'];
const [T4, IMG] = ['2026-11-27T08:00:00.000Z', 'img_1700000000000_0123abcd.png'];
const TAG_ML: TaxonomyTag = { domain: 'CompSci', field: 'ML' };
const TAG_DB: TaxonomyTag = { domain: 'Systems', field: 'Storage' };
const CTRS: readonly CardCounter[] = ['encounterCount', 'useCount', 'manualReviewCount'];
const [D0, S0, S2]: [NewCardDefaults, SrsState, SrsState] = [createNewCardDefaults(T0), 0, 2];
const U_A = { kind: 'useful_expression', expression: 'café racer', definition: 'vintage bike' };
const U_IN = { ...U_A, nuance: 'résumé note', examples: ['A café racer parked.'], style: 'Formal' };
const D_IN = { kind: 'daily_word', promptZh: '咖啡杯', candidates: ['mug'], imageFilename: IMG };
const G_A = { kind: 'glossary', termCn: '人工智能', termEn: 'artificial intelligence' };
const G_IN = { ...G_A, defCn: '机器模拟', defEn: 'machine mind', tags: [TAG_ML] };
const R_A = { kind: 'ready_version', sourceZh: '清晨漫步', translationsEn: ['morning stroll'] };
const R_IN = { ...R_A, syntacticCategory: 'Noun Phrase' };
const I_CNT = { encounterCount: 4, useCount: 2, manualReviewCount: 1, lapses: 1 };
const I_SRS = { state: S2, repetitions: 3, intervalDays: 12, easeFactor: 2.35 };
const INIT2: NewCardDefaults = { ...D0, ...I_CNT, ...I_SRS, nextReviewDate: T2, updatedAt: T1 };
const LOG_COLS = 'card_id,rating,is_correct,is_first_try,reviewed_at,previous_state_json';
const LOG_SQL = `INSERT INTO review_logs(${LOG_COLS}) VALUES(?,?,?,?,?,?)`;
const handles: DbHandle[] = [];

afterEach(async () => {
  for (const h of handles.splice(0)) if (h.sqlite.open) await h.close();
});

const okVal = <T>(res: Result<T>): T => {
  expect(res.ok).toBe(true);
  if (!res.ok) throw new Error(`${res.error.code}: ${res.error.message}`);
  return res.value;
};
const openMem = (): DbHandle => {
  const h = okVal(openDatabase(':memory:'));
  return (handles.push(h), h);
};
const noCard = (res: Result<unknown>, id: number): void => {
  expect(res.ok).toBe(false);
  if (!res.ok) expect(res.error).toMatchObject({ code: 'NOT_FOUND', entity: 'card', id });
};
const blob = (v: number): Buffer => {
  const a = new Float32Array(384);
  [a[0], a[1], a[383]] = [v, -v / 2, v + 0.5];
  return Buffer.from(a.buffer, a.byteOffset, a.byteLength);
};
const draftOf = (x: unknown): NormalizedCardDraft => okVal(validateCreateCardInput(x));
type Extra = Partial<Omit<C.InsertCardParams, 'draft'>>;
const seed = async (db: DbHandle, x: unknown, ext: Extra = {}): Promise<CardEntity> => {
  const base = { draft: draftOf(x), embeddingBlob: blob(0.25), nowIso: T0 };
  const p: C.InsertCardParams = { ...base, ...ext };
  return okVal(await C.insertCard(db, p));
};
const cnt = (db: DbHandle, ts: string): number[] => {
  const one = (t: string) => db.sqlite.prepare<[], { n: number }>(`SELECT COUNT(*) n FROM ${t}`);
  return ts.split(' ').map((t) => one(t).get()?.n ?? -1);
};

describe('insertCard, getCardById, and listCardEmbeddings', () => {
  it('inserts all 4 kinds, explicit id/initial state, and exact 384-d embeddings', async () => {
    const db = openMem();
    const seeded: CardEntity[] = [];
    for (const input of [U_IN, D_IN, G_IN, R_IN]) {
      const card = await seed(db, input);
      seeded.push(card);
      const want = { id: card.id, ...D0, ...draftOf(input) };
      expect(okVal(await C.getCardById(db, card.id))).toStrictEqual(want);
    }
    noCard(await C.getCardById(db, 9999), 9999);
    const expCard = await seed(db, U_IN, { id: 42, initial: INIT2 });
    const wantExp = { id: 42, ...INIT2, ...draftOf(U_IN) };
    expect(okVal(await C.getCardById(db, 42))).toStrictEqual(wantExp);
    const rows: readonly C.CardEmbeddingRow[] = okVal(await C.listCardEmbeddings(db));
    const f = rows[0];
    expect([expCard.id, rows.length, f?.id]).toEqual([42, 5, seeded[0]?.id]);
    expect([f?.kind, f?.expression]).toEqual(['useful_expression', 'café racer']);
    expect([f?.meaning, f?.embedding instanceof Float32Array]).toEqual(['vintage bike', true]);
    expect([f?.embedding.length, f?.embedding[0], f?.embedding[1], f?.embedding[383]]).toEqual([
      384, 0.25, -0.125, 0.75,
    ]);
  });

  it('rolls back atomically on invalid embeddingBlob length', async () => {
    const db = openMem();
    const draft = draftOf({ ...G_IN, tags: [TAG_DB] });
    const res = await C.insertCard(db, { draft, embeddingBlob: Buffer.alloc(100), nowIso: T0 });
    expect(res.ok).toBe(false);
    if (!res.ok && res.error.code === 'DB_ERROR') {
      expect(res.error.action).toBe('insert_card');
      expect(res.error.sqliteCode).toMatch(/^SQLITE_CONSTRAINT/);
    } else expect.unreachable('Expected DB_ERROR');
    expect(cnt(db, 'cards taxonomy_fields card_tags cards_fts')).toEqual([0, 0, 0, 0]);
  });
});

describe('listCards, getRandomCards, and updateCard', () => {
  it('filters by kind, state, tag, ids, dueBeforeIso, limit, and samples random', async () => {
    const db = openMem();
    const c1 = await seed(db, U_IN, { initial: { ...D0, nextReviewDate: T1 } });
    const c2 = await seed(db, G_IN, { initial: { ...D0, state: S2, nextReviewDate: T0 } });
    const c3 = await seed(db, G_IN, { initial: { ...D0, nextReviewDate: T1 } });
    const c4 = await seed(db, R_IN, { initial: { ...D0, state: S2, nextReviewDate: T2 } });
    const ids = async (f?: C.CardFilter) => okVal(await C.listCards(db, f)).map((c) => c.id);
    const kind: CardKind = 'glossary';
    expect(await ids()).toHaveLength(4);
    expect(await ids({ kind })).toEqual([c2.id, c3.id]);
    expect(await ids({ state: S2 })).toEqual([c2.id, c4.id]);
    expect(await ids({ tag: TAG_ML })).toEqual([c2.id, c3.id]);
    expect(await ids({ ids: [c3.id, c1.id] })).toEqual([c1.id, c3.id]);
    expect(await ids({ ids: [] })).toEqual([]);
    expect(await ids({ dueBeforeIso: T1 })).toEqual([c2.id, c1.id, c3.id]);
    expect(await ids({ dueBeforeIso: T1, limit: 2 })).toEqual([c2.id, c1.id]);
    expect(okVal(await C.getRandomCards(db, 0))).toEqual([]);
    expect(okVal(await C.getRandomCards(db, -1))).toEqual([]);
    expect(okVal(await C.getRandomCards(db, 2))).toHaveLength(2);
    const rg = okVal(await C.getRandomCards(db, 5, 'glossary'));
    expect(rg.map((c) => c.kind)).toEqual(['glossary', 'glossary']);
  });

  it('updates fields, tags, and embedding while preserving SRS and counters', async () => {
    const db = openMem();
    const c = await seed(db, G_IN, { initial: INIT2 });
    const draft = draftOf({ ...G_IN, termEn: 'neural net', tags: [TAG_DB] });
    const p: C.UpdateCardParams = { id: c.id, draft, embeddingBlob: blob(0.5), nowIso: T3 };
    const upd = okVal(await C.updateCard(db, p));
    expect(upd).toStrictEqual({ id: c.id, ...INIT2, ...draft, updatedAt: T3 });
    expect(okVal(await C.listCardEmbeddings(db))[0]?.embedding[0]).toBe(0.5);
    noCard(await C.updateCard(db, { ...p, id: 9999 }), 9999);
  });
});

describe('counters, progress reset, deleteCards, and clearAllCards', () => {
  it('increments counters, resets SRS, cascades deletes, and clears cards only', async () => {
    const db = openMem();
    const card = await seed(db, G_IN, { initial: INIT2 });
    await db.kysely.insertInto('settings').values({ key: 'theme', value: '"dark"' }).execute();
    const s0 = { state: S0, repetitions: 0, intervalDays: 0, easeFactor: 2.5, lapses: 0 };
    const prev = serializePreviousState({ ...s0, nextReviewDate: T0 });
    const addLog = (cid: number) => db.sqlite.prepare(LOG_SQL).run(cid, 'good', 1, 1, T1, prev);
    addLog(card.id);
    let cur = card;
    for (const ctr of CTRS) cur = okVal(await C.incrementCardCounter(db, card.id, ctr, T3));
    expect([cur.encounterCount, cur.useCount, cur.manualReviewCount]).toEqual([5, 3, 2]);
    expect(cur.updatedAt).toBe(T3);
    noCard(await C.incrementCardCounter(db, 9999, 'useCount', T3), 9999);
    expect(okVal(await C.resetCardsProgress(db, [card.id], T4))).toStrictEqual({ resetCount: 1 });
    const r = okVal(await C.getCardById(db, card.id));
    expect(r).toMatchObject({ ...s0, nextReviewDate: T4, updatedAt: T4 });
    expect([r.encounterCount, r.useCount, r.manualReviewCount]).toEqual([5, 3, 2]);
    expect(r.expression).toBe(card.expression);
    expect(okVal(await C.deleteCards(db, [card.id]))).toStrictEqual({ deletedCount: 1 });
    expect(cnt(db, 'cards cards_fts card_tags review_logs')).toEqual([0, 0, 0, 0]);
    addLog((await seed(db, G_IN)).id);
    expect(await C.clearAllCards(db)).toStrictEqual(ok(undefined));
    expect(cnt(db, 'cards card_tags review_logs cards_fts settings')).toEqual([0, 0, 0, 0, 1]);
  });
});

describe('FTS5 CJK unigram, Latin diacritic, and syncCardsFts', () => {
  it('segments text, searches diacritics/CJK/tags, updates/deletes, and filters', async () => {
    const db = openMem();
    const [uCard, gCard] = [await seed(db, U_IN), await seed(db, G_IN)];
    const uToks = C.buildCardFtsText(draftOf(U_IN)).toLowerCase().split(/\s+/);
    const gToks = C.buildCardFtsText(gCard).toLowerCase().split(/\s+/);
    expect(uToks).toEqual(expect.arrayContaining(['cafe', 'vintage', 'resume', 'parked']));
    expect(gToks).toEqual(expect.arrayContaining(['人', '智', '机', 'machine', 'compsci', 'ml']));
    const fts = async (p: C.FtsSearchParams) =>
      okVal(await C.searchCardsFts(db, p)).map((c) => c.id);
    const q = (query: string) => fts({ query });
    expect([await q('cafe'), await q('智')]).toEqual([[uCard.id], [gCard.id]]);
    expect([await q('人工智能'), await q('CompSci')]).toEqual([[gCard.id], [gCard.id]]);
    expect([await q('caf'), await q('resum'), await q('comp')]).toEqual([
      [uCard.id],
      [uCard.id],
      [gCard.id],
    ]);
    const sf: C.FtsSearchParams = { query: '', kind: 'glossary', tag: TAG_ML, dueBeforeIso: T1 };
    expect(await fts({ ...sf, limit: 5 })).toEqual([gCard.id]);
    expect(await C.searchCardsFts(db, { query: '!!!' })).toStrictEqual(ok([]));
    const draft = draftOf({ ...G_IN, termCn: '量子计算', tags: [TAG_DB] });
    okVal(await C.updateCard(db, { id: gCard.id, draft, embeddingBlob: blob(0.5), nowIso: T1 }));
    expect([await q('人工智能'), await q('ML')]).toEqual([[], []]);
    expect([await q('量子'), await q('Storage')]).toEqual([[gCard.id], [gCard.id]]);
    okVal(await C.deleteCards(db, [gCard.id]));
    expect(await q('量子')).toEqual([]);
  });

  it('rebuilds cleared cards_fts rows via syncCardsFts inside a transaction', async () => {
    const db = openMem();
    const card = await seed(db, G_IN);
    await db.kysely.deleteFrom('cards_fts').execute();
    expect(okVal(await C.searchCardsFts(db, { query: '智' }))).toEqual([]);
    const run = (trx: DbTransaction) => C.syncCardsFts(trx, [card.id]);
    expect(await db.runTransaction('sync_fts', run)).toStrictEqual(ok(undefined));
    expect(okVal(await C.searchCardsFts(db, { query: '智' })).map((c) => c.id)).toEqual([card.id]);
  });
});
