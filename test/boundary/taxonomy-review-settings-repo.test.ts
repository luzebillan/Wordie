import { afterEach, describe, expect, it } from 'vitest';
import { validateCreateCardInput } from '../../src/domain/cards';
import { openDatabase, type DbHandle } from '../../src/main/boundary/db/connection';
import type { PreviousSrsState, ReviewLogRecord } from '../../src/main/boundary/db/mappers';
import * as C from '../../src/main/boundary/db/repos/cards-repo';
import * as R from '../../src/main/boundary/db/repos/review-logs-repo';
import * as S from '../../src/main/boundary/db/repos/settings-repo';
import * as T from '../../src/main/boundary/db/repos/taxonomy-repo';
import type { CardEntity, TaxonomyTag } from '../../src/shared/contracts/cards';
import type { ReviewRating } from '../../src/shared/contracts/ipc';
import { ok, type Result } from '../../src/shared/contracts/result';

const [T0, T1] = ['2026-11-23T08:00:00.000Z', '2026-11-24T08:00:00.000Z'];
const [T2, T3] = ['2026-11-25T08:00:00.000Z', '2026-11-26T08:00:00.000Z'];
const EMB = Buffer.alloc(1536);
const RATINGS: readonly ReviewRating[] = ['hard', 'good', 'easy', 'forgot'];
const S0 = { state: 0 as const, repetitions: 0, intervalDays: 0, easeFactor: 2.5, lapses: 0 };
const SRS0: PreviousSrsState = { ...S0, nextReviewDate: T0 };
const tg = (domain: string, field: string): TaxonomyTag => ({ domain, field });
const handles: DbHandle[] = [];

afterEach(async () => {
  for (const h of handles.splice(0)) if (h.sqlite.open) await h.close();
});

const okVal = <TVal>(res: Result<TVal>): TVal => {
  expect(res.ok).toBe(true);
  if (!res.ok) throw new Error(`${res.error.code}: ${res.error.message}`);
  return res.value;
};
const errIs = (res: Result<unknown>, match: Record<string, unknown>): void => {
  expect(res.ok).toBe(false);
  if (!res.ok) expect(res.error).toMatchObject(match);
};
const openMem = (): DbHandle => {
  const h = okVal(openDatabase(':memory:'));
  return (handles.push(h), h);
};
const seedGlos = async (db: DbHandle, en: string, tags: readonly TaxonomyTag[]) => {
  const g = { kind: 'glossary', termCn: `术${en}`, termEn: en, defCn: '义', defEn: `def ${en}` };
  const draft = okVal(validateCreateCardInput({ ...g, tags }));
  const card: CardEntity = okVal(await C.insertCard(db, { draft, embeddingBlob: EMB, nowIso: T0 }));
  return card;
};
const fts = async (db: DbHandle, query: string): Promise<number[]> =>
  okVal(await C.searchCardsFts(db, { query })).map((c) => c.id);
const mkSrs = (fgt: boolean, i: number): PreviousSrsState => ({
  state: fgt ? 3 : 2,
  repetitions: fgt ? 0 : i + 1,
  intervalDays: fgt ? 0 : i + 2,
  easeFactor: fgt ? 2.5 : 2.5 + i * 0.1,
  lapses: fgt ? 1 : 0,
  nextReviewDate: `2026-11-2${String(5 + i)}T08:00:00.000Z`,
});
type RevArg = readonly [number, ReviewRating, boolean, string, PreviousSrsState];
const rev = (db: DbHandle, [cardId, rating, isFirstTry, reviewedAt, nextSrs]: RevArg) => {
  const p: R.RecordReviewParams = { cardId, rating, isFirstTry, reviewedAt, nextSrs };
  return R.recordReview(db, p);
};

