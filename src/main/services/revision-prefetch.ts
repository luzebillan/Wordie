import { CLOZE_PREFETCH_CONCURRENCY, selectPrefetchTargets } from '../../domain/srs';
import type { UsefulExpressionCard } from '../../shared/contracts/cards';
import type { DomainError } from '../../shared/contracts/errors';
import type {
  RevisionClozeEntry,
  RevisionClozeEvent,
  RevisionPrefetchSnapshot,
} from '../../shared/contracts/ipc';
import { PROMPT_RESPONSE_SCHEMAS, type PromptOutputMap } from '../../shared/contracts/prompts';
import { err, ok, type Result } from '../../shared/contracts/result';
import type { PromptId } from '../../shared/contracts/settings';
import type { DbHandle } from '../boundary/db/connection';
import { getCardById, listCards } from '../boundary/db/repos/cards-repo';
import { getAllSettings } from '../boundary/db/repos/settings-repo';
import { callStructured, type LlmGatewayConfig } from '../boundary/llm-gateway';

const DEFAULT_AI_URL = 'https://bak.cabo.lol/v1';
const DEFAULT_AI_MODEL = 'gemini-3.8-flash';
const DEFAULT_CLOZE_TIMEOUT_MS = 15_000;
const CIRCUIT_BREAKER_STATUSES = new Set([401, 402, 403, 429]);

type ClozeOutput = PromptOutputMap['generate-revision-cloze'];
type EventSink = (event: RevisionClozeEvent) => void;
type PrefetchOptions = Readonly<{
  clozeTimeoutMs?: number;
  promptsDir?: string;
  onEvent?: EventSink;
}>;
type QueuedTarget = Readonly<{
  card: UsefulExpressionCard;
  epoch: number;
  db: DbHandle;
  options?: PrefetchOptions;
}>;

const epochs = new Map<number, number>();
const cache = new Map<number, RevisionClozeEntry>();
const pendingQueue: QueuedTarget[] = [];
const activeTasks = new Set<Promise<void>>();
let activeWorkerCount = 0;
let circuitPaused = false;
let pauseError: DomainError | undefined;

const currentEpoch = (cardId: number): number => epochs.get(cardId) ?? 0;

const isTransientError = (error: DomainError): boolean =>
  error.code === 'LLM_UNREACHABLE' && (error.statusCode === undefined || error.statusCode >= 500);

const isCircuitBreakerError = (error: DomainError): boolean =>
  error.code === 'LLM_UNCONFIGURED' ||
  (error.code === 'LLM_UNREACHABLE' &&
    error.statusCode !== undefined &&
    CIRCUIT_BREAKER_STATUSES.has(error.statusCode));

const isCachedAtCurrentEpoch = (cardId: number): boolean => {
  const entry = cache.get(cardId);
  return entry !== undefined && entry.epoch === currentEpoch(cardId);
};

function extractCustomPrompts(raw: unknown): Partial<Record<PromptId, string>> {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return {};
  const out: Partial<Record<PromptId, string>> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v === 'string') {
      out[k as PromptId] = v;
    }
  }
  return out;
}

async function loadLlmConfig(
  db: DbHandle,
  options?: PrefetchOptions,
): Promise<Result<LlmGatewayConfig>> {
  const settingsRes = await getAllSettings(db);
  if (!settingsRes.ok) return settingsRes;
  const raw = settingsRes.value;
  return ok({
    aiUrl: typeof raw['aiUrl'] === 'string' ? raw['aiUrl'] : DEFAULT_AI_URL,
    aiKey: typeof raw['aiKey'] === 'string' ? raw['aiKey'] : '',
    aiModel: typeof raw['aiModel'] === 'string' ? raw['aiModel'] : DEFAULT_AI_MODEL,
    customPrompts: extractCustomPrompts(raw['customPrompts']),
    timeoutMs: options?.clozeTimeoutMs ?? DEFAULT_CLOZE_TIMEOUT_MS,
    ...(options?.promptsDir !== undefined ? { promptsDir: options.promptsDir } : {}),
  });
}

