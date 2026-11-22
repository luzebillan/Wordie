import { describe, expect, it } from 'vitest';
import type { PracticeRewriteResponse, VocabularyEdit } from '../../src/shared/contracts/ipc';
import { err, ok, type Result } from '../../src/shared/contracts/result';
import type { RewriteEvalCase } from './eval-loader';
import {
  checkHoldoutGap,
  runRewriteEval,
  scoreRewriteResults,
  type EvalBankCard,
  type HoldoutGapResult,
  type RewriteEvalSummary,
  type RewriteExecutor,
} from './rewrite-eval-runner';

type ResResult = Result<PracticeRewriteResponse>;
type Pair = readonly [string, string];
const BANK: readonly EvalBankCard[] = [
  { id: 101, expression: 'zeta beacon' },
  { id: 102, expression: 'kilo lantern' },
  { id: 103, expression: 'omega meadow' },
  { id: 104, expression: 'delta harbor' },
];
const DIAG: PracticeRewriteResponse['diagnostics'] = {
  candidateCount: 4,
  rejectedByValidator: {
    rw21aSpanMissing: 0,
    rw21bNoOp: 0,
    rw21cCardMismatch: 0,
    rw22AlreadyUsed: 0,
    overlappingSpan: 0,
  },
};
const pos = (
  n: number,
  draft: string,
  clean: string,
  span = 'dim orb',
  cardId = 101,
  corrs: readonly Pair[] = [],
): RewriteEvalCase => ({
  id: `RW-VIS-00${String(n)}`,
  split: 'visible',
  category: 'positive_fit',
  draft,
  cleanDraft: clean,
  expectedCorrections: corrs.map(([s, r]) => ({
    span: s,
    acceptableReplacements: [r],
    errorType: 'spelling',
  })),
  acceptableEdits: [
    {
      targetSpan: span,
      acceptableCardIds: [cardId],
      referenceReplacements: ['r'],
      cardKind: 'daily_word',
    },
  ],
  forbiddenCardIds: [],
  notes: 'Synthetic SECRET_HOLD_991.',
});
const noFit = (n: number, d: string, forb?: number): RewriteEvalCase => ({
  ...pos(n, d, d),
  category: forb === undefined ? 'zero_fit' : 'collision_trap',
  acceptableEdits: [],
  forbiddenCardIds: forb === undefined ? [] : [forb],
});
const spanAt = (d: string, span: string, replacement: string) => {
  const start = d.indexOf(span);
  return { span, start, end: start + span.length, replacement, explanation: 'x' };
};
const ed = (d: string, sp: string, rep: string, cardId: number): VocabularyEdit => ({
  kind: 'vocabulary',
  ...spanAt(d, sp, rep),
  cardId,
});
const r = (
  c: RewriteEvalCase,
  ve: VocabularyEdit[] = [],
  cs: Pair[] = [],
  cd = c.cleanDraft,
): ResResult =>
  ok({
    originalDraft: c.draft,
    correctedDraft: cd,
    corrections: cs.map(([sp, rep]) => ({ kind: 'correction', ...spanAt(c.draft, sp, rep) })),
    vocabularyEdits: ve,
    diagnostics: DIAG,
  });
const score = (cs: RewriteEvalCase[], rs: ResResult[]): RewriteEvalSummary =>
  scoreRewriteResults(cs, rs, BANK);

describe('runRewriteEval perfect run and holdout safety', () => {
  it('scores a perfect sequential run at 100 and omits case text', async () => {
    const c1 = pos(1, 'Saw teh dim orb.', 'Saw the dim orb.', 'dim orb', 101, [['teh', 'the']]);
    const c2 = pos(2, 'Hold a tiny jug.', 'Hold a tiny jug.', 'tiny jug', 102);
    const [c3, c4] = [noFit(3, 'Harbor is calm.', 104), noFit(4, 'Nothing odd occurred.')];
    const seen: string[] = [];
    const out = [
      r(c1, [ed(c1.cleanDraft, 'dim orb', 'zeta beacons', 101)], [['teh', 'the']]),
      r(c2, [ed(c2.cleanDraft, 'tiny jug', 'kilo lanterns', 102)]),
      r(c3),
      r(c4),
    ];
    const exec: RewriteExecutor = (c) => {
      seen.push(c.id);
      return Promise.resolve(out[seen.length - 1] ?? r(c));
    };
    const s = await runRewriteEval([c1, c2, c3, c4], exec, BANK);
    expect(seen).toEqual(['RW-VIS-001', 'RW-VIS-002', 'RW-VIS-003', 'RW-VIS-004']);
    expect([s.split, s.totalCases, s.failedCases, s.passedGates]).toEqual(['visible', 4, 0, true]);
    expect([s.tp, s.validTotal, s.matchedSlots, s.totalSlots]).toEqual([2, 2, 2, 2]);
    expect([s.matchedCorrections, s.totalExpectedCorrections, s.trapCasesViolated]).toEqual([
      1, 1, 0,
    ]);
    expect([s.zeroFitCasesFp, s.precision, s.vocabRecall, s.correctionRecall]).toEqual([
      0, 1, 1, 1,
    ]);
    expect([s.falseCorrectionRate, s.trapViolationRate, s.zeroFitFpr]).toEqual([0, 0, 0]);
    expect([s.deterministicValidationRate, s.compositeScore]).toEqual([1, 100]);
    expect(JSON.stringify(s)).not.toMatch(/SECRET_HOLD_991|dim orb/);
  });
});

