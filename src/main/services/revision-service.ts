import { logicalDayAt3AM, scheduleAnkiSm2, type RngFn } from '../../domain/srs';
import type { CardEntity, CardKind } from '../../shared/contracts/cards';
import type {
  ReviewRating,
  RevisionCloze,
  RevisionClozeEvent,
  RevisionPrefetchSnapshot,
} from '../../shared/contracts/ipc';

import { err, ok, type Result } from '../../shared/contracts/result';
import type { DbHandle } from '../boundary/db/connection';
import { getCardById, listCards } from '../boundary/db/repos/cards-repo';
import {
  readDailyStats,
  recordReview,
  undoReview as undoReviewRepo,
} from '../boundary/db/repos/review-logs-repo';
import {
  flushRevisionPrefetch,
  generateClozeForCard,
  invalidateCloze,
  resetPrefetchState,
  syncPrefetchQueue,
} from './revision-prefetch';
import { loadAppSettings } from './settings-service';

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
  retentionRate: number | null;
  nextDueAt: string | null;
  totalCards: number;
  byKind: Record<CardKind, DashboardKindStats>;
}>;
export type GenerateRevisionClozeInput = Readonly<{ cardId: number; forceRegenerate?: boolean }>;
export type SyncRevisionPrefetchInput = Readonly<{
  upcomingCardIds: readonly number[];
  activeCardId?: number;
  resumePaused?: boolean;
  retryFailed?: boolean;
}>;
export type RevisionServiceOptions = Readonly<{
  now?: Date;
  rng?: RngFn;
  clozeTimeoutMs?: number;
  promptsDir?: string;
  onEvent?: (event: RevisionClozeEvent) => void;
}>;

const isPositiveInt = (value: number): boolean => Number.isInteger(value) && value >= 1;

const validationError = (path: string, message: string): Result<never> =>
  err({ code: 'VALIDATION_ERROR', issues: [{ path, message }], message });

export function resetRevisionState(): void {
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
  const now = options?.now ?? new Date();
  const dueBeforeIso = now.toISOString();
  return listCards(db, {
    dueBeforeIso,
    requeuedSinceIso: logicalDayAt3AM(now, 0),
    ...(limit !== undefined ? { limit } : {}),
  });
}

export async function reviewCard(
  db: DbHandle,
  input: ReviewCardInput,
  options?: RevisionServiceOptions,
): Promise<Result<ReviewCardOutput>> {
  const cardRes = await getCardById(db, input.id);
  if (!cardRes.ok) return cardRes;
  const settingsRes = await loadAppSettings(db);
  if (!settingsRes.ok) return settingsRes;
  const card = cardRes.value;
  const now = options?.now ?? new Date();
  const { nextSrs, requeueInSession } = scheduleAnkiSm2(
    card,
    input.rating,
    now,
    options?.rng,
    settingsRes.value.srsIntervalModifier,
  );
  const recRes = await recordReview(db, {
    cardId: card.id,
    rating: input.rating,

    reviewedAt: now.toISOString(),
    nextSrs,
  });
  if (!recRes.ok) return recRes;
  if (card.kind === 'useful_expression') {
    invalidateCloze(card.id);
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
  return undoReviewRepo(db, input.reviewLogId, nowIso);
}

export async function getDashboardStats(
  db: DbHandle,
  options?: RevisionServiceOptions,
): Promise<Result<DashboardStats>> {
  const now = options?.now ?? new Date();
  const nowIso = now.toISOString();
  const sinceIso = logicalDayAt3AM(now, 0);
  const rows = await readDailyStats(db, sinceIso, nowIso);
  if (!rows.ok) return rows;
  const counts: Record<CardKind, { total: number; due: number; reviewedToday: number }> = {
    useful_expression: { total: 0, due: 0, reviewedToday: 0 },
    daily_word: { total: 0, due: 0, reviewedToday: 0 },
    glossary: { total: 0, due: 0, reviewedToday: 0 },
    ready_version: { total: 0, due: 0, reviewedToday: 0 },
  };
  let dueCount = 0,
    reviewedTodayCount = 0,
    totalCards = 0,
    attempted = 0,
    correct = 0,
    nextDueAt: string | null = null;
  for (const row of rows.value) {
    const { total, due, reviewedToday } = row;
    counts[row.kind] = { total, due, reviewedToday };
    dueCount += due;
    reviewedTodayCount += reviewedToday;
    totalCards += total;
    attempted += row.attempted;
    correct += row.correct;
    if (row.nextDueAt !== null && (nextDueAt === null || row.nextDueAt < nextDueAt))
      nextDueAt = row.nextDueAt;
  }
  return ok({
    dueCount,
    reviewedTodayCount,
    totalCards,
    byKind: counts,
    retentionRate: attempted === 0 ? null : correct / attempted,
    nextDueAt,
  });
}

export async function generateRevisionCloze(
  db: DbHandle,
  input: GenerateRevisionClozeInput,
  options?: RevisionServiceOptions,
): Promise<Result<RevisionCloze>> {
  return generateClozeForCard(db, input.cardId, input.forceRegenerate === true, options);
}

export async function syncRevisionPrefetch(
  db: DbHandle,
  input: SyncRevisionPrefetchInput,
  options?: RevisionServiceOptions,
): Promise<Result<RevisionPrefetchSnapshot>> {
  return syncPrefetchQueue(db, input, options);
}
