import type { UsefulExpressionCard } from '../../shared/contracts/cards';
import type { DomainError } from '../../shared/contracts/errors';
import type { RevisionCloze as ClozeOutput } from '../../shared/contracts/ipc';
import { PROMPT_RESPONSE_SCHEMAS, REPEATED_CLOZE_MESSAGE } from '../../shared/contracts/prompts';
import { err, ok, type Result } from '../../shared/contracts/result';
import type { AppSettings } from '../../shared/contracts/settings';
import type { DbHandle } from '../boundary/db/connection';
import { fingerprint, rememberSentences } from '../boundary/db/repos/cloze-history-repo';
import { callStructured } from '../boundary/llm-gateway';
import { llmConfigFor } from './settings-service';
import type { Evidence } from './revision-corpus';
const CIRCUIT_BREAKER_STATUSES = new Set([401, 402, 403, 429]);
const isTransientError = (error: DomainError): boolean =>
  error.code === 'LLM_UNREACHABLE' &&
  error.failure !== 'quota' &&
  (error.statusCode === undefined || error.statusCode === 408 || error.statusCode >= 500);

export const isModelPause = (error: DomainError): boolean =>
  error.code === 'LLM_UNCONFIGURED' ||
  (error.code === 'LLM_UNREACHABLE' &&
    (error.failure === 'quota' ||
      (error.statusCode !== undefined && CIRCUIT_BREAKER_STATUSES.has(error.statusCode))));

export function ready(cloze: ClozeOutput): Result<ClozeOutput> {
  const reason = cloze.source?.fallback;
  return ok(cloze, reason ? [reason] : undefined);
}

export async function generateExercise(
  db: DbHandle,
  card: UsefulExpressionCard,
  settings: AppSettings,
  { lines, fallback }: Evidence,
  previous: readonly string[],
  options: Readonly<{ clozeTimeoutMs?: number; promptsDir?: string }> | undefined,
  current: () => boolean,
): Promise<Result<ClozeOutput>> {
  const config = llmConfigFor(settings, {
    ...options,
    ...(options?.clozeTimeoutMs !== undefined ? { timeoutMs: options.clozeTimeoutMs } : {}),
  });
  const source = { excerpts: lines.length, ...(fallback ? { fallback } : {}) };
  const recorded = await rememberSentences(db, card.id, 'corpus', lines);
  if (!recorded.ok) return recorded;
  const schema = PROMPT_RESPONSE_SCHEMAS['generate-revision-exercise'].refine(
    (exercise) => !previous.includes(fingerprint(exercise.sentenceWithBlank)),
    {
      path: ['sentenceWithBlank'],
      message: REPEATED_CLOZE_MESSAGE,
    },
  );
  const input = {
    expression: card.expression,
    meaning: card.meaning,
    corpus: JSON.stringify(lines),
  };
  const run = () => callStructured('generate-revision-exercise', input, schema, config);
  const first = await run();
  const result = !first.ok && isTransientError(first.error) ? await run() : first;
  if (!result.ok) return result;
  const exercise = result.value.data;
  if (!current())
    return err({
      code: 'CONFLICT_ERROR',
      reason: 'stale_cloze',
      message: 'This exercise is no longer current.',
    });
  const saved = await rememberSentences(db, card.id, 'exercise', [exercise.sentenceWithBlank]);
  return saved.ok ? ready({ ...exercise, source }) : saved;
}