describe('glossary taxonomy capitalization', () => {
  const original = tg('Politics', 'International Relations');
  const variant = tg('Politics', 'International relations');
  const edit = async (db: DbHandle, id: number, tags: TaxonomyTag[]) => {
    const input = {
      kind: 'glossary',
      termCn: '外交',
      termEn: 'diplomacy',
      defCn: '义',
      defEn: 'def',
      tags,
    };
    const draft = okVal(validateCreateCardInput(input));
    return C.updateCard(db, { id, draft, embeddingBlob: EMB, nowIso: T1 });
  };

  it('reuses stored spelling on insert and edit and deduplicates within a batch', async () => {
    const db = openMem();
    okVal(await T.upsertTaxonomyField(db, original));
    const card = await seedGlos(db, 'diplomacy', [
      variant,
      tg(' politics ', 'INTERNATIONAL RELATIONS'),
    ]);
    expect(card).toMatchObject({ tags: [original] });
    expect(okVal(await T.listTaxonomyCounts(db))).toEqual([
      { ...original, sortOrder: 0, cardCount: 1 },
    ]);
    const updated = okVal(
      await edit(db, card.id, [
        tg('POLITICS', 'NATO'),
        tg('politics', 'nato'),
        tg('Law', original.field),
      ]),
    );
    expect(updated).toMatchObject({ tags: [tg('Law', original.field), tg('Politics', 'NATO')] });
    expect(await fts(db, 'NATO')).toEqual([card.id]);
  });

  it('keeps the original order on manual reuse and permits explicit case-only migration', async () => {
    const db = openMem();
    okVal(await T.upsertTaxonomyField(db, { ...original, sortOrder: 2 }));
    expect(okVal(await T.upsertTaxonomyField(db, { ...variant, sortOrder: 9 }))).toEqual(original);
    expect(okVal(await T.listTaxonomyCounts(db))).toEqual([
      { ...original, sortOrder: 2, cardCount: 0 },
    ]);
    okVal(
      await T.migrateGlossaryField(db, {
        domain: original.domain,
        fromField: original.field,
        toField: variant.field,
      }),
    );
    expect(okVal(await T.listTaxonomyCounts(db))).toEqual([
      { ...variant, sortOrder: 2, cardCount: 0 },
    ]);
  });

  it('preserves exact historical tags and rolls back ambiguous writes', async () => {
    const db = openMem();
    await db.kysely.insertInto('taxonomy_fields').values([original, variant]).execute();
    const card = await seedGlos(db, 'treaty', [original, variant]);
    expect(card).toMatchObject({ tags: [original, variant] });
    const ambiguous = tg('politics', 'INTERNATIONAL RELATIONS');
    errIs(await T.upsertTaxonomyField(db, ambiguous), { code: 'CONFLICT_ERROR' });
    errIs(await edit(db, card.id, [ambiguous]), { code: 'CONFLICT_ERROR' });
    expect(okVal(await C.getCardById(db, card.id))).toEqual(card);
    expect(okVal(await T.listTaxonomyCounts(db))).toHaveLength(2);
  });

  it('resolves a unique pair before checking for ambiguous domain spellings', async () => {
    const db = openMem();
    await db.kysely
      .insertInto('taxonomy_fields')
      .values([original, tg('politics', 'Elections')])
      .execute();
    const add = (domain: string, field: string) => T.upsertTaxonomyField(db, tg(domain, field));
    expect(okVal(await add('POLITICS', variant.field))).toEqual(original);
    errIs(await add('POLITICS', 'New'), { code: 'CONFLICT_ERROR' });
    expect(okVal(await add('politics', 'New'))).toEqual(tg('politics', 'New'));
  });
});

describe('taxonomy CRUD, counts, reorder, and delete', () => {
  it('upserts, rejects blanks, counts, reorders, and deletes with FTS sync', async () => {
    const db = openMem();
    const up = (d: string, f: string, s?: number) =>
      T.upsertTaxonomyField(db, s === undefined ? tg(d, f) : { ...tg(d, f), sortOrder: s });
    expect(okVal(await up('Alpha', 'One', 5))).toStrictEqual(tg('Alpha', 'One'));
    okVal(await up('Alpha', 'One'));
    okVal(await up('Alpha', 'Two', 1));
    okVal(await up('Beta', 'Zero', 1));
    errIs(await up('  ', 'X'), { code: 'VALIDATION_ERROR' });
    errIs(await up('Alpha', ''), { code: 'VALIDATION_ERROR' });
    const card = await seedGlos(db, 'vector', [tg('Alpha', 'One'), tg('Alpha', 'Two')]);
    const list: readonly T.TaxonomyCountItem[] = okVal(await T.listTaxonomyCounts(db));
    expect(list).toStrictEqual([
      { ...tg('Alpha', 'Two'), sortOrder: 1, cardCount: 1 },
      { ...tg('Beta', 'Zero'), sortOrder: 1, cardCount: 0 },
      { ...tg('Alpha', 'One'), sortOrder: 5, cardCount: 1 },
    ]);
    const ord: readonly T.TaxonomySortItem[] = [
      { ...tg('Alpha', 'One'), sortOrder: 0 },
      { ...tg('Beta', 'Zero'), sortOrder: 2 },
    ];
    expect(okVal(await T.reorderTaxonomyFields(db, ord))).toStrictEqual({ updatedCount: 2 });
    const keys = okVal(await T.listTaxonomyCounts(db)).map((x) => `${x.domain}/${x.field}`);
    expect(keys).toEqual(['Alpha/One', 'Alpha/Two', 'Beta/Zero']);
    const d1 = okVal(await T.deleteTaxonomyField(db, tg('Alpha', 'One')));
    expect([d1.deletedCount, await fts(db, 'One')]).toEqual([1, []]);
    expect(await fts(db, 'Two')).toEqual([card.id]);
    const d2 = okVal(await T.deleteTaxonomyField(db, { domain: 'Alpha' }));
    expect([d2.deletedCount, await fts(db, 'Alpha'), await fts(db, 'Two')]).toEqual([1, [], []]);
  });

  it('seeds default taxonomy once, respects deletions, and restores defaults idempotently', async () => {
    const db = openMem();
    const first = okVal(await T.seedDefaultTaxonomyIfNeeded(db));
    expect(first).toStrictEqual({ seeded: true, addedCount: 55 });
    okVal(await T.deleteTaxonomyField(db, { domain: 'Entertainment' }));
    const second = okVal(await T.seedDefaultTaxonomyIfNeeded(db));
    expect(second).toStrictEqual({ seeded: false, addedCount: 0 });
    const afterDelete = okVal(await T.listTaxonomyCounts(db));
    expect(afterDelete.some((item) => item.domain === 'Entertainment')).toBe(false);
    const restored = okVal(await T.restoreDefaultTaxonomy(db));
    expect(restored.addedCount).toBe(6);
    const restoredAgain = okVal(await T.restoreDefaultTaxonomy(db));
    expect(restoredAgain.addedCount).toBe(0);
  });
});

