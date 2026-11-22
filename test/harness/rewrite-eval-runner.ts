import type { PracticeRewriteResponse, VocabularyEdit } from '../../src/shared/contracts/ipc';
import type { Result } from '../../src/shared/contracts/result';
import { enLanguagePack } from '../../src/text/lang/en';
import type { AcceptableEdit, ExpectedCorrection, RewriteEvalCase } from './eval-loader';

type Split = 'visible' | 'hidden';
type Res = PracticeRewriteResponse;
type ResResult = Result<Res>;
type Range = readonly [number, number];
type LemmaMap = ReadonlyMap<number, ReadonlySet<string>>;
const zeroCounts = () => ({
  failedCases: 0,
  tp: 0,
  validTotal: 0,
  matchedSlots: 0,
  totalSlots: 0,
  matchedCorrections: 0,
  totalExpectedCorrections: 0,
  trapCasesViolated: 0,
  zeroFitCasesFp: 0,
});
type SummaryCounts = ReturnType<typeof zeroCounts>;
type AuxCounts = Record<'detValid' | 'clean' | 'falseCorr' | 'trap' | 'zeroFit', number>;
type State = { counts: SummaryCounts; aux: AuxCounts };

export type EvalBankCard = { readonly id: number; readonly expression: string };
export type RewriteExecutor = (evalCase: RewriteEvalCase) => Promise<ResResult>;
export type HoldoutGapResult = { readonly gap: number; readonly passed: boolean };
export type RewriteEvalSummary = Readonly<
  SummaryCounts & {
    split: Split;
    totalCases: number;
    precision: number;
    vocabRecall: number;
    correctionRecall: number;
    falseCorrectionRate: number;
    trapViolationRate: number;
    zeroFitFpr: number;
    deterministicValidationRate: number;
    compositeScore: number;
    passedGates: boolean;
  }
>;

const norm = (s: string): string => s.trim().toLowerCase();
const round4 = (n: number): number => Number(n.toFixed(4));
const round2 = (n: number): number => Number(n.toFixed(2));
const ratio = (n: number, d: number, empty: number): number => (d > 0 ? round4(n / d) : empty);

const resolveSplit = (cases: readonly RewriteEvalCase[]): Split => {
  const first = cases[0];
  if (first === undefined) throw new Error('Rewrite eval requires at least one case');
  if (cases.some((c) => c.split !== first.split)) throw new Error('Mixed visible/hidden splits');
  return first.split;
};
const hasOverlap = (a: ReadonlySet<string>, b: ReadonlySet<string>) => [...a].some((x) => b.has(x));
const overlapsHit = (text: string, target: string, start: number, end: number): boolean => {
  if (target.length === 0) return false;
  for (let i = text.indexOf(target); i !== -1; i = text.indexOf(target, i + 1)) {
    if (start < i + target.length && i < end) return true;
  }
  return false;
};
const hasValidSpan = (ed: VocabularyEdit, draft: string, used: readonly Range[]): boolean =>
  ed.span.trim().length > 0 &&
  ed.start >= 0 &&
  ed.end > ed.start &&
  ed.end <= draft.length &&
  draft.slice(ed.start, ed.end) === ed.span &&
  !used.some(([a, b]) => ed.start < b && a < ed.end);
const isDetValid = (ed: VocabularyEdit, draft: string, used: Range[], lm: LemmaMap): boolean => {
  if (!hasValidSpan(ed, draft, used)) return false;
  if (ed.replacement.trim().length === 0 || norm(ed.replacement) === norm(ed.span)) return false;
  const cardLemmas = lm.get(ed.cardId);
  if (cardLemmas === undefined) return false;
  return (
    hasOverlap(enLanguagePack.contentLemmas(ed.replacement), cardLemmas) &&
    !hasOverlap(enLanguagePack.contentLemmas(ed.span), cardLemmas)
  );
};
const findMatchedSlot = (ed: VocabularyEdit, draft: string, acc: readonly AcceptableEdit[]) =>
  acc.findIndex(
    (ae) =>
      ae.acceptableCardIds.includes(ed.cardId) &&
      (overlapsHit(draft, ae.targetSpan, ed.start, ed.end) ||
        ed.span.includes(ae.targetSpan) ||
        ae.targetSpan.includes(ed.span)),
  );
const isCorrMatched = (exp: ExpectedCorrection, res: Res): boolean => {
  const okReps = exp.acceptableReplacements.map(norm);
  if (res.corrections.some((c) => c.span === exp.span && okReps.includes(norm(c.replacement))))
    return true;
  const low = res.correctedDraft.toLowerCase();
  return !res.correctedDraft.includes(exp.span) && okReps.some((rep) => low.includes(rep));
};
const isTrap = (c: RewriteEvalCase): boolean =>
  c.category === 'collision_trap' || c.forbiddenCardIds.length > 0;
const isTrapViolated = (c: RewriteEvalCase, edits: readonly VocabularyEdit[]): boolean =>
  isTrap(c) &&
  edits.some((e) => c.forbiddenCardIds.includes(e.cardId) || norm(e.replacement) === norm(e.span));

