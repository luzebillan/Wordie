import { describe, expect, it } from 'vitest';
import {
  Q3_WINDOW_SIZES,
  Q3_WINDOW_STRIDE,
  REWRITE_DENSE_TOP_K,
  REWRITE_MAX_CANDIDATES,
  applyCorrections,
  buildQ3Chunks,
  hasLemmaOverlap,
  rankDenseQ3,
  rankP2UnionSynonyms,
  validatePassBEdits,
  type ApplyCorrectionsResult,
  type Q3Chunk,
  type RawCorrection,
  type RawIntent,
  type RawPolishEdit,
  type RejectedDiagnostics,
  type RetrievedCandidate,
  type RewriteCardCandidate,
  type ValidatePassBResult,
} from '../../src/domain/rewrite';
import type { CardKind } from '../../src/shared/contracts/cards';
import type { CorrectionEdit, VocabularyEdit } from '../../src/shared/contracts/ipc';
import { enLanguagePack } from '../../src/text/lang/en';

const U: CardKind = 'useful_expression';
const vec = (t: number): Float32Array => Float32Array.of(Math.cos(t), Math.sin(t));
const ids = (xs: readonly RetrievedCandidate[]): number[] => xs.map((c) => c.id);
function cd(id: number, expression: string, kind: CardKind = U): RetrievedCandidate {
  return { id, kind, expression, meaning: `gloss ${expression}` };
}
function ca(id: number, e: string, t: number, k: CardKind = U): RewriteCardCandidate {
  return { ...cd(id, e, k), embedding: vec(t) };
}
function cr(span: string, replacement: string, explanation = 'fix'): RawCorrection {
  return { span, replacement, explanation };
}
function itn(span: string, plainMeaning: string, synonyms: string[]): RawIntent {
  return { span, plainMeaning, synonyms };
}
function ed(span: string, replacement: string, cardId: number, explanation = 'fit'): RawPolishEdit {
  return { span, replacement, cardId, explanation };
}
function ce(s: string, st: number, en: number, r: string, x: string): CorrectionEdit {
  return { kind: 'correction', ...cr(s, r, x), start: st, end: en };
}
function ve(s: string, st: number, en: number, r: string, id: number, x: string): VocabularyEdit {
  return { kind: 'vocabulary', ...ed(s, r, id, x), start: st, end: en };
}
const ZERO: RejectedDiagnostics = {
  rw21aSpanMissing: 0,
  rw21bNoOp: 0,
  rw21cCardMismatch: 0,
  rw22AlreadyUsed: 0,
  overlappingSpan: 0,
};
const tieBank = (hi: number, lo: number): readonly RewriteCardCandidate[] =>
  Array.from({ length: 25 }, (_, i) =>
    ca(i === 0 ? hi : i === 1 ? lo : i + 20, `item-${String(i)}`, i < 2 ? 0.1 : 0.1 + i * 0.03),
  );

describe('rewrite constants and hasLemmaOverlap', () => {
  it('exports ADR-0007 constants and evaluates lemma set overlap', () => {
    expect([REWRITE_DENSE_TOP_K, REWRITE_MAX_CANDIDATES, Q3_WINDOW_STRIDE]).toStrictEqual([
      20, 30, 2,
    ]);
    expect(Q3_WINDOW_SIZES).toStrictEqual([4, 6, 8, 10]);
    const has = (a: string[], b: string[]): boolean => hasLemmaOverlap(new Set(a), new Set(b));
    expect([
      has(['a', 'b'], ['b', 'c']),
      has(['d'], ['a', 'd']),
      has(['a', 'b'], ['c', 'd']),
      has([], ['a']),
      has(['a'], []),
      has([], []),
    ]).toStrictEqual([true, true, false, false, false, false]);
  });
});

describe('applyCorrections', () => {
  it('applies out-of-order fixes, drops invalid/no-op edits, and filters validIntents', () => {
    const d = 'On monday we has a plan, and they goes home.';
    const raw: readonly RawCorrection[] = [
      cr('goes', 'go', 'plural'),
      cr('monday', 'Monday', 'case'),
      cr('has', 'have', 'agree'),
      cr('missing', 'found'),
      cr(' ', 'x'),
      cr('plan', '   '),
      cr('plan', 'plan'),
    ];
    const intents: readonly RawIntent[] = [
      itn('have a plan', 'hold a strategy', ['blueprint']),
      itn('has a plan', 'stale pre-fix span', ['scheme']),
      itn(' ', 'blank intent', ['void']),
      itn('absent phrase', 'not present', ['ghost']),
      itn('go home', 'return to residence', ['head back']),
    ];
    const res: ApplyCorrectionsResult = applyCorrections(d, raw, intents);
    expect(res.correctedDraft).toBe('On Monday we have a plan, and they go home.');
    expect(res.corrections).toStrictEqual([
      ce('monday', 3, 9, 'Monday', 'case'),
      ce('has', 13, 16, 'have', 'agree'),
      ce('goes', 34, 38, 'go', 'plural'),
    ]);
    for (const c of res.corrections) expect(d.slice(c.start, c.end)).toBe(c.span);
    expect(res.validIntents.map((i) => i.span)).toStrictEqual(['have a plan', 'go home']);
    const noop = applyCorrections(d, []);
    expect(noop).toStrictEqual({ correctedDraft: d, corrections: [], validIntents: [] });
  });

  it('targets repeated spans non-overlappingly, skips overlaps, and allows adjacent ranges', () => {
    const res = applyCorrections('one-bad bug and bad bug!', [
      cr('bad bug', 'good fly'),
      cr('one-', 'two-'),
      cr('bug and', 'ant or'),
      cr('bad bug', 'calm bee'),
      cr('bad bug', 'tiny moth'),
      cr('!', '.'),
    ]);
    expect(res.correctedDraft).toBe('two-good fly and calm bee.');
    const spans = res.corrections.map(
      (c) => `${String(c.start)}:${String(c.end)}:${c.replacement}`,
    );
    expect(spans).toStrictEqual(['0:4:two-', '4:11:good fly', '16:23:calm bee', '23:24:.']);
  });
});

