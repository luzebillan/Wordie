import type {
  CorrectionEdit,
  PracticeRewriteResponse,
  VocabularyEdit,
} from '../../shared/contracts/ipc';
import { enLanguagePack } from '../../text/lang/en';
import type { LanguagePack } from '../../text/lang/types';
import {
  Q3_WINDOW_SIZES,
  Q3_WINDOW_STRIDE,
  REWRITE_DENSE_TOP_K,
  REWRITE_MAX_CANDIDATES,
  buildQ3Chunks,
  hasLemmaOverlap,
  rankDenseQ3,
  rankP2UnionSynonyms,
  type Q3Chunk,
  type RawIntent,
  type RetrievedCandidate,
  type RewriteCardCandidate,
} from './retrieval';

export {
  Q3_WINDOW_SIZES,
  Q3_WINDOW_STRIDE,
  REWRITE_DENSE_TOP_K,
  REWRITE_MAX_CANDIDATES,
  buildQ3Chunks,
  hasLemmaOverlap,
  rankDenseQ3,
  rankP2UnionSynonyms,
  type Q3Chunk,
  type RawIntent,
  type RetrievedCandidate,
  type RewriteCardCandidate,
};

export type RawCorrection = Readonly<{
  span: string;
  replacement: string;
  explanation: string;
}>;

export type RawPolishEdit = Readonly<{
  span: string;
  replacement: string;
  cardId: number;
  explanation: string;
}>;

export type ApplyCorrectionsResult = Readonly<{
  correctedDraft: string;
  corrections: readonly CorrectionEdit[];
  validIntents: readonly RawIntent[];
}>;

export type RejectedDiagnostics = PracticeRewriteResponse['diagnostics']['rejectedByValidator'];

export type ValidatePassBResult = Readonly<{
  vocabularyEdits: readonly VocabularyEdit[];
  rejectedByValidator: RejectedDiagnostics;
}>;

type TextRange = Readonly<{ start: number; end: number }>;
type RejectionReason = keyof RejectedDiagnostics;

function overlapsAny(start: number, end: number, occupied: readonly TextRange[]): boolean {
  return occupied.some((range) => start < range.end && range.start < end);
}

function findNonOverlappingSpan(
  text: string,
  span: string,
  occupied: readonly TextRange[],
): TextRange | undefined {
  let start = text.indexOf(span);
  while (start !== -1) {
    const end = start + span.length;
    if (!overlapsAny(start, end, occupied)) return { start, end };
    start = text.indexOf(span, start + 1);
  }
  return undefined;
}

export function applyCorrections(
  draft: string,
  rawCorrections: readonly RawCorrection[],
  rawIntents: readonly RawIntent[] = [],
): ApplyCorrectionsResult {
  const accepted: CorrectionEdit[] = [];
  for (const item of rawCorrections) {
    if (
      item.span.trim() === '' ||
      item.replacement.trim() === '' ||
      item.replacement === item.span
    ) {
      continue;
    }
    const range = findNonOverlappingSpan(draft, item.span, accepted);
    if (range === undefined) continue;
    accepted.push({
      kind: 'correction',
      span: item.span,
      start: range.start,
      end: range.end,
      replacement: item.replacement,
      explanation: item.explanation,
    });
  }
  accepted.sort((a, b) => a.start - b.start);
  let correctedDraft = '';
  let cursor = 0;
  for (const edit of accepted) {
    correctedDraft += draft.slice(cursor, edit.start) + edit.replacement;
    cursor = edit.end;
  }
  correctedDraft += draft.slice(cursor);
  const validIntents = rawIntents.filter(
    (intent) => intent.span.trim() !== '' && correctedDraft.includes(intent.span),
  );
  return { correctedDraft, corrections: accepted, validIntents };
}

function checkPassBEdit(
  correctedDraft: string,
  edit: RawPolishEdit,
  cardLemmasById: ReadonlyMap<number, ReadonlySet<string>>,
  occupied: readonly TextRange[],
  lang: LanguagePack,
): TextRange | RejectionReason {
  const spanTrimmed = edit.span.trim();
  if (spanTrimmed === '' || !correctedDraft.includes(edit.span)) return 'rw21aSpanMissing';
  const replacementTrimmed = edit.replacement.trim();
  if (replacementTrimmed === '' || replacementTrimmed.toLowerCase() === spanTrimmed.toLowerCase()) {
    return 'rw21bNoOp';
  }
  const cardLemmas = cardLemmasById.get(edit.cardId);
  if (
    cardLemmas === undefined ||
    !hasLemmaOverlap(lang.contentLemmas(edit.replacement), cardLemmas)
  ) {
    return 'rw21cCardMismatch';
  }
  if (hasLemmaOverlap(lang.contentLemmas(edit.span), cardLemmas)) return 'rw22AlreadyUsed';
  return findNonOverlappingSpan(correctedDraft, edit.span, occupied) ?? 'overlappingSpan';
}

export function validatePassBEdits(
  correctedDraft: string,
  rawEdits: readonly RawPolishEdit[],
  candidates: readonly RetrievedCandidate[],
  lang: LanguagePack = enLanguagePack,
): ValidatePassBResult {
  const cardLemmasById = new Map<number, ReadonlySet<string>>(
    candidates.map((card) => [card.id, lang.contentLemmas(card.expression)]),
  );
  const rejected = {
    rw21aSpanMissing: 0,
    rw21bNoOp: 0,
    rw21cCardMismatch: 0,
    rw22AlreadyUsed: 0,
    overlappingSpan: 0,
  };
  const vocabularyEdits: VocabularyEdit[] = [];
  for (const edit of rawEdits) {
    const outcome = checkPassBEdit(correctedDraft, edit, cardLemmasById, vocabularyEdits, lang);
    if (typeof outcome === 'string') {
      rejected[outcome] += 1;
      continue;
    }
    vocabularyEdits.push({
      kind: 'vocabulary',
      span: edit.span,
      start: outcome.start,
      end: outcome.end,
      replacement: edit.replacement,
      cardId: edit.cardId,
      explanation: edit.explanation,
    });
  }
  return { vocabularyEdits, rejectedByValidator: rejected };
}
