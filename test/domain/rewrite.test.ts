import { describe, expect, it } from 'vitest';
import {
  Q3_WINDOW_SIZES,
  Q3_WINDOW_STRIDE,
  REWRITE_DENSE_TOP_K,
  REWRITE_MAX_CANDIDATES,
  applyCorrections,
  buildP2QuerySpecs,
  buildQ3Chunks,
  buildQ3QuerySpecs,
  buildRetrievalTrace,
  evaluateRetrieval,
  hasLemmaOverlap,
  probeCardsInRetrieval,
  rankDenseQ3,
  rankP2UnionSynonyms,
  tracePassAIntents,
  tracePassBValidation,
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
  it('exports retrieval limits and evaluates lemma set overlap', () => {
    expect([REWRITE_DENSE_TOP_K, REWRITE_MAX_CANDIDATES, Q3_WINDOW_STRIDE]).toStrictEqual([
      20, 100, 2,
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
  it('guards empty/mismatched inputs, enforces per-intent RW-22, and breaks ties by id', () => {
    const first = itn('neglected warnings in China', 'ignored alerts', ['skip']);
    const intents = [first, itn('quiet harbor', 'calm port', ['haven'])];
    const vecs = [vec(0), vec(Math.PI / 2)];
    const probe = [
      ca(2, '(China) hand', 0),
      ca(1, 'neglect duty', 0),
      ca(3, 'neglected harbor', 0),
      ca(4, 'anchor firmly', 0.5),
      ca(5, 'foster peace', 1.2),
    ];
    expect([
      rankP2UnionSynonyms([], intents, vecs),
      rankP2UnionSynonyms(probe, [], []),
      rankP2UnionSynonyms(probe, intents, [vec(0)]),
      rankP2UnionSynonyms(probe, [first], vecs),
    ]).toStrictEqual([[], [], [], []]);
    const filtered = rankP2UnionSynonyms(probe, intents, vecs);
    expect(ids(filtered)).toStrictEqual([4, 5, 1, 2]);
    expect(filtered[0]).toStrictEqual(cd(4, 'anchor firmly'));
    expect(filtered[0] !== undefined && 'embedding' in filtered[0]).toBe(false);
    const single = [itn('plain text', 'ordinary wording', ['standard'])];
    const topCands = rankP2UnionSynonyms(tieBank(90, 10), single, [vec(0)]);
    expect(topCands).toHaveLength(25);
    expect(ids(topCands.slice(0, 3))).toStrictEqual([10, 90, 22]);
  });
});

describe('rankP2UnionSynonyms Channel 2 synonym union', () => {
  it('unions 20 dense hits with strict phrase-coverage synonyms up to 100 distinct candidates', () => {
    const intents = [
      itn('stale routine', 'old habit', ['boost morale', 'clarify point', 'exposed to harm']),
      itn('cold wind', 'chilly breeze', ['breezy']),
    ];
    const top20 = Array.from({ length: 20 }, (_, i) =>
      ca(101 + i, i === 4 ? 'boost morale' : `dense term ${String(i)}`, 0.02 * (i + 1)),
    );
    const extras = [
      ca(201, 'neutral phrase', 0.45),
      ca(202, 'self-harm', 0.46),
      ca(203, 'stale boost', Math.PI - 0.5),
    ];
    const synIds = Array.from({ length: 82 }, (_, i) => 301 + i);
    const synCards = synIds.map((id, i) => {
      const expr = i % 2 === 0 ? 'boosted morale' : 'clarifies points';
      return ca(id, expr, 0.5 + i * 0.01);
    });
    const all = [...top20, ...extras, ...synCards];
    const specs = buildP2QuerySpecs(intents, [vec(0), vec(0.05)], enLanguagePack);
    const ev = evaluateRetrieval('p2_union_synonyms', all, specs, enLanguagePack);
    expect(ev.candidates).toHaveLength(100);
    expect(new Set(ids(ev.candidates)).size).toBe(100);
    expect(ev.pool[99]?.detail.card.id).toBe(380);
    expect(ev.scored.find((s) => s.card.id === 202)?.matchesSynonym).toBe(false);
    expect(ev.candidates.some((c) => c.id === 202)).toBe(false);
    expect(ev.candidates.some((c) => c.id === 203)).toBe(false);
    expect(ev.candidates.some((c) => c.id === 301)).toBe(true);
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

describe('rewrite pipeline trace and single-card probe', () => {
  it('excludes all other kinds before scoring, including synonym hits, fallback and probes', () => {
    const draft = 'They ignore warnings.';
    const bank = [
      ca(1, 'brush off', 0, 'daily_word'),
      ca(2, 'brush off', 0, 'glossary'),
      ca(3, 'brush off', 0, 'ready_version'),
      ca(4, 'pay no heed', 0.8),
    ];
    const intent = itn('ignore', 'disregard', ['brush off']);
    const p2 = buildP2QuerySpecs([intent], [vec(0)]);
    const q3 = buildQ3QuerySpecs(buildQ3Chunks(draft), [vec(0)]);
    for (const evaluated of [
      evaluateRetrieval('p2_union_synonyms', bank, p2),
      evaluateRetrieval('q3_sliding_window', bank, q3),
    ]) {
      expect(ids(evaluated.candidates)).toEqual([4]);
      const trace = buildRetrievalTrace(evaluated, 5);
      expect(trace.perQueryTopMatches[0]?.topMatches.map((c) => c.id)).toEqual([4]);
      const probe = probeCardsInRetrieval({
        query: '#1',
        correctedDraft: draft,
        evaluated,
        rawPassBEdits: [],
      });
      expect([probe.bankSize, probe.totalMatchedInBank]).toEqual([1, 0]);
    }
    expect(evaluateRetrieval('p2_union_synonyms', bank.slice(0, 3), p2).mode).toBe('empty_bank');
  });

  it('traces Pass A intent survival, P2/Q3 retrieval funnel, and validator lemma decisions', () => {
    const draft = 'We cannot neglect air quality.';
    const mainIntent = itn('neglect', 'ignore something important', ['brush off']);
    const intents = [mainIntent, itn('   ', 'blank', []), itn('absent span', 'absent', [])];
    const traced = tracePassAIntents(draft, intents, enLanguagePack);
    expect(traced.map((t) => [t.status, t.spanLemmas])).toStrictEqual([
      ['kept', ['neglect']],
      ['dropped_empty_span', []],
      ['dropped_span_not_in_corrected_draft', ['absent', 'span']],
    ]);

    const bank = [
      ca(1, 'brush off', 0.05),
      ca(2, 'neglect duty', 0),
      ca(3, 'fresh breeze', 0.4, 'daily_word'),
    ];
    const specs = buildP2QuerySpecs([mainIntent], [vec(0)], enLanguagePack);
    const ev = evaluateRetrieval('p2_union_synonyms', bank, specs, enLanguagePack);
    const rTrace = buildRetrievalTrace(ev, 12, enLanguagePack);
    expect(rTrace.bankSize).toBe(2);
    expect(rTrace.bankByKind).toStrictEqual({
      useful_expression: 2,
      daily_word: 0,
      glossary: 0,
      ready_version: 0,
    });
    expect(rTrace.perQueryTopMatches[0]?.excludedByOverlapCount).toBe(1);
    expect(rTrace.candidates.map((c) => [c.id, c.channel, c.matchesSynonym])).toStrictEqual([
      [1, 'dense_top20', true],
    ]);

    const q3Specs = buildQ3QuerySpecs(buildQ3Chunks(draft), [vec(0), vec(0.1)], enLanguagePack);
    const q3Ev = evaluateRetrieval('q3_sliding_window', bank, q3Specs, enLanguagePack);
    expect(q3Ev.pool[0]?.channel).toBe('q3_dense_top20');

    const val = tracePassBValidation(
      draft,
      [ed('neglect', 'brush off', 1), ed('neglect', 'ignore', 1)],
      ev.candidates,
      enLanguagePack,
    );
    expect(val.validationTrace.decisions.map((d) => [d.accepted, d.rejectionReason])).toStrictEqual(
      [
        [true, undefined],
        [false, 'rw21cCardMismatch'],
      ],
    );
  });

  it('classifies all 6 single-card probe fates and matches by #id, expression, and meaning', () => {
    const draft = 'We cannot neglect air quality.';
    const intents = [itn('neglect', 'ignore threat', ['dismissal note', 'overflowing tide'])];
    const top20 = Array.from({ length: 20 }, (_, i) =>
      ca(
        10 + i,
        i === 0 ? 'brush off' : i === 1 ? 'shrug aside' : `dense phrase ${String(i)}`,
        i * 0.01,
      ),
    );
    const synFill = Array.from({ length: 80 }, (_, i) =>
      ca(100 + i, 'dismissal note', 0.3 + i * 0.005),
    );
    const synOverflow = ca(90, 'overflowing tide', 0.8);
    const belowCutoff = { ...ca(91, 'distant expression', 1.4), meaning: '遥远释义' };
    const excludedCard = ca(92, 'neglected habit', 0);
    const bank = [...top20, ...synFill, synOverflow, belowCutoff, excludedCard];

    const specs = buildP2QuerySpecs(intents, [vec(0)], enLanguagePack);
    const evaluated = evaluateRetrieval('p2_union_synonyms', bank, specs, enLanguagePack);
    const rawPassBEdits = [ed('neglect', 'brush off', 10), ed('neglect', 'completely ignore', 11)];
    const probe = (query: string) =>
      probeCardsInRetrieval({
        query,
        correctedDraft: draft,
        evaluated,
        rawPassBEdits,
      });

    expect(probe('#10').items[0]?.fate).toBe('accepted');
    expect([
      probe('11').items[0]?.fate,
      probe('11').items[0]?.validatorRejectionReason,
    ]).toStrictEqual(['rejected_by_validator', 'rw21cCardMismatch']);
    expect(probe('dense phrase 2').items[0]?.fate).toBe('not_selected_by_pass_b');
    expect(probe('overflowing tide').items[0]?.fate).toBe('synonym_overflow_cutoff');
    expect(probe('遥远释义').items[0]?.fate).toBe('below_retrieval_cutoff');
    expect([
      probe('neglected').items[0]?.fate,
      probe('neglected').items[0]?.excludedQuerySpans,
    ]).toStrictEqual(['excluded_by_lemma_overlap', ['neglect']]);
    expect(probe('nonexistent').totalMatchedInBank).toBe(0);
  });

  it('validates stopword-only phrasal cards via surface tokens without rw21c deadlock', () => {
    const draft = 'We held consecutive meetings all week.';
    const res = validatePassBEdits(
      draft,
      [
        ed('consecutive', 'back-to-back', 2041, 'Idiomatic'),
        ed('meetings', 'unrelated', 2041, 'Mismatch'),
      ],
      [cd(2041, 'back-to-back')],
      enLanguagePack,
    );
    expect(res.vocabularyEdits).toHaveLength(1);
    expect(res.vocabularyEdits[0]?.replacement).toBe('back-to-back');
    expect(res.rejectedByValidator.rw21cCardMismatch).toBe(1);
  });
});

describe('Rewrite retrieval limits', () => {
  const bank = [ca(1, 'peak', 0), ca(2, 'synonym', 1.4), ca(3, 'backfill', 1.5)];
  const queries = buildP2QuerySpecs([itn('draft', 'meaning', ['synonym'])], [vec(0)]);
  const limits = { rewriteMaxCandidates: 200, rewriteMinSimilarity: 100 };
  it('keeps equality and blocks weak synonyms and backfill in both modes', () => {
    expect(ids(evaluateRetrieval('p2_union_synonyms', bank, queries).candidates)).toEqual([
      1, 2, 3,
    ]);
    for (const mode of ['p2_union_synonyms', 'q3_sliding_window'] as const) {
      const ev = evaluateRetrieval(mode, bank, queries, enLanguagePack, limits);
      expect(ids(ev.candidates)).toEqual([1]);
      expect(buildRetrievalTrace(ev, 0).limits).toEqual(limits);
      const probe = probeCardsInRetrieval({
        query: 'synonym',
        correctedDraft: 'draft',
        evaluated: ev,
        rawPassBEdits: [],
      });
      expect(probe.items[0]?.fate).toBe('below_similarity_floor');
      expect(
        evaluateRetrieval(mode, bank.slice(1), queries, enLanguagePack, limits).candidates,
      ).toHaveLength(0);
    }
  });

  it('keeps the priority threshold separate from the floor and honors both limits', () => {
    const cards = Array.from({ length: 205 }, (_, i) => ca(i + 1, 'result', 1.2));
    for (const rewriteMaxCandidates of [20, 73, 200]) {
      const config = { rewriteMaxCandidates, rewriteMinSimilarity: 30 };
      expect(
        evaluateRetrieval('p2_union_synonyms', cards, queries, enLanguagePack, config).candidates,
      ).toHaveLength(rewriteMaxCandidates);
      expect(
        evaluateRetrieval('q3_sliding_window', cards, queries, enLanguagePack, config).candidates,
      ).toHaveLength(20);
    }
  });
});
