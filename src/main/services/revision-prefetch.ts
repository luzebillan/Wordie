import { CLOZE_PREFETCH_CONCURRENCY, selectPrefetchTargets } from '../../domain/srs';
import type { UsefulExpressionCard } from '../../shared/contracts/cards';
import type { DomainError } from '../../shared/contracts/errors';
import type {
  RevisionCloze as ClozeOutput,
  RevisionClozeEntry,
  RevisionClozeEvent,
  RevisionPrefetchSnapshot,
} from '../../shared/contracts/ipc';
import { PROMPT_RESPONSE_SCHEMAS, REPEATED_CLOZE_MESSAGE } from '../../shared/contracts/prompts';
import { err, ok, type Result } from '../../shared/contracts/result';
import type { AppSettings } from '../../shared/contracts/settings';
import { createLogger, failureFields } from '../../shared/logger';
import type { DbHandle } from '../boundary/db/connection';
import {
  fingerprint,
  recentClozeHistory,
  rememberSentences,
} from '../boundary/db/repos/cloze-history-repo';
import { getCardById, listCards } from '../boundary/db/repos/cards-repo';
import { callStructured } from '../boundary/llm-gateway';
import { loadAppSettings, llmConfigFor } from './settings-service';
import { clozeEvidence } from './revision-corpus';

const CIRCUIT_BREAKER_STATUSES = new Set([401, 402, 403, 429]);
const logger = createLogger('revision-prefetch');

type EventSink = (event: RevisionClozeEvent) => void;
type PrefetchOptions = Readonly<{
  clozeTimeoutMs?: number;
  promptsDir?: string;
  onEvent?: EventSink;
}>;
type QueuedTarget = Readonly<{
  position: number;
  card: UsefulExpressionCard;
  epoch: number;
  db: DbHandle;
  options: PrefetchOptions | undefined;
}>;

const epochs = new Map<number, number>();
const cache = new Map<number, RevisionClozeEntry>();
const pendingQueue: QueuedTarget[] = [];
const activeTasks = new Set<Promise<void>>();
let concurrency = CLOZE_PREFETCH_CONCURRENCY;
let syncVersion = 0;
const directQueue: (() => Promise<void>)[] = [];
let circuitPaused = false;
let pauseError: DomainError | undefined;

const currentEpoch = (cardId: number): number => epochs.get(cardId) ?? 0;
const prefetchLimit = (settings: AppSettings) => settings.clozeLookahead ?? Infinity;

const isTransientError = (error: DomainError): boolean =>
  error.code === 'LLM_UNREACHABLE' &&
  error.failure !== 'quota' &&
  (error.statusCode === undefined || error.statusCode === 408 || error.statusCode >= 500);

const isCircuitBreakerError = (error: DomainError): boolean =>
  error.code === 'LLM_UNCONFIGURED' ||
  (error.code === 'LLM_UNREACHABLE' &&
    (error.failure === 'quota' ||
      (error.statusCode !== undefined && CIRCUIT_BREAKER_STATUSES.has(error.statusCode))));

const isCachedAtCurrentEpoch = (cardId: number): boolean => {
  const entry = cache.get(cardId);
  return entry !== undefined && entry.epoch === currentEpoch(cardId);
};

function ready(cloze: ClozeOutput): Result<ClozeOutput> {
  const reason = cloze.source?.fallback;
  return ok(cloze, reason ? [reason] : undefined);
}

