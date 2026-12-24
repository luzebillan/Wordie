import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import * as D from '../../src/domain/cards';
import { openDatabase, type DbHandle } from '../../src/main/boundary/db/connection';
import { insertCard } from '../../src/main/boundary/db/repos/cards-repo';
import { setSettings } from '../../src/main/boundary/db/repos/settings-repo';
import * as E from '../../src/main/boundary/embedder';
import { matchDraft, refineMatches } from '../../src/main/services/draft-matches';
import * as S from '../../src/main/services/search-service';
import type { CardEntity, CardKind } from '../../src/shared/contracts/cards';
import type { DomainError } from '../../src/shared/contracts/errors';
import { err, ok, type Result } from '../../src/shared/contracts/result';

const HF = 'C:\\Users\\luzeb\\Documents\\wordie-spike-cache\\hf';
const M1 = join(HF, 'Xenova/paraphrase-multilingual-MiniLM-L12-v2/onnx/model_quantized.onnx');
const [T_P, T_N] = ['2026-11-20T08:00:00.000Z', '2026-11-25T08:00:00.000Z'];
const D_P = D.createNewCardDefaults(T_P);
const D_F = D.createNewCardDefaults('2026-12-01T08:00:00.000Z');
const [handles, dirs]: [DbHandle[], string[]] = [[], []];

