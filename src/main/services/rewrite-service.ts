import type { RewriteLimits } from '../../shared/contracts/settings';
import type { z } from 'zod';
import {
  applyCorrections,
  buildP2QuerySpecs,
  buildQ3Chunks,
  buildQ3QuerySpecs,
  buildRetrievalTrace,
  evaluateRetrieval,
  probeCardsInRetrieval,
  tracePassAIntents,
  tracePassBValidation,
  type EvaluatedRetrieval,
  type RawIntent,
  type RejectedDiagnostics,
  type RetrievedCandidate,
} from '../../domain/rewrite';
import { REWRITE_CARD_KIND } from '../../domain/rewrite/retrieval';
import type {
  CorrectionEdit,
  PracticeRewriteResponse,
  VocabularyEdit,
} from '../../shared/contracts/ipc';
import {
  PROMPT_RESPONSE_SCHEMAS as SCHEMAS,
  type CallStructuredSuccess,
  type PromptInputMap,
  type PromptOutputMap,
} from '../../shared/contracts/prompts';
import { err, ok, type DegradedReason, type Result } from '../../shared/contracts/result';
import type {
  ProbeRewriteCardRequest,
  ProbeRewriteCardResponse,
  RewriteLlmCallMeta,
  RewritePassATrace,
  RewritePipelineTrace,
  RewriteRetrievalTrace,
} from '../../shared/contracts/rewrite-trace';
import type { DbHandle } from '../boundary/db/connection';
import { listCardEmbeddings, type CardEmbeddingRow } from '../boundary/db/repos/cards-repo';
import { embedBatch, type EmbedderOptions } from '../boundary/embedder';
import { callStructured, type LlmGatewayConfig } from '../boundary/llm-gateway';
import {
  buildLlmGatewayConfig,
  loadAppSettings,
  llmConfigFor,
  type SettingsServiceOptions,
} from './settings-service';

export type EmbedBatchFn = (texts: readonly string[]) => Promise<Result<readonly Float32Array[]>>;

export type RewriteServiceOptions = Readonly<{
  embedder?: EmbedderOptions;
  embedBatch?: EmbedBatchFn;
  promptsDir?: string;
  timeoutMs?: number;
  now?: () => number;
}>;

export type PracticeDraftInput = Readonly<{
  draft: string;
}>;

type CompanionPromptId = 'practice-pure-listener' | 'practice-ai-version';
type RewriteBase = Readonly<{
  originalDraft: string;
  correctedDraft: string;
  corrections: readonly CorrectionEdit[];
}>;
type EvaluatedRetrievalOutcome = Readonly<{
  evaluated: EvaluatedRetrieval;
  retrievalTrace: RewriteRetrievalTrace;
  degraded?: readonly DegradedReason[];
}>;

const ZERO_REJECTED: RejectedDiagnostics = {
  rw21aSpanMissing: 0,
  rw21bNoOp: 0,
  rw21cCardMismatch: 0,
  rw22AlreadyUsed: 0,
  overlappingSpan: 0,
};

const clockOf = (options?: RewriteServiceOptions): (() => number) =>
  options?.now ?? (() => performance.now());

const elapsedMs = (startedAt: number, clock: () => number): number =>
  Math.max(0, Math.round(clock() - startedAt));

const validationErr = (path: string, message: string): Result<never> =>
  err({ code: 'VALIDATION_ERROR', issues: [{ path, message }], message });

const validateDraft = (raw: string): Result<string> => {
  const trimmed = raw.trim();
  return trimmed.length === 0 ? validationErr('draft', 'draft must not be empty') : ok(trimmed);
};

