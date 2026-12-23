import { describe, expect, it } from 'vitest';
import {
  CLOZE_PREFETCH_CONCURRENCY,
  CLOZE_PREFETCH_LOOKAHEAD,
  DEFAULT_EASE_FACTOR,
  DEFAULT_INTERVAL_MODIFIER,
  MAX_INTERVAL_MODIFIER,
  MIN_EASE_FACTOR,
  MIN_INTERVAL_MODIFIER,
  REQUEUE_INSERT_OFFSET,
  applyFuzz,
  logicalDayAt3AM,
  requeueCardInQueue,
  resetSrsToNew,
  scheduleAnkiSm2,
  selectPrefetchTargets,
  shuffleQueueIds,
  type ReviewScheduleResult,
  type RngFn,
  type SrsCardState,
} from '../../src/domain/srs';
import type { SrsState } from '../../src/shared/contracts/cards';
import type { ReviewRating } from '../../src/shared/contracts/ipc';

const loc = (y: number, m: number, d: number, h: number, min = 0, sec = 0, ms = 0): Date =>
  new Date(y, m, d, h, min, sec, ms);
const plusMin = (now: Date, m: number): string =>
  new Date(now.getTime() + m * 60_000).toISOString();
const NOW = loc(2026, 5, 15, 10, 0);
const r0: RngFn = () => 0;
const r5: RngFn = () => 0.5;
const r9: RngFn = () => 0.99;

const mk = (ov: Partial<SrsCardState> = {}): SrsCardState => ({
  state: 0,
  repetitions: 0,
  intervalDays: 0,
  easeFactor: DEFAULT_EASE_FACTOR,
  lapses: 0,
  nextReviewDate: '2026-06-15T00:00:00.000Z',
  ...ov,
});

const shape = (r: ReviewScheduleResult) => [
  r.requeueInSession,
  r.nextSrs.state,
  r.nextSrs.intervalDays,
  r.nextSrs.repetitions,
  r.nextSrs.lapses,
  r.nextSrs.nextReviewDate,
];

describe('SRS constants and resetSrsToNew', () => {
  it('exports ADR-0010 constants and resets state back to New', () => {
    expect([
      MIN_EASE_FACTOR,
      DEFAULT_EASE_FACTOR,
      DEFAULT_INTERVAL_MODIFIER,
      MIN_INTERVAL_MODIFIER,
      MAX_INTERVAL_MODIFIER,
      CLOZE_PREFETCH_LOOKAHEAD,
      CLOZE_PREFETCH_CONCURRENCY,
      REQUEUE_INSERT_OFFSET,
    ]).toEqual([1.3, 2.5, 1, 0.5, 3, 5, 1, 4]);
    const iso = '2026-06-15T08:00:00.000Z';
    const reset: SrsCardState = resetSrsToNew(iso);
    const want = { state: 0, repetitions: 0, intervalDays: 0, easeFactor: 2.5, lapses: 0 };
    expect(reset).toStrictEqual({ ...want, nextReviewDate: iso });
  });
});

describe('logicalDayAt3AM', () => {
  it('rolls local hours < 03:00 back one day without mutating now', () => {
    const early = loc(2026, 5, 15, 2, 30);
    const snap = early.getTime();
    const edge = loc(2026, 5, 15, 2, 59, 59, 999);
    const jan1 = loc(2026, 0, 1, 1, 15);
    expect(logicalDayAt3AM(early, 0)).toBe(loc(2026, 5, 14, 3, 0).toISOString());
    expect(logicalDayAt3AM(early, 1)).toBe(loc(2026, 5, 15, 3, 0).toISOString());
    expect(logicalDayAt3AM(early, 5)).toBe(loc(2026, 5, 19, 3, 0).toISOString());
    expect(logicalDayAt3AM(edge, 0)).toBe(loc(2026, 5, 14, 3, 0).toISOString());
    expect(logicalDayAt3AM(jan1, 0)).toBe(loc(2025, 11, 31, 3, 0).toISOString());
    expect(early.getTime()).toBe(snap);
  });

  it('keeps local hours >= 03:00 on the same calendar day in UTC ISO', () => {
    const at3 = loc(2026, 5, 15, 3, 0, 0, 0);
    const late = loc(2026, 5, 15, 23, 45);
    const iso0 = logicalDayAt3AM(at3, 0);
    expect([iso0, iso0.endsWith('Z')]).toEqual([loc(2026, 5, 15, 3, 0).toISOString(), true]);
    expect(logicalDayAt3AM(at3, 1)).toBe(loc(2026, 5, 16, 3, 0).toISOString());
    expect(logicalDayAt3AM(late, 1)).toBe(loc(2026, 5, 16, 3, 0).toISOString());
    expect(logicalDayAt3AM(late, 4)).toBe(loc(2026, 5, 19, 3, 0).toISOString());
  });
});

