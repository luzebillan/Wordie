import { describe, expect, it } from 'vitest';
import { createNewCardDefaults } from '../../src/domain/cards';
import {
  cosineSimilarity,
  distanceToMinCosine,
  matchesTagFilters,
  parseSearchQuery,
  rankByCosine,
  type ParsedSearchQuery,
  type RankCosineOptions,
  type RankedVectorMatch,
  type TagFilterToken,
  type VectorCandidate,
} from '../../src/domain/search';
import type {
  CardKind,
  GlossaryCard,
  UsefulExpressionCard,
} from '../../src/shared/contracts/cards';

const BASE = {
  ...createNewCardDefaults('2026-11-20T00:00:00.000Z'),
  languagePair: 'zh-en' as const,
};
const GLOS: GlossaryCard = {
  ...BASE,
  id: 1,
  kind: 'glossary',
  expression: 'laser resonator',
  meaning: 'optical feedback cavity',
  termCn: '激光谐振腔',
  termEn: 'laser resonator',
  defCn: '光学反馈腔',
  defEn: 'optical feedback cavity',
  tags: [
    { domain: 'Optics', field: 'Lasers' },
    { domain: 'Physics', field: 'Quantum' },
  ],
};
const UNTAGGED: GlossaryCard = { ...GLOS, id: 2, tags: [] };
const USEFUL: UsefulExpressionCard = {
  ...BASE,
  id: 3,
  kind: 'useful_expression',
  expression: 'weather the storm',
  meaning: 'endure a difficult period',
  definition: 'endure a difficult period',
  examples: ['The team weathered the storm.'],
  style: 'General',
};
const q = (extra: Partial<ParsedSearchQuery> = {}): ParsedSearchQuery => ({
  text: '',
  isDue: false,
  tags: [],
  ...extra,
});
const v = (...xs: number[]): Float32Array => Float32Array.of(...xs);

describe('parseSearchQuery empty, is:, and type: operators', () => {
  it('returns empty shape with no optional keys for blank input and parses is: tokens', () => {
    const empty = parseSearchQuery('');
    expect(empty).toStrictEqual(q());
    expect(parseSearchQuery('   \t\n  ')).toStrictEqual(q());
    expect(['kind' in empty, 'state' in empty]).toStrictEqual([false, false]);
    expect(parseSearchQuery('  hello   world  ')).toStrictEqual(q({ text: 'hello world' }));
    expect(parseSearchQuery('IS:DUE')).toStrictEqual(q({ isDue: true }));
    expect(parseSearchQuery('is:new')).toStrictEqual(q({ state: 0 }));
    expect(parseSearchQuery('IS:LEARNING')).toStrictEqual(q({ state: 1 }));
    expect(parseSearchQuery('is:Review')).toStrictEqual(q({ state: 2 }));
    expect(parseSearchQuery('is:due IS:RELEARNING')).toStrictEqual(q({ isDue: true, state: 3 }));
  });

  it('maps canonical type:<kind> names and every short alias case-insensitively', () => {
    const cases: readonly (readonly [string, CardKind])[] = [
      ['type:useful_expression', 'useful_expression'],
      ['TYPE:useful', 'useful_expression'],
      ['type:Expression', 'useful_expression'],
      ['type:UE', 'useful_expression'],
      ['type:daily_word', 'daily_word'],
      ['type:DAILY', 'daily_word'],
      ['type:dw', 'daily_word'],
      ['type:glossary', 'glossary'],
      ['type:GLOS', 'glossary'],
      ['type:ready_version', 'ready_version'],
      ['type:Ready', 'ready_version'],
      ['type:RV', 'ready_version'],
    ];
    for (const [raw, kind] of cases) expect(parseSearchQuery(raw)).toStrictEqual(q({ kind }));
  });
});

describe('parseSearchQuery tag:, malformed tokens, and combined queries', () => {
  it('parses unquoted, domain/field, and quoted tag tokens in order without extra keys', () => {
    const raw = 'tag:Lasers TAG:Optics/Lasers tag:"Macro Econ/Core CPI" tag:"Optics Lab"';
    const parsed = parseSearchQuery(raw);
    const tags: readonly TagFilterToken[] = [
      { field: 'Lasers' },
      { domain: 'Optics', field: 'Lasers' },
      { domain: 'Macro Econ', field: 'Core CPI' },
      { field: 'Optics Lab' },
    ];
    expect(parsed).toStrictEqual(q({ tags }));
    const first = parsed.tags[0];
    expect(first !== undefined && 'domain' in first).toBe(false);
  });

  it('preserves unknown/malformed tokens verbatim in text and handles combined queries', () => {
    const bad = ['foo:bar', 'type:bogus', 'is:bogus', 'tag:', 'tag:/', 'tag:Domain/', 'tag:/Field'];
    for (const tok of bad) expect(parseSearchQuery(tok)).toStrictEqual(q({ text: tok }));
    const combined = '  is:due  type:glossary tag:Optics/Lasers  quantum  drift ';
    expect(parseSearchQuery(combined)).toStrictEqual(
      q({
        text: 'quantum drift',
        isDue: true,
        kind: 'glossary',
        tags: [{ domain: 'Optics', field: 'Lasers' }],
      }),
    );
  });
});