afterEach(async () => {
  E.resetEmbedderCache();
  for (const h of handles.splice(0)) await h.close();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const okVal = <T>(r: Result<T>): T => {
  expect(r.ok).toBe(true);
  if (!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`);
  return r.value;
};
const errCode = <T>(r: Result<T>): DomainError['code'] => {
  expect(r.ok).toBe(false);
  if (r.ok) throw new Error('Expected err');
  return r.error.code;
};
const track = <T>(arr: T[], val: T): T => (arr.push(val), val);
const openMem = (): DbHandle => track(handles, okVal(openDatabase(':memory:')));
const mkCache = (): string => track(dirs, mkdtempSync(join(tmpdir(), 'wordie-srch-')));
const st = (d: D.NewCardDefaults, state: 0 | 1 | 2 | 3): D.NewCardDefaults => ({ ...d, state });
const uVec = (x: number, y: number): Float32Array => {
  const v = new Float32Array(384);
  const n = Math.hypot(x, y);
  [v[0], v[1]] = [x / n, y / n];
  return v;
};
const ue = (e: string, d: string, style = 'General') => ({
  kind: 'useful_expression',
  expression: e,
  definition: d,
  style,
});
const gl = (c: string, e: string, d: string, f: string) => ({
  kind: 'glossary',
  termCn: c,
  termEn: e,
  defCn: `${c}说明`,
  defEn: `${e} note`,
  tags: [{ domain: d, field: f }],
});
const seed = async (db: DbHandle, inp: unknown, v: Float32Array, id: number, initial = D_P) => {
  const draft = okVal(D.validateCreateCardInput(inp));
  const embeddingBlob = okVal(E.float32ToBlob(v));
  return okVal(await insertCard(db, { id, draft, embeddingBlob, nowIso: T_P, initial }));
};
const seedBank = async (db: DbHandle): Promise<void> => {
  const rv = { kind: 'ready_version', sourceZh: '清晨散步', translationsEn: ['morning stroll'] };
  await seed(db, ue('café racer', 'vintage motorcycle', 'Informal'), uVec(3, 4), 1, st(D_F, 2));
  await seed(db, gl('量子干涉', 'quantum interference', 'Optics', 'Lasers'), uVec(1, 0), 2);
  await seed(
    db,
    gl('光子晶体', 'photonic crystal', 'Optics', 'Photonics'),
    uVec(0, 1),
    3,
    st(D_P, 2),
  );
  await seed(db, { ...rv, syntacticCategory: 'Noun Phrase' }, uVec(-1, 0), 4, st(D_F, 1));
};

describe('search-service searchCards', () => {
  it('returns ok([]) for blank queries and rejects invalid limits', async () => {
    const db = openMem();
    await seedBank(db);
    expect(await S.searchCards(db, { query: '   ' })).toStrictEqual(ok([]));
    for (const limit of [0, -1, 1.5]) {
      const bad: S.SearchCardsInput = { query: 'cafe', limit };
      expect(errCode(await S.searchCards(db, bad))).toBe('VALIDATION_ERROR');
    }
  });

  it('filters FTS5 diacritics/CJK, structured operators, and applies limit after tag filtering', async () => {
    const db = openMem();
    await seedBank(db);
    const opts: S.SearchServiceOptions = { nowIso: T_N };
    const ids = async (i: S.SearchCardsInput) =>
      okVal(await S.searchCards(db, i, opts)).map((c) => c.id);
    const cases: readonly (readonly [S.SearchCardsInput, readonly number[]])[] = [
      [{ query: 'cafe' }, [1]],
      [{ query: '量子' }, [2]],
      [{ query: 'is:due' }, [2, 3]],
      [{ query: 'is:review' }, [1, 3]],
      [{ query: 'type:glossary' }, [2, 3]],
      [{ query: 'tag:Lasers' }, [2]],
      [{ query: 'tag:Optics/Photonics' }, [3]],
      [{ query: 'is:due type:glossary tag:Optics/Lasers 量子' }, [2]],
      [{ query: 'type:glossary tag:Optics/Photonics', limit: 1 }, [3]],
    ];
    for (const [inp, want] of cases) expect(await ids(inp)).toStrictEqual(want);
  });
});

describe('search-service queryLibraryCards', () => {
  it('supports default newest sort, alternate sorts, pagination, and SQL stageCounts', async () => {
    const db = openMem();
    await seedBank(db);
    const opts: S.SearchServiceOptions = { nowIso: T_N };
    const p1 = okVal(await S.queryLibraryCards(db, { limit: 2, offset: 0 }, opts));
    expect(p1.items.map((c) => c.id)).toStrictEqual([4, 1]);
    expect([p1.totalFiltered, p1.hasMore]).toStrictEqual([4, true]);
    expect(p1.stageCounts).toStrictEqual({ 0: 1, 1: 1, 2: 2, 3: 0 });
    const p2 = okVal(await S.queryLibraryCards(db, { limit: 2, offset: 2 }, opts));
    expect(p2.items.map((c) => c.id)).toStrictEqual([3, 2]);
    expect(p2.hasMore).toBe(false);
    const oldest = okVal(await S.queryLibraryCards(db, { sort: 'oldest' }, opts));
    expect(oldest.items.map((c) => c.id)).toStrictEqual([2, 3, 1, 4]);
    const alpha = okVal(await S.queryLibraryCards(db, { sort: 'expression_asc' }, opts));
    expect(alpha.items.map((c) => c.id)).toStrictEqual([1, 4, 3, 2]);
    const due = okVal(await S.queryLibraryCards(db, { sort: 'due_soonest' }, opts));
    expect(due.items.map((c) => c.id)).toStrictEqual([3, 2, 4, 1]);
    db.sqlite.prepare('UPDATE cards SET use_count = ? WHERE id = ?').run(5, 2);
    db.sqlite.prepare('UPDATE cards SET use_count = ? WHERE id = ?').run(2, 3);
    db.sqlite.prepare('UPDATE cards SET use_count = ? WHERE id = ?').run(2, 1);
    const usedMost = okVal(await S.queryLibraryCards(db, { sort: 'used_most' }, opts));
    expect(usedMost.items.map((c) => c.id)).toStrictEqual([2, 3, 1, 4]);
    const stateOnly = okVal(await S.queryLibraryCards(db, { state: 2 }, opts));
    expect(stateOnly.items.map((c) => c.id)).toStrictEqual([1, 3]);
    expect(stateOnly.totalFiltered).toBe(2);
    expect(stateOnly.stageCounts).toStrictEqual({ 0: 1, 1: 1, 2: 2, 3: 0 });
    const tax = okVal(
      await S.queryLibraryCards(db, { domain: 'Optics', field: 'Lasers', dueOnly: true }, opts),
    );
    expect(tax.items.map((c) => c.id)).toStrictEqual([2]);
    const style = okVal(await S.queryLibraryCards(db, { style: 'Informal' }, opts));
    expect(style.items.map((c) => c.id)).toStrictEqual([1]);
    const conflict = okVal(
      await S.queryLibraryCards(db, { kind: 'glossary', query: 'type:daily' }, opts),
    );
    expect(conflict).toStrictEqual({
      items: [],
      totalFiltered: 0,
      hasMore: false,
      stageCounts: { 0: 0, 1: 0, 2: 0, 3: 0 },
    });
    expect(errCode(await S.queryLibraryCards(db, { limit: 0 }, opts))).toBe('VALIDATION_ERROR');
    expect(errCode(await S.queryLibraryCards(db, { offset: -1 }, opts))).toBe('VALIDATION_ERROR');
  });
});

describe('search-service findSimilarCards validation and deterministic ranking', () => {
  it('validates constants, blank text, and invalid limit/excludeId inputs', async () => {
    expect([S.DEFAULT_SIMILAR_LIMIT, S.DEFAULT_SEMANTIC_MATCH_DISTANCE]).toStrictEqual([10, 1.4]);
    const db = openMem();
    expect(await S.findSimilarCards(db, { text: '   ' })).toStrictEqual(ok([]));
    const bads: readonly S.FindSimilarCardsInput[] = [
      ...[0, -2, 2.5].map((limit) => ({ text: 'q', limit })),
      ...[0, -1, 1.2].map((excludeId) => ({ text: 'q', excludeId })),
    ];
    for (const b of bads) expect(errCode(await S.findSimilarCards(db, b))).toBe('VALIDATION_ERROR');
  });

  it('ranks by cosine similarity, honors excludeId/limit, and applies semanticMatchDistance', async () => {
    const db = openMem();
    await seedBank(db);
    const embedQuery: S.EmbedQueryFn = () => Promise.resolve(ok(uVec(1, 0)));
    const simIds = async (i: S.FindSimilarCardsInput) =>
      okVal(await S.findSimilarCards(db, i, { embedQuery })).map((m) => m.card.id);
    const res = await S.findSimilarCards(db, { text: 'wave physics' }, { embedQuery });
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.degraded).toBeUndefined();
    const matches: readonly S.SimilarCardMatch[] = okVal(res);
    expect(matches.map((m) => m.card.id)).toStrictEqual([2, 1]);
    expect(matches[0]?.similarity).toBeCloseTo(1, 5);
    expect(matches[1]?.similarity).toBeCloseTo(0.6, 5);
    expect(await simIds({ text: 'wave', excludeId: 2 })).toStrictEqual([1]);
    expect(await simIds({ text: 'wave', limit: 1 })).toStrictEqual([2]);
    okVal(await setSettings(db, { semanticMatchDistance: 0.2 }));
    expect(await simIds({ text: 'wave' })).toStrictEqual([2]);
  });
});

describe('search-service degraded fallback and getRandomCards', () => {
  it('falls back to FTS5 with declared embedder_unavailable when offline embedder cannot load', async () => {
    const db = openMem();
    await seed(db, ue('aurora borealis', 'northern sky glow'), uVec(1, 0), 10);
    await seed(db, ue('aurora australis', 'southern sky glow'), uVec(0, 1), 11);
    await seed(db, ue('quartz clock', 'crystal timepiece'), uVec(0, 1), 12);
    const embedder: E.EmbedderOptions = { cacheDir: mkCache(), localFilesOnly: true };
    const req: S.FindSimilarCardsInput = { text: 'aurora', excludeId: 10, limit: 1 };
    const res = await S.findSimilarCards(db, req, { embedder });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.degraded).toStrictEqual(['embedder_unavailable']);
    expect(res.value.map((m) => [m.card.id, m.similarity])).toStrictEqual([[11, 0]]);
  });

  it('returns random cards with optional kind filter and validates limit', async () => {
    const db = openMem();
    await seedBank(db);
    const req: S.GetRandomCardsInput = { limit: 2 };
    expect(okVal(await S.getRandomCards(db, req))).toHaveLength(2);
    const kind: CardKind = 'glossary';
    const glos = okVal(await S.getRandomCards(db, { limit: 10, kind }));
    expect([glos.length, glos.every((c) => c.kind === 'glossary')]).toStrictEqual([2, true]);
    for (const limit of [0, -1, 1.5])
      expect(errCode(await S.getRandomCards(db, { limit }))).toBe('VALIDATION_ERROR');
  });
});

describe('search-service real offline M1 q8 ONNX similarity', () => {
  it('ranks semantically related card first with healthy result when local M1 cache exists', async () => {
    if (!existsSync(M1)) {
      expect(existsSync(M1)).toBe(false);
      return;
    }
    const db = openMem();
    const embedder: E.EmbedderOptions = { cacheDir: HF, localFilesOnly: true };
    const put = async (input: unknown, id: number) => {
      const c3 = D.buildC3Text(okVal(D.validateCreateCardInput(input)));
      return seed(db, input, okVal(await E.embedText(c3, embedder)), id);
    };
    await put(ue('wafer lithography', 'semiconductor etching step', 'Formal'), 1);
    const rel: CardEntity = await put(
      ue('harbor sailboat', 'wooden boat on calm coastal water'),
      2,
    );
    const q: S.FindSimilarCardsInput = { text: 'sailing a wooden boat across a quiet bay' };
    const res = await S.findSimilarCards(db, q, { embedder });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.degraded).toBeUndefined();
    expect(res.value[0]?.card.id).toBe(rel.id);
    expect(res.value[0]?.similarity).toBeGreaterThan(0.3);
  }, 30_000);
});

it('pins exact translations ahead of same-kind prefixes and only embeds after generation', async () => {
  const db = openMem();
  await seedBank(db);
  await seed(db, ue('morning stroll through town', 'walk'), uVec(1, 0), 5);
  await seed(
    db,
    { kind: 'daily_word', promptZh: 'walk', candidates: ['walk', 'morning stroll'] },
    uVec(1, 0),
    6,
  );
  const req = {
    kind: 'useful_expression' as const,
    terms: ['MORNING STROLL'],
    text: 'morning stroll exercise',
    semantic: false,
  };
  let count = 0;
  const options = {
    embedQuery: () => {
      count++;
      return Promise.resolve(ok(uVec(1, 0)));
    },
  };
  const local = okVal(await matchDraft(db, req, options));
  expect(local.map((m) => [m.card.id, m.exact])).toEqual([
    [6, true],
    [4, true],
    [5, false],
  ]);
  expect(count).toBe(0);
  const failed = await matchDraft(
    db,
    { ...req, semantic: true },
    {
      embedQuery: () =>
        Promise.resolve(
          err({ code: 'EMBEDDER_ERROR', modelId: 'M1', cause: 'offline', message: 'offline' }),
        ),
    },
  );
  expect(failed).toEqual(ok(local, ['semantic_matches_unavailable']));
  const semantic = okVal(await matchDraft(db, { ...req, semantic: true }, options));
  expect(count).toBe(1);
  expect(semantic.map((m) => m.card.id).slice(0, 3)).toEqual([6, 4, 5]);
  expect(new Set(semantic.map((m) => m.card.id)).size).toBe(semantic.length);
  const ids = [5, 6];
  okVal(await setSettings(db, { llmRefinement: true }));
  expect(await refineMatches(db, { ids, text: req.text })).toEqual(
    ok(ids, ['refinement_unavailable']),
  );
});
