import type { z } from 'zod';
import {
  applyCorrections,
  buildQ3Chunks,
  rankDenseQ3,
  rankP2UnionSynonyms,
  validatePassBEdits,
  type RawIntent,
  type RejectedDiagnostics,
  type RetrievedCandidate,
} from '../../domain/rewrite';
import type {
  CorrectionEdit,
  PracticeRewriteResponse,
  VocabularyEdit,
} from '../../shared/contracts/ipc';
import {
  PROMPT_RESPONSE_SCHEMAS as SCHEMAS,
  type PromptOutputMap,
} from '../../shared/contracts/prompts';
import { err, ok, type DegradedReason, type Result } from '../../shared/contracts/result';
import type { DbHandle } from '../boundary/db/connection';
import { listCardEmbeddings, type CardEmbeddingRow } from '../boundary/db/repos/cards-repo';
import { embedBatch, type EmbedderOptions } from '../boundary/embedder';
import { callStructured, type LlmGatewayConfig } from '../boundary/llm-gateway';
import { buildLlmGatewayConfig, type SettingsServiceOptions } from './settings-service';

export type EmbedBatchFn = (texts: readonly string[]) => Promise<Result<readonly Float32Array[]>>;

export type RewriteServiceOptions = Readonly<{
  embedder?: EmbedderOptions;
  embedBatch?: EmbedBatchFn;
  promptsDir?: string;
  timeoutMs?: number;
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
type RetrievalOutcome = Readonly<{
  candidates: readonly RetrievedCandidate[];
  degraded?: readonly DegradedReason[];
}>;

const ZERO_REJECTED: RejectedDiagnostics = {
  rw21aSpanMissing: 0,
  rw21bNoOp: 0,
  rw21cCardMismatch: 0,
  rw22AlreadyUsed: 0,
  overlappingSpan: 0,
};

const validateDraft = (raw: string): Result<string> => {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return err({
      code: 'VALIDATION_ERROR',
      issues: [{ path: 'draft', message: 'draft must not be empty' }],
      message: 'draft must not be empty',
    });
  }
  return ok(trimmed);
};

const toLlmOptions = (options?: RewriteServiceOptions): SettingsServiceOptions => ({
  ...(options?.promptsDir !== undefined ? { promptsDir: options.promptsDir } : {}),
  ...(options?.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
});

const buildRewriteResponse = (
  base: RewriteBase,
  vocabularyEdits: readonly VocabularyEdit[],
  candidateCount: number,
  rejectedByValidator: RejectedDiagnostics,
): PracticeRewriteResponse => ({
  ...base,
  vocabularyEdits,
  ...(vocabularyEdits.length === 0 ? { emptyReason: 'no_matching_cards_in_bank' as const } : {}),
  diagnostics: { candidateCount, rejectedByValidator },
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

async function retrieveCandidates(
  cards: readonly CardEmbeddingRow[],
  correctedDraft: string,
  validIntents: readonly RawIntent[],
  options?: RewriteServiceOptions,
): Promise<Result<RetrievalOutcome>> {
  const runEmbed: EmbedBatchFn =
    options?.embedBatch ?? ((texts) => embedBatch(texts, options?.embedder));
  if (validIntents.length > 0) {
    const embRes = await runEmbed(validIntents.map((intent) => intent.plainMeaning));
    if (!embRes.ok) return embRes;
    return ok({ candidates: rankP2UnionSynonyms(cards, validIntents, embRes.value) });
  }
  const chunks = buildQ3Chunks(correctedDraft);
  const embRes = await runEmbed(chunks.map((chunk) => chunk.text));
  if (!embRes.ok) return embRes;
  return ok({
    candidates: rankDenseQ3(cards, chunks, embRes.value),
    degraded: ['intent_extraction_empty'],
  });
}

async function runPassB(
  base: RewriteBase,
  candidates: readonly RetrievedCandidate[],
  cfg: LlmGatewayConfig,
  degraded?: readonly DegradedReason[],
): Promise<Result<PracticeRewriteResponse>> {
  const passBRes = await callStructured(
    'rewrite-pass-b',
    { correctedDraft: base.correctedDraft, candidates },
    SCHEMAS['rewrite-pass-b'],
    cfg,
  );
  if (!passBRes.ok) return passBRes;
  const { vocabularyEdits, rejectedByValidator } = validatePassBEdits(
    base.correctedDraft,
    passBRes.value.data.edits,
    candidates,
  );
  return ok(
    buildRewriteResponse(base, vocabularyEdits, candidates.length, rejectedByValidator),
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
  const cfgRes = await buildLlmGatewayConfig(db, toLlmOptions(options));
  if (!cfgRes.ok) return cfgRes;
  const passARes = await callStructured(
    'rewrite-pass-a',
    { draft: draftRes.value },
    SCHEMAS['rewrite-pass-a'],
    cfgRes.value,
  );
  if (!passARes.ok) return passARes;

  const { correctedDraft, corrections, validIntents } = applyCorrections(
    draftRes.value,
    passARes.value.data.corrections,
    passARes.value.data.intents,
  );
  const base: RewriteBase = { originalDraft: draftRes.value, correctedDraft, corrections };
  const cardsRes = await listCardEmbeddings(db);
  if (!cardsRes.ok) return cardsRes;
  if (cardsRes.value.length === 0) {
    return ok(buildRewriteResponse(base, [], 0, ZERO_REJECTED));
  }

  const retRes = await retrieveCandidates(cardsRes.value, correctedDraft, validIntents, options);
  if (!retRes.ok) return retRes;
  const { candidates, degraded } = retRes.value;
  // Short-circuit before Pass B when no candidate survives retrieval/RW-22 (G5 N1, RW-23).
  if (candidates.length === 0) {
    return ok(buildRewriteResponse(base, [], 0, ZERO_REJECTED), degraded);
  }
  return runPassB(base, candidates, cfgRes.value, degraded);
}