describe('rankP2UnionSynonyms Channel 1 dense and RW-22', () => {
  it('guards empty/mismatched inputs, enforces per-intent RW-22, and caps top-20 with id tie-break', () => {
    const first = itn('neglected warnings in China', 'ignored alerts', ['skip']);
    const intents = [first, itn('quiet harbor', 'calm port', ['haven'])];
    const vecs = [vec(0), vec(Math.PI / 2)];
    const probe = [
      ca(2, '(China) hand', 0),
      ca(1, 'neglect duty', 0),
      ca(3, 'neglected harbor', 0),
      ca(4, 'anchor firmly', 0.5),
      ca(5, 'foster peace', 1.2, 'daily_word'),
    ];
    expect([
      rankP2UnionSynonyms([], intents, vecs),
      rankP2UnionSynonyms(probe, [], []),
      rankP2UnionSynonyms(probe, intents, [vec(0)]),
      rankP2UnionSynonyms(probe, [first], vecs),
    ]).toStrictEqual([[], [], [], []]);
    const filtered = rankP2UnionSynonyms(probe, intents, vecs);
    expect(ids(filtered)).toStrictEqual([5, 4, 1, 2]);
    expect(filtered[0]).toStrictEqual(cd(5, 'foster peace', 'daily_word'));
    expect(filtered[0] !== undefined && 'embedding' in filtered[0]).toBe(false);
    const single = [itn('plain text', 'ordinary wording', ['standard'])];
    const top20 = rankP2UnionSynonyms(tieBank(90, 10), single, [vec(0)]);
    expect(top20).toHaveLength(20);
    expect(ids(top20.slice(0, 3))).toStrictEqual([10, 90, 22]);
  });
});

describe('rankP2UnionSynonyms Channel 2 synonym union', () => {
  it('unions Channel 1 top-20 with RW-22-eligible Channel 2 synonyms ordered by dense score <= 30', () => {
    const intents = [
      itn('stale routine', 'old habit', ['boosting growth', 'clarifies']),
      itn('cold wind', 'chilly breeze', ['breezy']),
    ];
    const top20 = Array.from({ length: 20 }, (_, i) =>
      ca(101 + i, i === 4 ? 'boost morale' : `dense term ${String(i)}`, 0.02 * (i + 1)),
    );
    const extras = [
      ca(201, 'neutral phrase', 0.45),
      ca(202, 'steady drift', 0.46),
      ca(203, 'stale boost', Math.PI - 0.5),
    ];
    const synIds = [301, 302, 303, 305, 304, 306, 307, 308, 309, 310, 311, 312];
    const synCards = synIds.map((id, i) => {
      const expr = i % 2 === 0 ? `boosted term ${String(id)}` : `clarify point ${String(id)}`;
      return ca(id, expr, id === 304 || id === 305 ? 0.62 : 0.5 + i * 0.03, 'glossary');
    });
    const all = [...top20, ...extras, ...synCards];
    const out = rankP2UnionSynonyms(all, intents, [vec(0), vec(Math.PI)], enLanguagePack);
    expect(out).toHaveLength(30);
    expect(ids(out.slice(0, 20))).toStrictEqual(ids(top20));
    expect(ids(out.slice(20))).toStrictEqual([301, 302, 303, 304, 305, 306, 307, 308, 309, 310]);
    expect(out.some((c) => c.id === 201 || c.id === 202 || c.id === 203)).toBe(false);
  });
});

