import { logicalDayAt3AM, scheduleAnkiSm2, type RngFn } from '../../domain/srs';
import type { CardEntity, CardKind } from '../../shared/contracts/cards';
import type {
  ReviewRating,
  RevisionClozeEvent,
  RevisionPrefetchSnapshot,
} from '../../shared/contracts/ipc';
import type { PromptOutputMap } from '../../shared/contracts/prompts';
import { err, ok, type Result } from '../../shared/contracts/result';
import type { DbHandle } from '../boundary/db/connection';
import { getCardById, listCards } from '../boundary/db/repos/cards-repo';
import {
  listReviewLogs,
  recordReview,
  undoReview as undoReviewRepo,
} from '../boundary/db/repos/review-logs-repo';
import {
  flushRevisionPrefetch,
  generateClozeForCard,
  invalidateClozeOnRequeue,
  resetPrefetchState,
  syncPrefetchQueue,
} from './revision-prefetch';

export { flushRevisionPrefetch };

export type GetDueCardsInput = Readonly<{ limit?: number }>;
export type ReviewCardInput = Readonly<{ id: number; rating: ReviewRating }>;
export type ReviewCardOutput = Readonly<{
  card: CardEntity;
  reviewLogId: number;
  rating: ReviewRating;
  requeueInSession: boolean;
}>;
export type UndoReviewInput = Readonly<{ reviewLogId: number }>;
export type DashboardKindStats = Readonly<{ total: number; due: number; reviewedToday: number }>;
export type DashboardStats = Readonly<{
  dueCount: number;
  reviewedTodayCount: number;
  totalCards: number;
  byKind: Record<CardKind, DashboardKindStats>;
}>;
export type GenerateRevisionClozeInput = Readonly<{ cardId: number; forceRegenerate?: boolean }>;
export type SyncRevisionPrefetchInput = Readonly<{
  upcomingCardIds: readonly number[];
  activeCardId?: number;
  resumePaused?: boolean;
}>;
export type RevisionServiceOptions = Readonly<{
  now?: Date;
  rng?: RngFn;
  clozeTimeoutMs?: number;
  promptsDir?: string;
  onEvent?: (event: RevisionClozeEvent) => void;
}>;

const sessionLogsByCard = new Map<number, Set<number>>();

const isPositiveInt = (value: number): boolean => Number.isInteger(value) && value >= 1;

const validationError = (path: string, message: string): Result<never> =>
  err({ code: 'VALIDATION_ERROR', issues: [{ path, message }], message });

const isFirstTryInSession = (cardId: number): boolean =>
  (sessionLogsByCard.get(cardId)?.size ?? 0) === 0;

function trackSessionReview(cardId: number, reviewLogId: number): void {
  const existing = sessionLogsByCard.get(cardId);
  if (existing !== undefined) {
    existing.add(reviewLogId);
    return;
  }
  sessionLogsByCard.set(cardId, new Set([reviewLogId]));
}

function untrackSessionReview(cardId: number, reviewLogId: number): void {
  const existing = sessionLogsByCard.get(cardId);
  if (existing === undefined) return;
  existing.delete(reviewLogId);
  if (existing.size === 0) {
    sessionLogsByCard.delete(cardId);
  }
}

export function resetRevisionState(): void {
  sessionLogsByCard.clear();
  resetPrefetchState();
}

export async function getDueCards(
  db: DbHandle,
  input?: GetDueCardsInput,
  options?: RevisionServiceOptions,
): Promise<Result<readonly CardEntity[]>> {
  const limit = input?.limit;
  if (limit !== undefined && !isPositiveInt(limit)) {
    return validationError('limit', 'limit must be a positive integer');
  }
  const dueBeforeIso = (options?.now ?? new Date()).toISOString();
  return listCards(db, { dueBeforeIso, ...(limit !== undefined ? { limit } : {}) });
}

export async function reviewCard(
  db: DbHandle,
  input: ReviewCardInput,
  options?: RevisionServiceOptions,
): Promise<Result<ReviewCardOutput>> {
  const cardRes = await getCardById(db, input.id);
  if (!cardRes.ok) return cardRes;
  const card = cardRes.value;
  const now = options?.now ?? new Date();
  const { nextSrs, requeueInSession } = scheduleAnkiSm2(card, input.rating, now, options?.rng);
  const isFirstTry = isFirstTryInSession(card.id);
  const recRes = await recordReview(db, {
    cardId: card.id,
    rating: input.rating,
    isFirstTry,
    reviewedAt: now.toISOString(),
    nextSrs,
  });
  if (!recRes.ok) return recRes;
  trackSessionReview(card.id, recRes.value.reviewLog.id);
  if (requeueInSession && card.kind === 'useful_expression') {
    invalidateClozeOnRequeue(card.id);
  }
  return ok({
    card: recRes.value.card,
    reviewLogId: recRes.value.reviewLog.id,
    rating: input.rating,
    requeueInSession,
  });
}

export async function undoReview(
  db: DbHandle,
  input: UndoReviewInput,
  options?: RevisionServiceOptions,
): Promise<Result<CardEntity>> {
  const nowIso = (options?.now ?? new Date()).toISOString();
  const res = await undoReviewRepo(db, input.reviewLogId, nowIso);
  if (res.ok) {
    untrackSessionReview(res.value.id, input.reviewLogId);
  }
  return res;
}

export async function getDashboardStats(
  db: DbHandle,
  options?: RevisionServiceOptions,
): Promise<Result<DashboardStats>> {
  const now = options?.now ?? new Date();
  const nowIso = now.toISOString();
  const sinceIso = logicalDayAt3AM(now, 0);
  const [cardsRes, logsRes] = await Promise.all([listCards(db), listReviewLogs(db, { sinceIso })]);
  if (!cardsRes.ok) return cardsRes;
  if (!logsRes.ok) return logsRes;
  const counts: Record<CardKind, { total: number; due: number; reviewedToday: number }> = {
    useful_expression: { total: 0, due: 0, reviewedToday: 0 },
    daily_word: { total: 0, due: 0, reviewedToday: 0 },
    glossary: { total: 0, due: 0, reviewedToday: 0 },
    ready_version: { total: 0, due: 0, reviewedToday: 0 },
  };
  const kindById = new Map<number, CardKind>();
  let dueCount = 0;
  for (const card of cardsRes.value) {
    kindById.set(card.id, card.kind);
    counts[card.kind].total += 1;
    if (card.nextReviewDate <= nowIso) {
      counts[card.kind].due += 1;
      dueCount += 1;
    }
  }
  let reviewedTodayCount = 0;
  for (const log of logsRes.value) {
    const kind = kindById.get(log.cardId);
    if (kind !== undefined) {
      counts[kind].reviewedToday += 1;
      reviewedTodayCount += 1;
    }
  }
  return ok({
    dueCount,
    reviewedTodayCount,
    totalCards: cardsRes.value.length,
    byKind: counts,
  });
}

export async function generateRevisionCloze(
  db: DbHandle,
  input: GenerateRevisionClozeInput,
  options?: RevisionServiceOptions,
): Promise<Result<PromptOutputMap['generate-revision-cloze']>> {
  return generateClozeForCard(db, input.cardId, input.forceRegenerate === true, options);
}

export async function syncRevisionPrefetch(
  db: DbHandle,
  input: SyncRevisionPrefetchInput,
  options?: RevisionServiceOptions,
): Promise<Result<RevisionPrefetchSnapshot>> {
  return syncPrefetchQueue(
    db,
    input.upcomingCardIds,
    input.activeCardId,
    input.resumePaused === true,
    options,
  );
}
