import type { VocabularyEdit } from '../../shared/contracts/ipc';
import type {
  RewriteRawEditInput,
  RewriteRejectionReason,
  RewriteValidationTrace,
  RewriteValidatorDecision,
} from '../../shared/contracts/rewrite-trace';
import { enLanguagePack } from '../../text/lang/en';
import type { LanguagePack } from '../../text/lang/types';
import { hasLemmaOverlap, type RetrievedCandidate } from './retrieval';

const PLACEHOLDER_TOKENS = new Set(['sb', 'sth', 'one', 'ones', 'oneself', 's']);

type TextRange = Readonly<{ start: number; end: number }>;
type CandidateEntry = Readonly<{ expression: string; lemmas: ReadonlySet<string> }>;
type TracedValidationOutcome = Readonly<{
  vocabularyEdits: readonly VocabularyEdit[];
  rejectedByValidator: Record<RewriteRejectionReason, number>;
  validationTrace: RewriteValidationTrace;
}>;

function findFreeRange(
  text: string,
  span: string,
  occupied: readonly TextRange[],
): TextRange | undefined {
  let start = text.indexOf(span);
  while (start !== -1) {
    const end = start + span.length;
    if (!occupied.some((r) => start < r.end && r.start < end)) return { start, end };
    start = text.indexOf(span, start + 1);
  }
  return undefined;
}

function surfaceTokens(text: string, lang: LanguagePack): ReadonlySet<string> {
  return new Set(lang.ftsTokens(text).filter((t) => !PLACEHOLDER_TOKENS.has(t)));
}

function checkStopwordOnlyCardMatch(
  edit: RewriteRawEditInput,
  cardExpression: string,
  lang: LanguagePack,
): RewriteRejectionReason | undefined {
  const cardToks = surfaceTokens(cardExpression, lang);
  if (cardToks.size === 0) return 'rw21cCardMismatch';
  const repToks = surfaceTokens(edit.replacement, lang);
  let repShared = 0;
  for (const tok of cardToks) {
    if (repToks.has(tok)) repShared += 1;
  }
  if (repShared < Math.min(2, cardToks.size)) return 'rw21cCardMismatch';
  const spanToks = surfaceTokens(edit.span, lang);
  const allInSpan = [...cardToks].every((tok) => spanToks.has(tok));
  return allInSpan ? 'rw22AlreadyUsed' : undefined;
}

function checkCardMembership(
  edit: RewriteRawEditInput,
  cand: CandidateEntry | undefined,
  spanSet: ReadonlySet<string>,
  repSet: ReadonlySet<string>,
  lang: LanguagePack,
): RewriteRejectionReason | undefined {
  if (cand === undefined) return 'rw21cCardMismatch';
  if (cand.lemmas.size === 0) return checkStopwordOnlyCardMatch(edit, cand.expression, lang);
  if (!hasLemmaOverlap(repSet, cand.lemmas)) return 'rw21cCardMismatch';
  if (hasLemmaOverlap(spanSet, cand.lemmas)) return 'rw22AlreadyUsed';
  return undefined;
}

function judgeOneEdit(
  correctedDraft: string,
  edit: RewriteRawEditInput,
  candidateById: ReadonlyMap<number, CandidateEntry>,
  occupied: readonly TextRange[],
  lang: LanguagePack,
): { range?: TextRange; reason?: RewriteRejectionReason; decision: RewriteValidatorDecision } {
  const spanSet = lang.contentLemmas(edit.span);
  const repSet = lang.contentLemmas(edit.replacement);
  const cand = candidateById.get(edit.cardId);
  const base = {
    edit,
    ...(cand !== undefined ? { cardExpression: cand.expression } : {}),
    spanLemmas: [...spanSet],
    replacementLemmas: [...repSet],
    cardLemmas: cand !== undefined ? [...cand.lemmas] : [],
  };
  const reject = (reason: RewriteRejectionReason) => ({
    reason,
    decision: { ...base, accepted: false, rejectionReason: reason },
  });
  const spanTrim = edit.span.trim();
  if (spanTrim === '' || !correctedDraft.includes(edit.span)) return reject('rw21aSpanMissing');
  const repTrim = edit.replacement.trim();
  if (repTrim === '' || repTrim.toLowerCase() === spanTrim.toLowerCase())
    return reject('rw21bNoOp');
  const cardErr = checkCardMembership(edit, cand, spanSet, repSet, lang);
  if (cardErr !== undefined) return reject(cardErr);
  const range = findFreeRange(correctedDraft, edit.span, occupied);
  if (range === undefined) return reject('overlappingSpan');
  return { range, decision: { ...base, accepted: true } };
}

export function tracePassBValidation(
  correctedDraft: string,
  rawEdits: readonly RewriteRawEditInput[],
  candidates: readonly RetrievedCandidate[],
  lang: LanguagePack = enLanguagePack,
): TracedValidationOutcome {
  const candidateById = new Map<number, CandidateEntry>(
    candidates.map((c) => [
      c.id,
      { expression: c.expression, lemmas: lang.contentLemmas(c.expression) },
    ]),
  );
  const rejectedByValidator: Record<RewriteRejectionReason, number> = {
    rw21aSpanMissing: 0,
    rw21bNoOp: 0,
    rw21cCardMismatch: 0,
    rw22AlreadyUsed: 0,
    overlappingSpan: 0,
  };
  const vocabularyEdits: VocabularyEdit[] = [];
  const decisions: RewriteValidatorDecision[] = [];
  for (const edit of rawEdits) {
    const judged = judgeOneEdit(correctedDraft, edit, candidateById, vocabularyEdits, lang);
    decisions.push(judged.decision);
    if (judged.reason !== undefined) {
      rejectedByValidator[judged.reason] += 1;
      continue;
    }
    if (judged.range !== undefined) {
      vocabularyEdits.push({
        kind: 'vocabulary',
        span: edit.span,
        start: judged.range.start,
        end: judged.range.end,
        replacement: edit.replacement,
        cardId: edit.cardId,
        explanation: edit.explanation,
      });
    }
  }
  return { vocabularyEdits, rejectedByValidator, validationTrace: { decisions } };
}