describe('buildQ3Chunks and rankDenseQ3', () => {
  it('builds sentence plus stride-2 4/6/8/10-word chunks with exact offsets', () => {
    const short = 'Warm sun rose.';
    expect([buildQ3Chunks(''), buildQ3Chunks('   \t\n  ')]).toStrictEqual([[], []]);
    expect(buildQ3Chunks(short)).toStrictEqual([{ text: short, start: 0, end: 14 }]);
    const raw = '  Mr. Lee arrived early. Quiet fog settled over the river!  ';
    const trimmed = raw.trim();
    const words = trimmed.split(' ');
    const wins: string[] = [];
    for (const w of [4, 6, 8, 10]) {
      for (let i = 0; i + w <= words.length; i += 2) wins.push(words.slice(i, i + w).join(' '));
    }
    const chunks: readonly Q3Chunk[] = buildQ3Chunks(raw, enLanguagePack);
    expect(chunks).toHaveLength(12);
    for (const c of chunks) expect(trimmed.slice(c.start, c.end)).toBe(c.text);
    expect(chunks.map((c) => c.text)).toStrictEqual([
      'Mr. Lee arrived early.',
      'Quiet fog settled over the river!',
      ...wins,
    ]);
  });

  it('filters RW-22 per chunk, scores by max cosine, tie-breaks by id, and caps at 20', () => {
    const second: Q3Chunk = { text: 'bright meadow', start: 17, end: 30 };
    const chunks: readonly Q3Chunk[] = [{ text: 'neglected garden', start: 0, end: 16 }, second];
    const vecs = [vec(0), vec(Math.PI / 2)];
    const probe = [
      ca(3, 'neglected meadow', 0),
      ca(2, 'neglect soil', 0),
      ca(4, 'calm path', 0.5),
      ca(1, 'mend fences', 1.2),
    ];
    expect([
      rankDenseQ3([], chunks, vecs),
      rankDenseQ3(probe, [], []),
      rankDenseQ3(probe, chunks, [vec(0)]),
      rankDenseQ3(probe, [second], vecs),
    ]).toStrictEqual([[], [], [], []]);
    expect(ids(rankDenseQ3(probe, chunks, vecs, enLanguagePack))).toStrictEqual([1, 4, 2]);
    const out = rankDenseQ3(tieBank(80, 15), [second], [vec(0)]);
    expect(out).toHaveLength(20);
    expect(ids(out.slice(0, 3))).toStrictEqual([15, 80, 22]);
    expect(out[0] !== undefined && 'embedding' in out[0]).toBe(false);
  });
});

describe('validatePassBEdits acceptance and overlaps', () => {
  it('accepts inflected edits, allows duplicates and adjacent spans, and drops overlaps', () => {
    const draft = 'We kept fast-solving-hard while solving issues.';
    const cands = [cd(10, 'iron out'), cd(11, 'brisk pace', 'ready_version')];
    const raw: readonly RawPolishEdit[] = [
      ed('solving', 'fixing', 10, 'mismatch'),
      ed('solving', 'ironing out', 10, 'first'),
      ed('fast-', 'brisk pace-', 11, 'before'),
      ed('-hard', '-at brisk pace', 11, 'after'),
      ed('solving', 'ironing out', 10, 'second'),
      ed('solving', 'ironing out', 10, 'third'),
      ed('solving issues', 'ironing issues', 10, 'partial'),
    ];
    const res: ValidatePassBResult = validatePassBEdits(draft, raw, cands, enLanguagePack);
    expect(res.vocabularyEdits).toHaveLength(4);
    expect(res.vocabularyEdits).toContainEqual(ve('solving', 13, 20, 'ironing out', 10, 'first'));
    for (const e of res.vocabularyEdits) expect(draft.slice(e.start, e.end)).toBe(e.span);
    const spans = [...res.vocabularyEdits]
      .sort((a, b) => a.start - b.start)
      .map((e) => `${String(e.start)}:${String(e.end)}`);
    expect(spans).toStrictEqual(['8:13', '13:20', '20:25', '32:39']);
    const r = res.rejectedByValidator;
    expect(r).toStrictEqual({ ...ZERO, rw21cCardMismatch: 1, overlappingSpan: 2 });
  });
});

describe('validatePassBEdits diagnostics and RW-E1 regression', () => {
  it('enforces RW-E1 for (China) hand and counts rw21a/b/c diagnostics individually', () => {
    const fit = 'an expert on regional policy';
    const rwe1 = validatePassBEdits(
      'Travel in China drew an expert on regional policy.',
      [
        ed('in China', 'as a China hand', 42, 'trap 1'),
        ed('China', 'a China hand', 42, 'trap 2'),
        ed(fit, 'a seasoned China hand', 42, 'fit'),
      ],
      [cd(42, '(China) hand')],
    );
    expect(rwe1.vocabularyEdits).toStrictEqual([
      ve(fit, 21, 49, 'a seasoned China hand', 42, 'fit'),
    ]);
    expect(rwe1.rejectedByValidator).toStrictEqual({ ...ZERO, rw22AlreadyUsed: 2 });
    const diag = validatePassBEdits(
      'Hello friends, we kept ignoring alerts.',
      [
        ed('not present', 'ironing out', 10),
        ed(' ', 'ironing out', 10),
        ed('Hello', '  hello  ', 10),
        ed('Hello', '   ', 10),
        ed('ignoring', 'ironing out', 999),
        ed('ignoring', 'bypassing', 10),
      ],
      [cd(10, 'iron out')],
    );
    expect(diag.vocabularyEdits).toStrictEqual([]);
    const dg = diag.rejectedByValidator;
    expect(dg).toStrictEqual({ ...ZERO, rw21aSpanMissing: 2, rw21bNoOp: 2, rw21cCardMismatch: 2 });
  });
});