describe('applyFuzz', () => {
  it('leaves ivl < 2 unchanged, maps ivl === 2 to [2, 3], and covers all fuzz bands', () => {
    for (const rng of [r0, r5, r9]) expect([applyFuzz(0, rng), applyFuzz(1, rng)]).toEqual([0, 1]);
    expect([applyFuzz(2, r0), applyFuzz(2, r9)]).toEqual([2, 3]);
    expect([applyFuzz(2, () => -0.5), applyFuzz(2, () => 1)]).toEqual([2, 3]);
    const bands: readonly (readonly [number, number, number, number])[] = [
      [3, 2, 3, 4],
      [4, 3, 4, 5],
      [6, 4, 6, 8],
      [9, 7, 9, 11],
      [10, 8, 10, 12],
      [20, 17, 20, 23],
      [30, 26, 30, 34],
      [40, 36, 40, 44],
      [100, 95, 100, 105],
    ];
    for (const [ivl, lo, mid, hi] of bands) {
      expect([applyFuzz(ivl, r0), applyFuzz(ivl, r5), applyFuzz(ivl, r9)]).toEqual([lo, mid, hi]);
    }
    const def = applyFuzz(10);
    expect(Number.isInteger(def) && def >= 8 && def <= 12).toBe(true);
  });
});

describe('scheduleAnkiSm2 in New (0), Learning (1), and Relearning (3)', () => {
  it('handles all 4 ratings in states 0 and 1 without mutating input', () => {
    const states: readonly SrsState[] = [0, 1];
    for (const st of states) {
      const cur = mk({ state: st, repetitions: st, easeFactor: 2.5 });
      const snap = { ...cur };
      const f = scheduleAnkiSm2(cur, 'forgot', NOW, r5);
      const h = scheduleAnkiSm2(cur, 'hard', NOW, r5);
      const g = scheduleAnkiSm2(cur, 'good', NOW, r5);
      const eLo = scheduleAnkiSm2(cur, 'easy', NOW, r0);
      const eHi = scheduleAnkiSm2(cur, 'easy', NOW, r9);
      expect(shape(f)).toEqual([true, 1, 0, 0, 0, plusMin(NOW, 1)]);
      expect(shape(h)).toEqual([true, 1, 0, st, 0, plusMin(NOW, 5)]);
      expect(shape(g)).toEqual([false, 2, 1, st + 1, 0, logicalDayAt3AM(NOW, 1)]);
      expect(shape(eLo)).toEqual([false, 2, 3, st + 1, 0, logicalDayAt3AM(NOW, 3)]);
      expect(shape(eHi)).toEqual([false, 2, 5, st + 1, 0, logicalDayAt3AM(NOW, 5)]);
      expect(f.nextSrs.easeFactor).toBeCloseTo(2.5, 10);
      expect(h.nextSrs.easeFactor).toBeCloseTo(2.5, 10);
      expect(g.nextSrs.easeFactor).toBeCloseTo(2.5, 10);
      expect(eLo.nextSrs.easeFactor).toBeCloseTo(2.65, 10);
      expect(cur).toStrictEqual(snap);
    }
  });

  it('keeps state 3 on forgot/hard without adding lapses and graduates on good/easy', () => {
    const cur = mk({ state: 3, repetitions: 1, intervalDays: 0, easeFactor: 2.1, lapses: 2 });
    const f = scheduleAnkiSm2(cur, 'forgot', NOW, r5);
    const h = scheduleAnkiSm2(cur, 'hard', NOW, r5);
    const g = scheduleAnkiSm2(cur, 'good', NOW, r5);
    const e = scheduleAnkiSm2(cur, 'easy', NOW, r5);
    expect(shape(f)).toEqual([true, 3, 0, 0, 2, plusMin(NOW, 1)]);
    expect(shape(h)).toEqual([true, 3, 0, 1, 2, plusMin(NOW, 5)]);
    expect(shape(g)).toEqual([false, 2, 1, 2, 2, logicalDayAt3AM(NOW, 1)]);
    expect(shape(e)).toEqual([false, 2, 4, 2, 2, logicalDayAt3AM(NOW, 4)]);
    expect(f.nextSrs.easeFactor).toBeCloseTo(2.1, 10);
    expect(e.nextSrs.easeFactor).toBeCloseTo(2.25, 10);
  });
});