describe('taxonomy migrations and orphan detection', () => {
  it('migrates domains and fields without PK collision and syncs FTS5', async () => {
    const db = openMem();
    const c1 = await seedGlos(db, 'kernel', [tg('OldDom', 'Shared'), tg('NewDom', 'Shared')]);
    const c2 = await seedGlos(db, 'shader', [tg('OldDom', 'OnlyOld')]);
    const m1 = await T.migrateGlossaryDomain(db, { fromDomain: 'OldDom', toDomain: 'NewDom' });
    expect(okVal(m1)).toStrictEqual({ updatedCards: 2 });
    const doms = okVal(await T.listTaxonomyCounts(db)).map((t) => t.domain);
    expect(doms).toEqual(['NewDom', 'NewDom']);
    expect([await fts(db, 'OldDom'), await fts(db, 'NewDom')]).toEqual([[], [c1.id, c2.id]]);
    const f1 = { domain: 'NewDom', fromField: 'OnlyOld', toField: 'Merged' };
    const m2 = await T.migrateGlossaryField(db, { ...f1, targetDomain: 'CrossDom' });
    expect(okVal(m2)).toStrictEqual({ updatedCards: 1 });
    expect([await fts(db, 'OnlyOld'), await fts(db, 'CrossDom')]).toEqual([[], [c2.id]]);
    const f2 = { domain: 'NewDom', fromField: 'Shared', toField: 'Renamed' };
    expect(okVal(await T.migrateGlossaryField(db, f2))).toStrictEqual({ updatedCards: 1 });
    expect([await fts(db, 'Shared'), await fts(db, 'Renamed')]).toEqual([[], [c1.id]]);
  });

  it('batch-migrates tags with distinct card count and detects orphans', async () => {
    const db = openMem();
    const [keep, mv, dr] = [tg('Dest', 'Keep'), tg('Src', 'Move'), tg('Src', 'Drop')];
    okVal(await T.upsertTaxonomyField(db, keep));
    const c1 = await seedGlos(db, 'tensor', [mv, dr]);
    const maps: readonly T.TagMigrationMapping[] = [
      { from: mv, to: keep },
      { from: dr, to: null },
    ];
    expect(okVal(await T.batchMigrateGlossaryTags(db, maps))).toStrictEqual({ updatedCards: 1 });
    expect([await fts(db, 'Src'), await fts(db, 'Dest')]).toEqual([[], [c1.id]]);
    expect(okVal(await T.getOrphanedGlossaryTags(db))).toEqual([]);
    db.sqlite.pragma('foreign_keys = OFF');
    db.sqlite.prepare('INSERT INTO card_tags VALUES(?,?,?)').run(c1.id, 'Ghost', 'Orphan');
    db.sqlite.pragma('foreign_keys = ON');
    const orphans: readonly T.OrphanedTagItem[] = okVal(await T.getOrphanedGlossaryTags(db));
    expect(orphans).toStrictEqual([{ domain: 'Ghost', field: 'Orphan', cardCount: 1 }]);
  });
});