async function fetchClozeWithRetry(
  db: DbHandle,
  card: UsefulExpressionCard,
  settings: AppSettings,
  options?: PrefetchOptions,
): Promise<Result<ClozeOutput>> {
  const config = llmConfigFor(settings, {
    ...options,
    ...(options?.clozeTimeoutMs !== undefined ? { timeoutMs: options.clozeTimeoutMs } : {}),
  });
  const history = await recentClozeHistory(db, card.id);
  if (!history.ok) return history;
  const { lines, fallback } = await clozeEvidence(settings, card.expression, {
    previous: history.value.corpus,
  });
  if (fallback && !settings.allowAiOnlyFallback) {
    const messages = {
      sketch_no_match: 'No matching example. Check the expression or retry.',
      sketch_unconfigured: 'Configure Sketch Engine in Settings.',
      sketch_timeout: 'Sketch Engine timed out after two attempts.',
      sketch_quota: 'Sketch Engine quota or rate limit reached.',
      sketch_custom_prompt: 'Add {{corpus}} to your custom cloze prompt.',
      sketch_unavailable: 'Sketch Engine unavailable. Check credentials or retry.',
    };
    return err({
      code: 'EXTERNAL_API_ERROR',
      service: 'sketch_engine',
      message: messages[fallback],
    });
  }
  const source = { excerpts: lines.length, ...(fallback ? { fallback } : {}) };
  const recorded = await rememberSentences(db, card.id, 'corpus', lines);
  if (!recorded.ok) return recorded;
  const schema = PROMPT_RESPONSE_SCHEMAS['generate-revision-cloze'].refine(
    (exercise) => !history.value.exercise.includes(fingerprint(exercise.sentenceWithBlank)),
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
  const run = () => callStructured('generate-revision-cloze', input, schema, config);
  const first = await run();
  const result = !first.ok && isTransientError(first.error) ? await run() : first;
  if (!result.ok) return result;
  const exercise = result.value.data;
  const saved = await rememberSentences(db, card.id, 'exercise', [exercise.sentenceWithBlank]);
  return saved.ok ? ready({ ...exercise, source }) : saved;
}

function storeEntry(entry: RevisionClozeEntry, onEvent?: EventSink): void {
  if (currentEpoch(entry.cardId) !== entry.epoch) return;
  cache.set(entry.cardId, entry);
  onEvent?.({ type: 'entry-updated', entry });
}

function tripCircuit(error: DomainError, onEvent?: EventSink): void {
  if (circuitPaused) return;
  circuitPaused = true;
  pauseError = error;
  pendingQueue.length = 0;
  onEvent?.({ type: 'circuit-paused', error });
}

async function runPrefetchItem(item: QueuedTarget): Promise<void> {
  const { card, epoch, db, options } = item;
  if (circuitPaused || currentEpoch(card.id) !== epoch) return;
  storeEntry({ cardId: card.id, epoch, status: 'pending' }, options?.onEvent);
  const started = performance.now();
  const cfgRes = await loadAppSettings(db);
  const clozeRes = cfgRes.ok ? await fetchClozeWithRetry(db, card, cfgRes.value, options) : cfgRes;
  if (currentEpoch(card.id) !== epoch) return;
  if (clozeRes.ok) {
    storeEntry(
      { cardId: card.id, epoch, status: 'ready', cloze: clozeRes.value },
      options?.onEvent,
    );
    return;
  }
  logger.warn('Revision cloze prefetch failed', {
    channel: 'sync-revision-prefetch',
    stage: 'prefetch',
    elapsedMs: Math.round(performance.now() - started),
    ...failureFields(clozeRes.error),
  });
  storeEntry({ cardId: card.id, epoch, status: 'failed', error: clozeRes.error }, options?.onEvent);
  if (isCircuitBreakerError(clozeRes.error)) {
    tripCircuit(clozeRes.error, options?.onEvent);
  }
}

function drainPrefetchQueue(): void {
  while (activeTasks.size < concurrency) {
    const direct = directQueue.shift();
    const next = direct === undefined && !circuitPaused ? pendingQueue.shift() : undefined;
    const job = direct?.() ?? (next === undefined ? undefined : runPrefetchItem(next));
    if (job === undefined) break;
    const task = job.finally(async () => {
      if (concurrency === 1 && directQueue.length === 0 && (pendingQueue[0]?.position ?? 0) > 0) {
        await new Promise((resolve) => setTimeout(resolve, 650));
      }
      activeTasks.delete(task);
      drainPrefetchQueue();
    });
    activeTasks.add(task);
  }
}

export function applyClozeLimits(settings: AppSettings): void {
  concurrency = settings.clozeConcurrency;
  const lookahead = prefetchLimit(settings);
  const outside = pendingQueue.findIndex((item) => item.position > lookahead);
  if (outside >= 0) pendingQueue.splice(outside);
  drainPrefetchQueue();
}

export function invalidateCloze(cardId: number): void {
  epochs.set(cardId, currentEpoch(cardId) + 1);
  cache.delete(cardId);
  for (let i = pendingQueue.length - 1; i >= 0; i -= 1) {
    if (pendingQueue[i]?.card.id === cardId) pendingQueue.splice(i, 1);
  }
}

export function resetPrefetchState(): void {
  syncVersion += 1;
  concurrency = CLOZE_PREFETCH_CONCURRENCY;
  epochs.clear();
  cache.clear();
  pendingQueue.length = 0;
  circuitPaused = false;
  pauseError = undefined;
}

export async function flushRevisionPrefetch(): Promise<void> {
  while (activeTasks.size > 0) {
    await Promise.all([...activeTasks]);
  }
}

export async function generateClozeForCard(
  db: DbHandle,
  cardId: number,
  forceRegenerate: boolean,
  options?: PrefetchOptions,
): Promise<Result<ClozeOutput>> {
  const cardRes = await getCardById(db, cardId);
  if (!cardRes.ok) return cardRes;
  if (cardRes.value.kind !== 'useful_expression') {
    const msg = 'Cloze generation is only supported for useful_expression cards';
    return err({
      code: 'VALIDATION_ERROR',
      issues: [{ path: 'cardId', message: msg }],
      message: msg,
    });
  }
  const card = cardRes.value;
  const epoch = currentEpoch(cardId);
  const cached = cache.get(cardId);
  if (
    !forceRegenerate &&
    cached !== undefined &&
    cached.epoch === epoch &&
    cached.status === 'ready'
  ) {
    return ready(cached.cloze);
  }
  const cfgRes = await loadAppSettings(db);
  if (!cfgRes.ok) return cfgRes;
  concurrency = cfgRes.value.clozeConcurrency;
  const res = await new Promise<Result<ClozeOutput>>((resolve, reject) => {
    directQueue.push(() =>
      fetchClozeWithRetry(db, card, cfgRes.value, options).then(resolve, reject),
    );
    drainPrefetchQueue();
  });
  if (res.ok) {
    storeEntry({ cardId, epoch, status: 'ready', cloze: res.value }, options?.onEvent);
  } else {
    storeEntry({ cardId, epoch, status: 'failed', error: res.error }, options?.onEvent);
  }
  return res;
}

async function enqueueEligibleTargets(
  db: DbHandle,
  upcomingCardIds: readonly number[],
  activeCardId: number | undefined,
  options?: PrefetchOptions,
): Promise<Result<void>> {
  const version = ++syncVersion;
  pendingQueue.length = 0;
  const candidateIds =
    activeCardId !== undefined ? [activeCardId, ...upcomingCardIds] : [...upcomingCardIds];
  const cardsRes = await listCards(db, { ids: [...new Set(candidateIds)] });
  if (!cardsRes.ok) return cardsRes;
  const config = await loadAppSettings(db);
  if (!config.ok) return config;
  if (version !== syncVersion || circuitPaused) return ok(undefined);
  concurrency = config.value.clozeConcurrency;
  const ueById = new Map<number, UsefulExpressionCard>();
  for (const card of cardsRes.value) {
    if (card.kind === 'useful_expression') ueById.set(card.id, card);
  }
  const targets = selectPrefetchTargets(
    upcomingCardIds,
    (id) => ueById.has(id),
    activeCardId,
    prefetchLimit(config.value),
  );
  // Cached cards occupy their window positions, even when generation failed.
  const offset = targets[0] === activeCardId ? 0 : 1;
  for (const [index, id] of targets.entries()) {
    if (isCachedAtCurrentEpoch(id)) continue;
    const card = ueById.get(id);
    if (card !== undefined) {
      pendingQueue.push({
        position: index + offset,
        card,
        epoch: currentEpoch(id),
        db,
        options,
      });
    }
  }
  drainPrefetchQueue();
  return ok(undefined);
}

function evictCircuitBreakerFailures(): void {
  for (const [cardId, entry] of cache.entries()) {
    if (entry.status === 'failed' && isCircuitBreakerError(entry.error)) {
      cache.delete(cardId);
    }
  }
}

export async function syncPrefetchQueue(
  db: DbHandle,
  upcomingCardIds: readonly number[],
  activeCardId: number | undefined,
  resumePaused: boolean,
  options?: PrefetchOptions,
): Promise<Result<RevisionPrefetchSnapshot>> {
  if (resumePaused && circuitPaused) {
    evictCircuitBreakerFailures();
    circuitPaused = false;
    pauseError = undefined;
    options?.onEvent?.({ type: 'circuit-resumed' });
  }
  if (!circuitPaused) {
    const enqueueRes = await enqueueEligibleTargets(db, upcomingCardIds, activeCardId, options);
    if (!enqueueRes.ok) return enqueueRes;
  }
  return ok({
    entries: [...cache.values()],
    circuitPaused,
    ...(pauseError !== undefined ? { pauseError } : {}),
  });
}
