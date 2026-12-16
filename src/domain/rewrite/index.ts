import type {
  CorrectionEdit,
  PracticeRewriteResponse,
  VocabularyEdit,
} from '../../shared/contracts/ipc';
import { enLanguagePack } from '../../text/lang/en';
import type { LanguagePack } from '../../text/lang/types';
import { probeCardsInRetrieval } from './probe';
import {
  Q3_WINDOW_SIZES,
  Q3_WINDOW_STRIDE,
  REWRITE_DENSE_TOP_K,
  REWRITE_MAX_CANDIDATES,
  buildQ3Chunks,
  hasLemmaOverlap,
  type Q3Chunk,
  type RawIntent,
  type RetrievedCandidate,
  type RewriteCardCandidate,
} from './retrieval';
import {
  buildP2QuerySpecs,
  buildQ3QuerySpecs,
  buildRetrievalTrace,
  evaluateRetrieval,
  tracePassAIntents,
  type EvaluatedRetrieval,
} from './trace';
import { tracePassBValidation } from './validate';

export {
  Q3_WINDOW_SIZES,
  Q3_WINDOW_STRIDE,
  REWRITE_DENSE_TOP_K,
  REWRITE_MAX_CANDIDATES,
  buildP2QuerySpecs,
  buildQ3Chunks,
  buildQ3QuerySpecs,
  buildRetrievalTrace,
  evaluateRetrieval,
  hasLemmaOverlap,
  probeCardsInRetrieval,
  tracePassAIntents,
  tracePassBValidation,
  type EvaluatedRetrieval,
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

export function rankP2UnionSynonyms(
  cards: readonly RewriteCardCandidate[],
  intents: readonly RawIntent[],
  intentEmbeddings: readonly Float32Array[],
  lang: LanguagePack = enLanguagePack,
): readonly RetrievedCandidate[] {
  if (cards.length === 0 || intents.length === 0 || intents.length !== intentEmbeddings.length) {
    return [];
  }
  const queries = buildP2QuerySpecs(intents, intentEmbeddings, lang);
  return evaluateRetrieval('p2_union_synonyms', cards, queries, lang).candidates;
}

export function rankDenseQ3(
  cards: readonly RewriteCardCandidate[],
  chunks: readonly Q3Chunk[],
  chunkEmbeddings: readonly Float32Array[],
  lang: LanguagePack = enLanguagePack,
): readonly RetrievedCandidate[] {
  if (cards.length === 0 || chunks.length === 0 || chunks.length !== chunkEmbeddings.length) {
    return [];
  }
  const queries = buildQ3QuerySpecs(chunks, chunkEmbeddings, lang);
  return evaluateRetrieval('q3_sliding_window', cards, queries, lang).candidates;
}

export function validatePassBEdits(
  correctedDraft: string,
  rawEdits: readonly RawPolishEdit[],
  candidates: readonly RetrievedCandidate[],
  lang: LanguagePack = enLanguagePack,
): ValidatePassBResult {
  const { vocabularyEdits, rejectedByValidator } = tracePassBValidation(
    correctedDraft,
    rawEdits,
    candidates,
    lang,
  );
  return { vocabularyEdits, rejectedByValidator };
}