describe('matchesTagFilters', () => {
  it('enforces empty, non-glossary, domain/field, single-token, and AND semantics', () => {
    expect(matchesTagFilters(USEFUL, [])).toBe(true);
    expect(matchesTagFilters(UNTAGGED, [])).toBe(true);
    expect(matchesTagFilters(USEFUL, [{ field: 'Lasers' }])).toBe(false);
    expect(matchesTagFilters(UNTAGGED, [{ field: 'Lasers' }])).toBe(false);
    expect(matchesTagFilters(GLOS, [{ domain: 'optics', field: 'LASERS' }])).toBe(true);
    expect(matchesTagFilters(GLOS, [{ domain: 'Physics', field: 'Lasers' }])).toBe(false);
    expect(matchesTagFilters(GLOS, [{ domain: 'Optics', field: 'Quantum' }])).toBe(false);
    expect(matchesTagFilters(GLOS, [{ field: 'lasers' }])).toBe(true);
    expect(matchesTagFilters(GLOS, [{ field: 'optics' }])).toBe(true);
    expect(matchesTagFilters(GLOS, [{ field: 'Acoustics' }])).toBe(false);
    const both: readonly TagFilterToken[] = [
      { domain: 'Optics', field: 'Lasers' },
      { field: 'quantum' },
    ];
    const miss: readonly TagFilterToken[] = [
      { domain: 'Optics', field: 'Lasers' },
      { field: 'Acoustics' },
    ];
    expect([matchesTagFilters(GLOS, both), matchesTagFilters(GLOS, miss)]).toStrictEqual([
      true,
      false,
    ]);
  });
});

describe('cosineSimilarity, distanceToMinCosine, and rankByCosine', () => {
  it('computes normalized cosine similarity, degenerate zeros, and clamped distanceToMinCosine', () => {
    expect(cosineSimilarity(v(1, 0, 0), v(1, 0, 0))).toBeCloseTo(1, 6);
    expect(cosineSimilarity(v(1, 0, 0), v(0, 1, 0))).toBe(0);
    expect(cosineSimilarity(v(1, 0), v(-1, 0))).toBeCloseTo(-1, 6);
    expect(cosineSimilarity(v(3, 4), v(6, 8))).toBeCloseTo(1, 6);
    expect(cosineSimilarity(v(3, 4), v(4, 3))).toBeCloseTo(0.96, 6);
    expect(cosineSimilarity(v(0, 0), v(1, 0))).toBe(0);
    expect(cosineSimilarity(v(1, 0), v(0, 0))).toBe(0);
    expect(cosineSimilarity(new Float32Array(0), new Float32Array(0))).toBe(0);
    expect(cosineSimilarity(v(1, 0), v(1, 0, 0))).toBe(0);
    expect(distanceToMinCosine(0.1)).toBeCloseTo(0.95, 6);
    expect(distanceToMinCosine(1.0)).toBeCloseTo(0.5, 6);
    expect(distanceToMinCosine(1.4)).toBeCloseTo(0.3, 6);
    expect(distanceToMinCosine(2.0)).toBeCloseTo(0, 6);
    expect([distanceToMinCosine(-0.5), distanceToMinCosine(5.0)]).toStrictEqual([1, -1]);
  });

  it('ranks descending with ascending id tie-break, inclusive minSimilarity, excludeId, and limit', () => {
    const query = v(1, 0);
    const candidates: readonly VectorCandidate[] = [
      { id: 9, embedding: v(4, 3) },
      { id: 4, embedding: v(4, 3) },
      { id: 2, embedding: v(3, 4) },
      { id: 7, embedding: v(0, 1) },
      { id: 8, embedding: v(-3, 4) },
    ];
    const opts: RankCosineOptions = { limit: 3, minSimilarity: 0.6 };
    const ranked: readonly RankedVectorMatch[] = rankByCosine(query, candidates, opts);
    expect(ranked.map((m) => m.id)).toStrictEqual([4, 9, 2]);
    expect([ranked[0]?.similarity, ranked[2]?.similarity]).toEqual([
      expect.closeTo(0.8, 6),
      expect.closeTo(0.6, 6),
    ]);
    const ids = (o: RankCosineOptions) => rankByCosine(query, candidates, o).map((m) => m.id);
    expect(ids({ limit: 5, minSimilarity: 0.6001 })).toStrictEqual([4, 9]);
    expect(ids({ limit: 2, excludeId: 4 })).toStrictEqual([9, 2]);
    expect(ids({ limit: 5 })).toStrictEqual([4, 9, 2, 7, 8]);
    expect([ids({ limit: 0 }), ids({ limit: -2 })]).toStrictEqual([[], []]);
    expect(rankByCosine(query, [], { limit: 5 })).toStrictEqual([]);
  });
});