describe('scheduleAnkiSm2 in Review (2)', () => {
  it('computes forgot, hard, good, and easy transitions with Anki fuzz', () => {
    const cur = mk({ state: 2, repetitions: 3, intervalDays: 10, easeFactor: 2.5, lapses: 1 });
    const f = scheduleAnkiSm2(cur, 'forgot', NOW, r5);
    const h = scheduleAnkiSm2(cur, 'hard', NOW, r5);
    const g = scheduleAnkiSm2(cur, 'good', NOW, r5);
    // Standard Anki SM-2 multiplies current interval by current ease * 1.3 before ease += 0.15.
    const e = scheduleAnkiSm2(cur, 'easy', NOW, r5);
    expect(shape(f)).toEqual([true, 3, 0, 0, 2, plusMin(NOW, 10)]);
    expect(shape(h)).toEqual([false, 2, 12, 4, 1, logicalDayAt3AM(NOW, 12)]);
    expect(shape(g)).toEqual([false, 2, 25, 4, 1, logicalDayAt3AM(NOW, 25)]);
    expect(shape(e)).toEqual([false, 2, 33, 4, 1, logicalDayAt3AM(NOW, 33)]);
    expect(f.nextSrs.easeFactor).toBeCloseTo(2.3, 10);
    expect(h.nextSrs.easeFactor).toBeCloseTo(2.35, 10);
    expect(g.nextSrs.easeFactor).toBeCloseTo(2.5, 10);
    expect(e.nextSrs.easeFactor).toBeCloseTo(2.65, 10);
    expect(scheduleAnkiSm2(cur, 'hard', NOW, r0).nextSrs.intervalDays).toBe(10);
    expect(scheduleAnkiSm2(cur, 'good', NOW, r9).nextSrs.intervalDays).toBe(29);
    expect(scheduleAnkiSm2(cur, 'easy', NOW, r0).nextSrs.intervalDays).toBe(29);
  });

  it('clamps easeFactor at MIN_EASE_FACTOR and enforces interval >= intervalDays + 1', () => {
    const lowF = mk({ state: 2, repetitions: 2, intervalDays: 1, easeFactor: 1.4 });
    const lowH = mk({ state: 2, repetitions: 2, intervalDays: 1, easeFactor: 1.35 });
    const floor = mk({ state: 2, repetitions: 2, intervalDays: 1, easeFactor: 1.3 });
    const pairs: readonly (readonly [SrsCardState, ReviewRating])[] = [
      [lowF, 'forgot'],
      [lowH, 'hard'],
      [floor, 'forgot'],
      [floor, 'hard'],
    ];
    for (const [st, rating] of pairs) {
      expect(scheduleAnkiSm2(st, rating, NOW, r5).nextSrs.easeFactor).toBeCloseTo(1.3, 10);
    }
    expect(scheduleAnkiSm2(lowH, 'hard', NOW, r0).nextSrs.intervalDays).toBe(2);
    expect(scheduleAnkiSm2(floor, 'good', NOW, r0).nextSrs.intervalDays).toBe(2);
    expect(scheduleAnkiSm2(floor, 'easy', NOW, r0).nextSrs.intervalDays).toBe(2);
  });

  it('scales Review intervals with intervalModifier while keeping graduating intervals unchanged', () => {
    const rev = mk({ state: 2, repetitions: 3, intervalDays: 10, easeFactor: 2.5, lapses: 1 });
    expect(scheduleAnkiSm2(rev, 'hard', NOW, r5, 1.5).nextSrs.intervalDays).toBe(18);
    expect(scheduleAnkiSm2(rev, 'good', NOW, r5, 1.5).nextSrs.intervalDays).toBe(38);
    expect(scheduleAnkiSm2(rev, 'easy', NOW, r5, 1.5).nextSrs.intervalDays).toBe(49);
    expect(scheduleAnkiSm2(rev, 'forgot', NOW, r5, 2).nextSrs.intervalDays).toBe(0);
    // Modifier < 1 can shorten intervals below intervalDays + 1, floored at 1 day.
    expect(scheduleAnkiSm2(rev, 'hard', NOW, r5, 0.5).nextSrs.intervalDays).toBe(6);
    expect(scheduleAnkiSm2(rev, 'good', NOW, r5, 0.5).nextSrs.intervalDays).toBe(13);
    const tiny = mk({ state: 2, repetitions: 2, intervalDays: 1, easeFactor: 1.3 });
    expect(scheduleAnkiSm2(tiny, 'hard', NOW, r5, 0.5).nextSrs.intervalDays).toBe(1);
    // Learning/Relearning graduating intervals stay standard Anki (1d / 4d).
    const learning = mk({ state: 0, repetitions: 0, intervalDays: 0, easeFactor: 2.5 });
    expect(scheduleAnkiSm2(learning, 'good', NOW, r5, 2).nextSrs.intervalDays).toBe(1);
    expect(scheduleAnkiSm2(learning, 'easy', NOW, r5, 2).nextSrs.intervalDays).toBe(4);
  });
});