describe('scoreRewriteResults weighted partial metrics', () => {
  it('computes exact ADR-0006 weighted composite score and rates', () => {
    const c1 = pos(1, 'Teh dim orb, teh glen.', 'The dim orb, the glen.', 'dim orb', 101, [
      ['Teh', 'The'],
      ['teh', 'the'],
    ]);
    const c2 = pos(2, 'He had teh jug.', 'He had the jug.', 'jug', 102, [['teh', 'the']]);
    const c3 = pos(3, 'A pale dim orb.', 'A pale dim orb.');
    const [c4, c5] = [noFit(4, 'Just a calm bay.'), noFit(5, 'Plain line.')];
    const mod = 'A very dim orb.';
    const d1 = c1.cleanDraft;
    const e1 = [ed(d1, 'dim orb', 'zeta beacon', 101), ed(d1, 'glen', 'omega meadow', 103)];
    const rs = [
      r(c1, e1, [['Teh', 'The']]),
      r(c2, [], [], c2.draft),
      r(c3, [ed(mod, 'very dim orb', 'zeta beacon', 101)], [], mod),
      r(c4, [ed(c4.cleanDraft, 'calm bay', 'delta harbor', 104)]),
      r(c5),
    ];
    const s = score([c1, c2, c3, c4, c5], rs);
    expect([s.tp, s.validTotal, s.matchedSlots, s.totalSlots]).toEqual([2, 4, 2, 3]);
    expect([s.matchedCorrections, s.totalExpectedCorrections, s.zeroFitCasesFp]).toEqual([2, 3, 1]);
    expect([s.precision, s.vocabRecall, s.correctionRecall]).toEqual([0.5, 0.6667, 0.6667]);
    expect([s.falseCorrectionRate, s.zeroFitFpr, s.passedGates]).toEqual([0.3333, 0.5, false]);
    expect([s.deterministicValidationRate, s.compositeScore]).toEqual([1, 55.83]);
  });
});

describe('scoreRewriteResults traps and deterministic validator', () => {
  it('zeroes score on trap violations and RW-21a..c / RW-22 failures', () => {
    const tc = noFit(9, 'Calm bay near harbor.', 104);
    for (const [id, rep] of [
      [104, 'delta harbor'],
      [101, 'calm bay'],
    ] as const) {
      const s = score([tc], [r(tc, [ed(tc.cleanDraft, 'Calm bay', rep, id)])]);
      expect([s.trapCasesViolated, s.trapViolationRate]).toEqual([1, 1]);
      expect([s.compositeScore, s.passedGates]).toEqual([0, false]);
    }
    const base = pos(8, 'Dim orb and pale beacons.', 'Dim orb and pale beacons.');
    const d = base.cleanDraft;
    const bad: readonly VocabularyEdit[][] = [
      [{ ...ed(d, 'Dim orb', 'zeta beacon', 101), start: 1, end: 8 }],
      [ed(d, 'Dim orb', 'zeta beacon', 101), ed(d, 'orb and', 'kilo lantern', 102)],
      [ed(d, 'Dim orb', 'dim orb', 101)],
      [ed(d, 'Dim orb', 'silver cloud', 101)],
      [ed(d, 'Dim orb', 'zeta beacon', 999)],
      [ed(d, 'pale beacons', 'zeta beacon', 101)],
    ];
    for (const edits of bad) {
      const s = score([base], [r(base, edits)]);
      expect(s.deterministicValidationRate).toBeLessThan(1);
      expect([s.compositeScore, s.passedGates]).toEqual([0, false]);
    }
  });
});

describe('scoreRewriteResults failures, guards, and checkHoldoutGap', () => {
  it('handles DomainError failures, input guards, and holdout gap boundaries', async () => {
    const d = 'We saw a dim orb.';
    const vis = pos(1, d, d);
    const hid: RewriteEvalCase = { ...vis, id: 'RW-HID-001', split: 'hidden' };
    const fail: RewriteExecutor = () =>
      Promise.resolve(err({ code: 'LLM_UNREACHABLE', message: 'down', endpoint: 'http://x' }));
    const f = await runRewriteEval([vis], fail, BANK);
    expect([f.failedCases, f.compositeScore, f.passedGates]).toEqual([1, 0, false]);
    expect(() => score([], [])).toThrow(/at least one case/);
    await expect(runRewriteEval([], fail, BANK)).rejects.toThrow(/at least one case/);
    expect(() => score([vis], [])).toThrow(/length mismatch/);
    expect(() => score([vis, hid], [r(vis), r(hid)])).toThrow(/Mixed/);
    const [vs, hs] = [score([vis], [r(vis)]), score([hid], [r(hid)])];
    const gap = (a: number, b: number): HoldoutGapResult =>
      checkHoldoutGap({ ...vs, compositeScore: a }, { ...hs, compositeScore: b });
    expect(gap(85, 75)).toEqual({ gap: 10, passed: true });
    for (const g of [gap(85.01, 75), gap(75, 85.01)])
      expect(g).toEqual({ gap: 10.01, passed: false });
  });
});