const toLlmOptions = (options?: RewriteServiceOptions): SettingsServiceOptions => ({
  ...(options?.promptsDir !== undefined ? { promptsDir: options.promptsDir } : {}),
  ...(options?.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
});

const toLlmMeta = <T>(
  model: string,
  latencyMs: number,
  reply: CallStructuredSuccess<T>,
): RewriteLlmCallMeta => ({
  model: model.trim(),
  latencyMs,
  tokensUsed: reply.tokensUsed,
  attempts: reply.attempts,
  isCustomPrompt: reply.isCustomPrompt,
});

const buildRewriteResponse = (
  base: RewriteBase,
  vocabularyEdits: readonly VocabularyEdit[],
  candidateCount: number,
  rejectedByValidator: RejectedDiagnostics,
  trace: RewritePipelineTrace,
): PracticeRewriteResponse => ({
  ...base,
  vocabularyEdits,
  ...(vocabularyEdits.length === 0 ? { emptyReason: 'no_matching_cards_in_bank' as const } : {}),
  diagnostics: { candidateCount, rejectedByValidator },
  trace,
});

const buildShortCircuitTrace = (
  passA: RewritePassATrace,
  retrieval: RewriteRetrievalTrace,
): RewritePipelineTrace => ({
  passA,
  retrieval,
  passB: { skipped: true, rawEdits: [] },
  validation: { decisions: [] },
});

async function runCompanionPrompt<K extends CompanionPromptId>(
  db: DbHandle,
  promptId: K,
  input: PracticeDraftInput,
  schema: z.ZodType<PromptOutputMap[K]>,
  options?: RewriteServiceOptions,
): Promise<Result<PromptOutputMap[K]>> {
  const draftRes = validateDraft(input.draft);
  if (!draftRes.ok) return draftRes;
  const cfgRes = await buildLlmGatewayConfig(db, toLlmOptions(options));
  if (!cfgRes.ok) return cfgRes;
  const res = await callStructured(promptId, { draft: draftRes.value }, schema, cfgRes.value);
  return res.ok ? ok(res.value.data) : res;
}

async function evaluateRewriteRetrieval(
  cards: readonly CardEmbeddingRow[],
  correctedDraft: string,
  validIntents: readonly RawIntent[],
  limits: RewriteLimits,
  options?: RewriteServiceOptions,
): Promise<Result<EvaluatedRetrievalOutcome>> {
  const clock = clockOf(options);
  const startedAt = clock();
  const runEmbed: EmbedBatchFn =
    options?.embedBatch ?? ((texts) => embedBatch(texts, options?.embedder));
  if (validIntents.length > 0) {
    const embRes = await runEmbed(validIntents.map((intent) => intent.plainMeaning));
    if (!embRes.ok) return embRes;
    const queries = buildP2QuerySpecs(validIntents, embRes.value);
    const evaluated = evaluateRetrieval('p2_union_synonyms', cards, queries, undefined, limits);
    const retrievalTrace = buildRetrievalTrace(evaluated, elapsedMs(startedAt, clock));
    return ok({ evaluated, retrievalTrace });
  }
  const chunks = buildQ3Chunks(correctedDraft);
  const embRes = await runEmbed(chunks.map((chunk) => chunk.text));
  if (!embRes.ok) return embRes;
  const queries = buildQ3QuerySpecs(chunks, embRes.value);
  const evaluated = evaluateRetrieval('q3_sliding_window', cards, queries, undefined, limits);
  const retrievalTrace = buildRetrievalTrace(evaluated, elapsedMs(startedAt, clock));
  return ok({ evaluated, retrievalTrace, degraded: ['intent_extraction_empty'] });
}

async function runTracedPassB(
  base: RewriteBase,
  passATrace: RewritePassATrace,
  retrievalTrace: RewriteRetrievalTrace,
  candidates: readonly RetrievedCandidate[],
  cfg: LlmGatewayConfig,
  clock: () => number,
  degraded?: readonly DegradedReason[],
): Promise<Result<PracticeRewriteResponse>> {
  const startedAt = clock();
  const promptCandidates: PromptInputMap['rewrite-pass-b']['candidates'] =
    retrievalTrace.candidates.map((c) => ({
      id: c.id,
      kind: REWRITE_CARD_KIND,
      expression: c.expression,
      meaning: c.meaning,
      suggestedFor: c.bestQuerySpan,
    }));
  const passBRes = await callStructured(
    'rewrite-pass-b',
    { correctedDraft: base.correctedDraft, candidates: promptCandidates },
    SCHEMAS['rewrite-pass-b'],
    cfg,
  );
  if (!passBRes.ok) return passBRes;
  const rawEdits = passBRes.value.data.edits;
  const { vocabularyEdits, rejectedByValidator, validationTrace } = tracePassBValidation(
    base.correctedDraft,
    rawEdits,
    candidates,
  );
  const trace: RewritePipelineTrace = {
    passA: passATrace,
    retrieval: retrievalTrace,
    passB: {
      skipped: false,
      llm: toLlmMeta(cfg.aiModel, elapsedMs(startedAt, clock), passBRes.value),
      rawEdits,
    },
    validation: validationTrace,
  };
  return ok(
    buildRewriteResponse(base, vocabularyEdits, candidates.length, rejectedByValidator, trace),
    degraded,
  );
}

export function practicePureListener(
  db: DbHandle,
  input: PracticeDraftInput,
  options?: RewriteServiceOptions,
): Promise<Result<PromptOutputMap['practice-pure-listener']>> {
  return runCompanionPrompt(
    db,
    'practice-pure-listener',
    input,
    SCHEMAS['practice-pure-listener'],
    options,
  );
}

export function practiceAiVersion(
  db: DbHandle,
  input: PracticeDraftInput,
  options?: RewriteServiceOptions,
): Promise<Result<PromptOutputMap['practice-ai-version']>> {
  return runCompanionPrompt(
    db,
    'practice-ai-version',
    input,
    SCHEMAS['practice-ai-version'],
    options,
  );
}

export async function practiceRewrite(
  db: DbHandle,
  input: PracticeDraftInput,
  options?: RewriteServiceOptions,
): Promise<Result<PracticeRewriteResponse>> {
  const draftRes = validateDraft(input.draft);
  if (!draftRes.ok) return draftRes;
  const settings = await loadAppSettings(db);
  if (!settings.ok) return settings;
  const cfg = llmConfigFor(settings.value, toLlmOptions(options));
  const { rewriteMaxCandidates, rewriteMinSimilarity } = settings.value;
  const limits = { rewriteMaxCandidates, rewriteMinSimilarity };
  const clock = clockOf(options);
  const passAStarted = clock();
  const passARes = await callStructured(
    'rewrite-pass-a',
    { draft: draftRes.value },
    SCHEMAS['rewrite-pass-a'],
    cfg,
  );
  if (!passARes.ok) return passARes;

  const { correctedDraft, corrections, validIntents } = applyCorrections(
    draftRes.value,
    passARes.value.data.corrections,
    passARes.value.data.intents,
  );
  const passATrace: RewritePassATrace = {
    ...toLlmMeta(cfg.aiModel, elapsedMs(passAStarted, clock), passARes.value),
    intents: tracePassAIntents(correctedDraft, passARes.value.data.intents),
  };
  const base: RewriteBase = { originalDraft: draftRes.value, correctedDraft, corrections };
  const cardsRes = await listCardEmbeddings(db, REWRITE_CARD_KIND);
  if (!cardsRes.ok) return cardsRes;
  if (cardsRes.value.length === 0) {
    const emptyEval = evaluateRetrieval('empty_bank', [], [], undefined, limits);
    const emptyTrace = buildShortCircuitTrace(passATrace, buildRetrievalTrace(emptyEval, 0));
    return ok(buildRewriteResponse(base, [], 0, ZERO_REJECTED, emptyTrace));
  }

  const retRes = await evaluateRewriteRetrieval(
    cardsRes.value,
    correctedDraft,
    validIntents,
    limits,
    options,
  );
  if (!retRes.ok) return retRes;
  const { evaluated, retrievalTrace, degraded } = retRes.value;
  // Short-circuit before Pass B when no candidate survives retrieval/RW-22 (G5 N1, RW-23).
  if (evaluated.candidates.length === 0) {
    const trace = buildShortCircuitTrace(passATrace, retrievalTrace);
    return ok(buildRewriteResponse(base, [], 0, ZERO_REJECTED, trace), degraded);
  }
  return runTracedPassB(
    base,
    passATrace,
    retrievalTrace,
    evaluated.candidates,
    cfg,
    clock,
    degraded,
  );
}

export async function probeRewriteCard(
  db: DbHandle,
  input: ProbeRewriteCardRequest,
  options?: RewriteServiceOptions,
): Promise<Result<ProbeRewriteCardResponse>> {
  if (input.query.trim().length === 0) {
    return validationErr('query', 'query must not be empty');
  }
  if (input.correctedDraft.trim().length === 0) {
    return validationErr('correctedDraft', 'correctedDraft must not be empty');
  }
  const cardsRes = await listCardEmbeddings(db, REWRITE_CARD_KIND);
  if (!cardsRes.ok) return cardsRes;
  if (cardsRes.value.length === 0) {
    return ok({ mode: 'empty_bank', bankSize: 0, totalMatchedInBank: 0, items: [] });
  }
  const settings = input.limits ? ok(input.limits) : await loadAppSettings(db);
  if (!settings.ok) return settings;
  const { rewriteMaxCandidates, rewriteMinSimilarity } = settings.value;
  const validIntents = input.validIntents.filter(
    (intent) => intent.span.trim() !== '' && input.correctedDraft.includes(intent.span),
  );
  const retRes = await evaluateRewriteRetrieval(
    cardsRes.value,
    input.correctedDraft,
    validIntents,
    { rewriteMaxCandidates, rewriteMinSimilarity },
    options,
  );
  if (!retRes.ok) return retRes;
  const probed = probeCardsInRetrieval({
    query: input.query,
    correctedDraft: input.correctedDraft,
    evaluated: retRes.value.evaluated,
    rawPassBEdits: input.rawPassBEdits,
  });
  return ok(probed, retRes.value.degraded);
}