const scoreVocab = (st: State, c: RewriteEvalCase, res: Res, lm: LemmaMap): void => {
  const used: Range[] = [];
  const hits = new Set<number>();
  st.counts.validTotal += res.vocabularyEdits.length;
  for (const edit of res.vocabularyEdits) {
    if (!isDetValid(edit, res.correctedDraft, used, lm)) continue;
    st.aux.detValid += 1;
    used.push([edit.start, edit.end]);
    const slot = findMatchedSlot(edit, res.correctedDraft, c.acceptableEdits);
    if (slot >= 0) {
      st.counts.tp += 1;
      hits.add(slot);
    }
  }
  st.counts.matchedSlots += hits.size;
};
const accumulate = (st: State, c: RewriteEvalCase, result: ResResult, lm: LemmaMap): void => {
  st.counts.totalSlots += c.acceptableEdits.length;
  st.counts.totalExpectedCorrections += c.expectedCorrections.length;
  const clean = c.expectedCorrections.length === 0;
  if (clean) st.aux.clean += 1;
  if (isTrap(c)) st.aux.trap += 1;
  if (c.category === 'zero_fit') st.aux.zeroFit += 1;
  if (!result.ok) {
    st.counts.failedCases += 1;
    return;
  }
  const res = result.value;
  scoreVocab(st, c, res, lm);
  st.counts.matchedCorrections += c.expectedCorrections.filter((e) => isCorrMatched(e, res)).length;
  if (clean && (res.corrections.length > 0 || res.correctedDraft !== c.draft))
    st.aux.falseCorr += 1;
  if (isTrapViolated(c, res.vocabularyEdits)) st.counts.trapCasesViolated += 1;
  if (c.category === 'zero_fit' && res.vocabularyEdits.length > 0) st.counts.zeroFitCasesFp += 1;
};
const meetsGates = (s: Omit<RewriteEvalSummary, 'passedGates'>): boolean =>
  s.compositeScore >= 75 &&
  s.precision >= 0.8 &&
  s.vocabRecall >= 0.5 &&
  s.trapViolationRate === 0 &&
  s.zeroFitFpr <= 0.15 &&
  s.deterministicValidationRate === 1 &&
  s.failedCases === 0;
const buildSummary = (split: Split, totalCases: number, st: State): RewriteEvalSummary => {
  const { counts: c, aux } = st;
  const rates = {
    precision: ratio(c.tp, c.validTotal, 1),
    vocabRecall: ratio(c.matchedSlots, c.totalSlots, 1),
    correctionRecall: ratio(c.matchedCorrections, c.totalExpectedCorrections, 1),
    falseCorrectionRate: ratio(aux.falseCorr, aux.clean, 0),
    trapViolationRate: ratio(c.trapCasesViolated, aux.trap, 0),
    zeroFitFpr: ratio(c.zeroFitCasesFp, aux.zeroFit, 0),
    deterministicValidationRate: ratio(aux.detValid, c.validTotal, 1),
  };
  const { precision: p, vocabRecall: vr, correctionRecall: cr, zeroFitFpr: zf } = rates;
  const zeroed =
    rates.trapViolationRate > 0 || rates.deterministicValidationRate < 1 || c.failedCases > 0;
  const w = 0.5 * p + 0.2 * vr + 0.15 * (1 - zf) + 0.15 * cr;
  const base = { split, totalCases, ...c, ...rates, compositeScore: zeroed ? 0 : round2(100 * w) };
  return { ...base, passedGates: meetsGates(base) };
};

export const scoreRewriteResults = (
  cases: readonly RewriteEvalCase[],
  results: readonly ResResult[],
  bankCards: readonly EvalBankCard[],
): RewriteEvalSummary => {
  const split = resolveSplit(cases);
  if (cases.length !== results.length) throw new Error('Case/result length mismatch');
  const lm: LemmaMap = new Map(
    bankCards.map((b) => [b.id, enLanguagePack.contentLemmas(b.expression)]),
  );
  const st: State = {
    counts: zeroCounts(),
    aux: { detValid: 0, clean: 0, falseCorr: 0, trap: 0, zeroFit: 0 },
  };
  for (let i = 0; i < cases.length; i += 1) {
    const [c, r] = [cases[i], results[i]];
    if (c !== undefined && r !== undefined) accumulate(st, c, r, lm);
  }
  return buildSummary(split, cases.length, st);
};
export const runRewriteEval = async (
  cases: readonly RewriteEvalCase[],
  executor: RewriteExecutor,
  bankCards: readonly EvalBankCard[],
): Promise<RewriteEvalSummary> => {
  resolveSplit(cases);
  const out: ResResult[] = [];
  for (const c of cases) out.push(await executor(c));
  return scoreRewriteResults(cases, out, bankCards);
};
export const checkHoldoutGap = (v: RewriteEvalSummary, h: RewriteEvalSummary): HoldoutGapResult => {
  const gap = round2(Math.abs(v.compositeScore - h.compositeScore));
  return { gap, passed: gap <= 10 };
};
