import type { RewriteLimits } from './settings';
import type { CardKind } from './cards';

export type RewriteRejectionReason =
  'rw21aSpanMissing' | 'rw21bNoOp' | 'rw21cCardMismatch' | 'rw22AlreadyUsed' | 'overlappingSpan';

export type RewriteIntentInput = Readonly<{
  span: string;
  plainMeaning: string;
  synonyms: readonly string[];
}>;

export type RewriteRawEditInput = Readonly<{
  span: string;
  replacement: string;
  cardId: number;
  explanation: string;
}>;

export type RewriteIntentStatus =
  'kept' | 'dropped_empty_span' | 'dropped_span_not_in_corrected_draft';

export type RewriteTracedIntent = RewriteIntentInput &
  Readonly<{
    status: RewriteIntentStatus;
    spanLemmas: readonly string[];
  }>;

export type RewriteLlmCallMeta = Readonly<{
  model: string;
  latencyMs: number;
  tokensUsed: number;
  attempts: 1 | 2;
  isCustomPrompt: boolean;
}>;

export type RewritePassATrace = RewriteLlmCallMeta &
  Readonly<{
    intents: readonly RewriteTracedIntent[];
  }>;

export type RewriteRetrievalMode = 'p2_union_synonyms' | 'q3_sliding_window' | 'empty_bank';
export type RewriteCandidateChannel =
  'dense_top20' | 'synonym_union' | 'dense_fill' | 'q3_dense_top20';

export type RewriteScoredCandidateTrace = Readonly<{
  id: number;
  kind: CardKind;
  expression: string;
  meaning: string;
  score: number;
  matchesSynonym: boolean;
  selectedInFinalPool: boolean;
  finalPoolRank: number | null;
}>;

export type RewriteQueryTrace = Readonly<{
  queryIndex: number;
  querySpan: string;
  embeddedText: string;
  synonyms: readonly string[];
  excludedByOverlapCount: number;
  topMatches: readonly RewriteScoredCandidateTrace[];
}>;

export type RewritePoolCandidateTrace = Readonly<{
  rank: number;
  channel: RewriteCandidateChannel;
  id: number;
  kind: CardKind;
  expression: string;
  meaning: string;
  bestScore: number;
  bestQueryIndex: number;
  bestQuerySpan: string;
  matchesSynonym: boolean;
  cardLemmas: readonly string[];
}>;

export type RewriteRetrievalTrace = Readonly<{
  limits: RewriteLimits;
  mode: RewriteRetrievalMode;
  bankSize: number;
  bankByKind: Readonly<Record<CardKind, number>>;
  latencyMs: number;
  perQueryTopMatches: readonly RewriteQueryTrace[];
  candidates: readonly RewritePoolCandidateTrace[];
}>;

export type RewritePassBTrace = Readonly<{
  skipped: boolean;
  llm?: RewriteLlmCallMeta;
  rawEdits: readonly RewriteRawEditInput[];
}>;

export type RewriteValidatorDecision = Readonly<{
  edit: RewriteRawEditInput;
  cardExpression?: string;
  accepted: boolean;
  rejectionReason?: RewriteRejectionReason;
  spanLemmas: readonly string[];
  replacementLemmas: readonly string[];
  cardLemmas: readonly string[];
}>;

export type RewriteValidationTrace = Readonly<{
  decisions: readonly RewriteValidatorDecision[];
}>;

export type RewritePipelineTrace = Readonly<{
  passA: RewritePassATrace;
  retrieval: RewriteRetrievalTrace;
  passB: RewritePassBTrace;
  validation: RewriteValidationTrace;
}>;

export type ProbeRewriteCardRequest = Readonly<{
  limits?: RewriteLimits;
  query: string;
  correctedDraft: string;
  validIntents: readonly RewriteIntentInput[];
  rawPassBEdits: readonly RewriteRawEditInput[];
}>;

export type RewriteProbedCardFate =
  | 'accepted'
  | 'rejected_by_validator'
  | 'not_selected_by_pass_b'
  | 'synonym_overflow_cutoff'
  | 'below_similarity_floor'
  | 'below_retrieval_cutoff'
  | 'excluded_by_lemma_overlap';

export type RewriteProbedCardItem = Readonly<{
  id: number;
  kind: CardKind;
  expression: string;
  meaning: string;
  cardLemmas: readonly string[];
  fate: RewriteProbedCardFate;
  globalEligibleRank: number | null;
  totalEligibleCards: number;
  finalPoolRank: number | null;
  channel: RewriteCandidateChannel | null;
  bestScore: number | null;
  bestQuerySpan: string | null;
  bestQueryEmbeddedText: string | null;
  matchesSynonym: boolean;
  matchedSynonyms: readonly string[];
  excludedQuerySpans: readonly string[];
  validatorRejectionReason?: RewriteRejectionReason;
}>;

export type ProbeRewriteCardResponse = Readonly<{
  mode: RewriteRetrievalMode;
  bankSize: number;
  totalMatchedInBank: number;
  items: readonly RewriteProbedCardItem[];
}>;