describe('session queue and prefetch helpers', () => {
  it('requeues with deduplication, default/custom offset, end clamping, and immutability', () => {
    const src = [10, 20, 30, 40, 50, 60];
    expect(requeueCardInQueue(src, 99)).toEqual([10, 20, 30, 40, 99, 50, 60]);
    expect(requeueCardInQueue([10, 99, 20, 30, 99, 40, 50], 99)).toEqual([10, 20, 30, 40, 99, 50]);
    expect(requeueCardInQueue([10, 20], 99)).toEqual([10, 20, 99]);
    expect(requeueCardInQueue([], 99)).toEqual([99]);
    expect(requeueCardInQueue([10, 20, 30], 99, 1)).toEqual([10, 99, 20, 30]);
    expect(requeueCardInQueue([10, 20], 99, 0)).toEqual([99, 10, 20]);
    expect(requeueCardInQueue([10, 20], 99, -3)).toEqual([99, 10, 20]);
    expect(src).toEqual([10, 20, 30, 40, 50, 60]);
  });

  it('shuffles queue IDs deterministically with rng without mutating input', () => {
    const src = [1, 2, 3, 4, 5];
    const a1 = shuffleQueueIds(src, r0);
    const a2 = shuffleQueueIds(src, r0);
    const b = shuffleQueueIds(src, r9);
    expect([a1, a1 !== src, src]).toEqual([a2, true, [1, 2, 3, 4, 5]]);
    expect(a1).not.toEqual(b);
    expect([...a1].sort((x, y) => x - y)).toEqual(src);
    expect([...b].sort((x, y) => x - y)).toEqual(src);
    expect([shuffleQueueIds([], r0), shuffleQueueIds([7], r0)]).toEqual([[], [7]]);
    expect([...shuffleQueueIds(src)].sort((x, y) => x - y)).toEqual(src);
  });

  it('selects priority-0 activeCardId plus up to K eligible deduplicated upcoming targets', () => {
    const allow = new Set([1, 2, 4, 5, 6, 7]);
    const okId = (id: number): boolean => allow.has(id);
    expect(selectPrefetchTargets([2, 3, 4, 4, 5, 6, 7], okId, 1)).toEqual([1, 2, 4, 5, 6, 7]);
    expect(selectPrefetchTargets([1, 2, 3, 4, 5, 6], okId, 1)).toEqual([1, 2, 4, 5, 6]);
    expect(selectPrefetchTargets([2, 3, 4, 5, 6], okId, 99)).toEqual([2, 4, 5, 6]);
    expect(selectPrefetchTargets([2, 2, 3, 4, 5, 6], okId)).toEqual([2, 4, 5, 6]);
    expect(selectPrefetchTargets([2, 4, 5, 6], okId, 1, 2)).toEqual([1, 2, 4]);
    expect(selectPrefetchTargets([2, 4, 5], okId, 1, 0)).toEqual([1]);
    expect(selectPrefetchTargets([2, 4, 5], okId, undefined, 0)).toEqual([]);
  });
});