describe('review logs and atomic undo', () => {
  it('records 4 ratings, checks NOT_FOUND, rolls back CHECK error, and undoes', async () => {
    const db = openMem();
    const tag = tg('RevDom', 'RevFld');
    const card = await seedGlos(db, 'entropy', [tag]);
    let prev: PreviousSrsState = SRS0;
    let last: R.RecordReviewResult | undefined;
    for (const [i, r] of RATINGS.entries()) {
      const nxt = mkSrs(r === 'forgot', i);
      const res: R.RecordReviewResult = okVal(await rev(db, [card.id, r, i === 0, T1, nxt]));
      expect(res.reviewLog.isCorrect).toBe(r !== 'forgot');
      expect(res.reviewLog.isFirstTry).toBe(i === 0);
      expect(res.card).toMatchObject({ ...nxt, updatedAt: T1 });
      expect(res.reviewLog.previousState).toStrictEqual(prev);
      [prev, last] = [nxt, res];
    }
    errIs(await rev(db, [9999, 'good', true, T1, prev]), { code: 'NOT_FOUND', entity: 'card' });
    const badSrs = { ...prev, easeFactor: 1 };
    errIs(await rev(db, [card.id, 'forgot', false, T2, badSrs]), { code: 'DB_ERROR' });
    expect(okVal(await R.listReviewLogs(db, { cardId: card.id }))).toHaveLength(4);
    if (last === undefined) throw new Error('Missing last');
    const restored = okVal(await R.undoReview(db, last.reviewLog.id, T3));
    const want = { ...last.reviewLog.previousState, updatedAt: T3, tags: [tag] };
    expect(restored).toMatchObject(want);
    expect(okVal(await C.getCardById(db, card.id))).toStrictEqual(restored);
    const redo = await R.undoReview(db, last.reviewLog.id, T3);
    errIs(redo, { code: 'NOT_FOUND', entity: 'review_log' });
  });
});

describe('review log listing, import, and settings repository', () => {
  it('lists newest-first with filters and imports logs without mutating card', async () => {
    const db = openMem();
    const [c1, c2] = [await seedGlos(db, 'lambda', []), await seedGlos(db, 'monad', [])];
    const s2 = mkSrs(false, 2);
    const r1 = okVal(await rev(db, [c1.id, 'good', true, T1, s2]));
    const r2 = okVal(await rev(db, [c2.id, 'easy', true, T2, s2]));
    const impA = { cardId: c1.id, rating: 'forgot' as const, isCorrect: false, isFirstTry: true };
    const imp: R.ImportReviewLogParams = { ...impA, reviewedAt: T0, previousState: SRS0 };
    const r0: ReviewLogRecord = okVal(await R.importReviewLog(db, imp));
    expect(okVal(await C.getCardById(db, c1.id))).toStrictEqual(r1.card);
    const ids = async (f?: Readonly<{ cardId?: number; sinceIso?: string }>) =>
      okVal(await R.listReviewLogs(db, f)).map((l) => l.id);
    expect(await ids()).toEqual([r2.reviewLog.id, r1.reviewLog.id, r0.id]);
    expect(await ids({ cardId: c1.id })).toEqual([r1.reviewLog.id, r0.id]);
    expect(await ids({ sinceIso: T1 })).toEqual([r2.reviewLog.id, r1.reviewLog.id]);
  });

  it('gets, upserts, lists, deletes settings and reports corrupt JSON', async () => {
    const db = openMem();
    expect(await S.getSetting(db, 'missing')).toStrictEqual(ok(undefined));
    const vals = { flag: true, count: 7, theme: 'dark', obj: { a: [1, 2] } };
    expect(await S.setSettings(db, vals)).toStrictEqual(ok(undefined));
    expect(await S.setSettings(db, { count: 9 })).toStrictEqual(ok(undefined));
    expect(await S.getSetting(db, 'obj')).toStrictEqual(ok({ a: [1, 2] }));
    expect(await S.getAllSettings(db)).toStrictEqual(ok({ ...vals, count: 9 }));
    expect(await S.deleteSetting(db, 'flag')).toStrictEqual(ok(true));
    expect(await S.deleteSetting(db, 'flag')).toStrictEqual(ok(false));
    await db.kysely.insertInto('settings').values({ key: 'corrupt', value: '{bad' }).execute();
    errIs(await S.getSetting(db, 'corrupt'), { code: 'DB_ERROR', action: 'get_setting' });
    errIs(await S.getAllSettings(db), { code: 'DB_ERROR', action: 'get_all_settings' });
  });
});
