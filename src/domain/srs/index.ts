import type { SrsState } from '../../shared/contracts/cards';
import type { ReviewRating } from '../../shared/contracts/ipc';

export const MIN_EASE_FACTOR = 1.3;
export const DEFAULT_EASE_FACTOR = 2.5;
export const DEFAULT_INTERVAL_MODIFIER = 1;
export const MIN_INTERVAL_MODIFIER = 0.5;
export const MAX_INTERVAL_MODIFIER = 3;
export const CLOZE_PREFETCH_LOOKAHEAD = 5;
export const CLOZE_PREFETCH_CONCURRENCY = 1;
export const REQUEUE_INSERT_OFFSET = 4;

export type RngFn = () => number;

export type SrsCardState = Readonly<{
  state: SrsState;
  repetitions: number;
  intervalDays: number;
  easeFactor: number;
  lapses: number;
  nextReviewDate: string;
}>;

export type ReviewScheduleResult = Readonly<{
  nextSrs: SrsCardState;
  requeueInSession: boolean;
}>;

const clampRng = (rng: RngFn): number => Math.min(Math.max(rng(), 0), 1 - Number.EPSILON);

const roundEase = (value: number): number => Math.round(value * 100) / 100;

const addMinutesIso = (now: Date, minutes: number): string =>
  new Date(now.getTime() + minutes * 60_000).toISOString();

export function resetSrsToNew(nowIso: string): SrsCardState {
  return {
    state: 0,
    repetitions: 0,
    intervalDays: 0,
    easeFactor: DEFAULT_EASE_FACTOR,
    lapses: 0,
    nextReviewDate: nowIso,
  };
}

export function logicalDayAt3AM(now: Date, intervalDays: number): string {
  const date = new Date(now.getTime());
  const dayShift = date.getHours() < 3 ? intervalDays - 1 : intervalDays;
  date.setDate(date.getDate() + dayShift);
  date.setHours(3, 0, 0, 0);
  return date.toISOString();
}

export function applyFuzz(intervalDays: number, rng: RngFn = Math.random): number {
  if (intervalDays < 2) return intervalDays;
  const r = clampRng(rng);
  if (intervalDays === 2) return 2 + Math.floor(r * 2);
  const delta =
    intervalDays < 7
      ? Math.round(0.25 * intervalDays)
      : intervalDays < 30
        ? Math.max(2, Math.round(0.15 * intervalDays))
        : Math.max(4, Math.round(0.05 * intervalDays));
  const min = Math.max(1, intervalDays - delta);
  const max = intervalDays + delta;
  return min + Math.floor(r * (max - min + 1));
}

function scheduleLearning(
  current: SrsCardState,
  rating: ReviewRating,
  now: Date,
  rng: RngFn,
): ReviewScheduleResult {
  const stayState: SrsState = current.state === 3 ? 3 : 1;
  if (rating === 'forgot') {
    return {
      nextSrs: {
        ...current,
        state: stayState,
        repetitions: 0,
        intervalDays: 0,
        nextReviewDate: addMinutesIso(now, 1),
      },
      requeueInSession: true,
    };
  }
  if (rating === 'hard') {
    return {
      nextSrs: {
        ...current,
        state: stayState,
        intervalDays: 0,
        nextReviewDate: addMinutesIso(now, 5),
      },
      requeueInSession: true,
    };
  }
  const intervalDays = rating === 'good' ? 1 : applyFuzz(4, rng);
  const easeFactor = rating === 'easy' ? roundEase(current.easeFactor + 0.15) : current.easeFactor;
  return {
    nextSrs: {
      ...current,
      state: 2,
      intervalDays,
      easeFactor,
      repetitions: current.repetitions + 1,
      nextReviewDate: logicalDayAt3AM(now, intervalDays),
    },
    requeueInSession: false,
  };
}

function scheduleReview(
  current: SrsCardState,
  rating: ReviewRating,
  now: Date,
  rng: RngFn,
  intervalModifier: number,
): ReviewScheduleResult {
  if (rating === 'forgot') {
    return {
      nextSrs: {
        state: 3,
        repetitions: 0,
        intervalDays: 0,
        easeFactor: Math.max(MIN_EASE_FACTOR, roundEase(current.easeFactor - 0.2)),
        lapses: current.lapses + 1,
        nextReviewDate: addMinutesIso(now, 10),
      },
      requeueInSession: true,
    };
  }
  const multiplier =
    rating === 'hard' ? 1.2 : rating === 'good' ? current.easeFactor : current.easeFactor * 1.3;
  const minInterval = intervalModifier >= 1 ? current.intervalDays + 1 : 1;
  const rawInterval = Math.max(
    minInterval,
    Math.round(current.intervalDays * multiplier * intervalModifier),
  );
  const intervalDays = applyFuzz(rawInterval, rng);
  const easeFactor =
    rating === 'hard'
      ? Math.max(MIN_EASE_FACTOR, roundEase(current.easeFactor - 0.15))
      : rating === 'easy'
        ? roundEase(current.easeFactor + 0.15)
        : current.easeFactor;
  return {
    nextSrs: {
      state: 2,
      repetitions: current.repetitions + 1,
      intervalDays,
      easeFactor,
      lapses: current.lapses,
      nextReviewDate: logicalDayAt3AM(now, intervalDays),
    },
    requeueInSession: false,
  };
}

export function scheduleAnkiSm2(
  current: SrsCardState,
  rating: ReviewRating,
  now: Date,
  rng: RngFn = Math.random,
  intervalModifier = DEFAULT_INTERVAL_MODIFIER,
): ReviewScheduleResult {
  return current.state === 2
    ? scheduleReview(current, rating, now, rng, intervalModifier)
    : scheduleLearning(current, rating, now, rng);
}

export function requeueCardInQueue(
  queueIds: readonly number[],
  cardId: number,
  offset = REQUEUE_INSERT_OFFSET,
): readonly number[] {
  const filtered = queueIds.filter((id) => id !== cardId);
  const index = Math.min(Math.max(0, offset), filtered.length);
  return [...filtered.slice(0, index), cardId, ...filtered.slice(index)];
}

export function shuffleQueueIds(
  queueIds: readonly number[],
  rng: RngFn = Math.random,
): readonly number[] {
  const out = [...queueIds];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(clampRng(rng) * (i + 1));
    const a = out[i];
    const b = out[j];
    if (a !== undefined && b !== undefined) {
      out[i] = b;
      out[j] = a;
    }
  }
  return out;
}

export function selectPrefetchTargets(
  upcomingCardIds: readonly number[],
  isEligible: (cardId: number) => boolean,
  activeCardId?: number,
  lookahead = CLOZE_PREFETCH_LOOKAHEAD,
): readonly number[] {
  const seen = new Set<number>();
  const targets: number[] = [];
  if (activeCardId !== undefined && isEligible(activeCardId)) {
    seen.add(activeCardId);
    targets.push(activeCardId);
  }
  let added = 0;
  for (const id of upcomingCardIds) {
    if (added >= lookahead) break;
    if (seen.has(id) || !isEligible(id)) continue;
    seen.add(id);
    targets.push(id);
    added += 1;
  }
  return targets;
}