async function fetchClozeWithRetry(
  card: UsefulExpressionCard,
  config: LlmGatewayConfig,
): Promise<Result<ClozeOutput>> {
  const schema = PROMPT_RESPONSE_SCHEMAS['generate-revision-cloze'];
  const input = { expression: card.expression, meaning: card.meaning };
  const first = await callStructured('generate-revision-cloze', input, schema, config);
  if (first.ok) return ok(first.value.data);
  if (!isTransientError(first.error)) return first;
  const retry = await callStructured('generate-revision-cloze', input, schema, config);
  return retry.ok ? ok(retry.value.data) : retry;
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
  const cfgRes = await loadLlmConfig(db, options);
  if (!cfgRes.ok) {
    storeEntry({ cardId: card.id, epoch, status: 'failed', error: cfgRes.error }, options?.onEvent);
    return;
  }
  const clozeRes = await fetchClozeWithRetry(card, cfgRes.value);
  if (currentEpoch(card.id) !== epoch) return;
  if (clozeRes.ok) {
    storeEntry(
      { cardId: card.id, epoch, status: 'ready', cloze: clozeRes.value },
      options?.onEvent,
    );
    return;
  }
  storeEntry({ cardId: card.id, epoch, status: 'failed', error: clozeRes.error }, options?.onEvent);
  if (isCircuitBreakerError(clozeRes.error)) {
    tripCircuit(clozeRes.error, options?.onEvent);
  }
}

function drainPrefetchQueue(): void {
  while (
    !circuitPaused &&
    activeWorkerCount < CLOZE_PREFETCH_CONCURRENCY &&
    pendingQueue.length > 0
  ) {
    const next = pendingQueue.shift();
    if (next === undefined) break;
    activeWorkerCount += 1;
    const task = runPrefetchItem(next).then(() => {
      activeWorkerCount -= 1;
      activeTasks.delete(task);
      drainPrefetchQueue();
    });
    activeTasks.add(task);
  }
}

export function invalidateClozeOnRequeue(cardId: number): void {
  epochs.set(cardId, currentEpoch(cardId) + 1);
  cache.delete(cardId);
  for (let i = pendingQueue.length - 1; i >= 0; i -= 1) {
    if (pendingQueue[i]?.card.id === cardId) pendingQueue.splice(i, 1);
  }
}

export function resetPrefetchState(): void {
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
  const epoch = currentEpoch(cardId);
  const cached = cache.get(cardId);
  if (
    !forceRegenerate &&
    cached !== undefined &&
    cached.epoch === epoch &&
    cached.status === 'ready'
  ) {
    return ok(cached.cloze);
  }
  const cfgRes = await loadLlmConfig(db, options);
  if (!cfgRes.ok) return cfgRes;
  const res = await fetchClozeWithRetry(cardRes.value, cfgRes.value);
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
  const candidateIds =
    activeCardId !== undefined ? [activeCardId, ...upcomingCardIds] : [...upcomingCardIds];
  const cardsRes = await listCards(db, { ids: [...new Set(candidateIds)] });
  if (!cardsRes.ok) return cardsRes;
  const ueById = new Map<number, UsefulExpressionCard>();
  for (const card of cardsRes.value) {
    if (card.kind === 'useful_expression') ueById.set(card.id, card);
  }
  const targets = selectPrefetchTargets(
    upcomingCardIds,
    (id) => ueById.has(id) && !isCachedAtCurrentEpoch(id),
    activeCardId,
  );
  pendingQueue.length = 0;
  for (const id of targets) {
    const card = ueById.get(id);
    if (card !== undefined) {
      pendingQueue.push({
        card,
        epoch: currentEpoch(id),
        db,
        ...(options !== undefined ? { options } : {}),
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
