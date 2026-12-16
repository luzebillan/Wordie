import { useCallback, useEffect, useRef, useState } from 'react';

export type UseVirtualRowsOptions = Readonly<{
  rowCount: number;
  estimateRowHeight: number;
  rowGap?: number;
  overscan?: number;
  hasMore: boolean;
  loadingMore: boolean;
  onLoadMore: () => void;
}>;

export type VirtualWindow = Readonly<{
  startIndex: number;
  endIndex: number;
  topSpacer: number;
  bottomSpacer: number;
}>;

type ViewportMetrics = Readonly<{
  scrollTop: number;
  viewportHeight: number;
  listOffset: number;
}>;

const DEFAULT_OVERSCAN = 4;
const LOAD_MORE_THRESHOLD = 6;
const EMPTY_METRICS: ViewportMetrics = { scrollTop: 0, viewportHeight: 0, listOffset: 0 };

function findScrollParent(node: HTMLElement | null): HTMLElement | null {
  let cur = node?.parentElement ?? null;
  while (cur !== null) {
    const oy = window.getComputedStyle(cur).overflowY;
    if (oy === 'auto' || oy === 'scroll') return cur;
    cur = cur.parentElement;
  }
  return null;
}

function readMetrics(listEl: HTMLElement | null, scrollEl: HTMLElement | null): ViewportMetrics {
  if (listEl === null || scrollEl === null) return EMPTY_METRICS;
  const viewportHeight = scrollEl.clientHeight;
  if (viewportHeight <= 0) return EMPTY_METRICS;
  const listRect = listEl.getBoundingClientRect();
  const scrollRect = scrollEl.getBoundingClientRect();
  const listOffset = listRect.top - scrollRect.top + scrollEl.scrollTop;
  return { scrollTop: scrollEl.scrollTop, viewportHeight, listOffset };
}

export function computeVirtualWindow(
  rowCount: number,
  heights: ReadonlyMap<number, number>,
  estimate: number,
  overscan: number,
  metrics: ViewportMetrics,
): VirtualWindow {
  if (rowCount <= 0) return { startIndex: 0, endIndex: 0, topSpacer: 0, bottomSpacer: 0 };
  if (metrics.viewportHeight <= 0) {
    return { startIndex: 0, endIndex: rowCount, topSpacer: 0, bottomSpacer: 0 };
  }
  const relTop = Math.max(0, metrics.scrollTop - metrics.listOffset);
  const relBottom = Math.max(0, metrics.scrollTop + metrics.viewportHeight - metrics.listOffset);
  let y = 0;
  let rawStart = rowCount;
  let rawEnd = 0;
  for (let i = 0; i < rowCount; i += 1) {
    const h = heights.get(i) ?? estimate;
    if (rawStart === rowCount && y + h >= relTop) rawStart = i;
    if (y <= relBottom) rawEnd = i + 1;
    y += h;
  }
  const startIndex = Math.max(0, Math.min(rawStart, rowCount) - overscan);
  const endIndex = Math.min(rowCount, Math.max(rawEnd, startIndex) + overscan);
  let topSpacer = 0;
  for (let i = 0; i < startIndex; i += 1) topSpacer += heights.get(i) ?? estimate;
  let renderedHeight = 0;
  for (let i = startIndex; i < endIndex; i += 1) renderedHeight += heights.get(i) ?? estimate;
  const bottomSpacer = Math.max(0, y - topSpacer - renderedHeight);
  return { startIndex, endIndex, topSpacer, bottomSpacer };
}

function useScrollMetrics(
  containerRef: { current: HTMLDivElement | null },
  rowCount: number,
): ViewportMetrics {
  const [metrics, setMetrics] = useState<ViewportMetrics>(EMPTY_METRICS);
  useEffect(() => {
    const listEl = containerRef.current;
    const scrollEl = findScrollParent(listEl);
    const sync = (): void => {
      const next = readMetrics(listEl, scrollEl);
      setMetrics((prev) =>
        Math.abs(prev.scrollTop - next.scrollTop) < 1 &&
        Math.abs(prev.viewportHeight - next.viewportHeight) < 1 &&
        Math.abs(prev.listOffset - next.listOffset) < 1
          ? prev
          : next,
      );
    };
    sync();
    if (scrollEl === null) return undefined;
    scrollEl.addEventListener('scroll', sync, { passive: true });
    window.addEventListener('resize', sync);
    const ro = new ResizeObserver(sync);
    ro.observe(scrollEl);
    return () => {
      scrollEl.removeEventListener('scroll', sync);
      window.removeEventListener('resize', sync);
      ro.disconnect();
    };
  }, [containerRef, rowCount]);
  return metrics;
}

export function useVirtualRows(opts: UseVirtualRowsOptions) {
  const {
    rowCount,
    estimateRowHeight,
    rowGap = 0,
    overscan = DEFAULT_OVERSCAN,
    hasMore,
    loadingMore,
    onLoadMore,
  } = opts;
  const containerRef = useRef<HTMLDivElement | null>(null);
  const heightsRef = useRef<Map<number, number>>(new Map());
  const rafRef = useRef<number | null>(null);
  const [, setMeasureTick] = useState(0);
  const metrics = useScrollMetrics(containerRef, rowCount);

  useEffect(
    () => () => {
      if (rafRef.current !== null) window.cancelAnimationFrame(rafRef.current);
    },
    [],
  );

  const measureRow = useCallback(
    (index: number, el: HTMLElement | null): void => {
      if (el === null) return;
      const h = el.getBoundingClientRect().height + rowGap;
      if (h <= 0) return;
      const prev = heightsRef.current.get(index);
      if (prev !== undefined && Math.abs(prev - h) <= 1) return;
      heightsRef.current.set(index, h);
      rafRef.current ??= window.requestAnimationFrame(() => {
        rafRef.current = null;
        setMeasureTick((n) => n + 1);
      });
    },
    [rowGap],
  );

  const win = computeVirtualWindow(
    rowCount,
    heightsRef.current,
    estimateRowHeight + rowGap,
    overscan,
    metrics,
  );

  useEffect(() => {
    if (
      metrics.viewportHeight > 0 &&
      hasMore &&
      !loadingMore &&
      rowCount > 0 &&
      win.endIndex >= rowCount - LOAD_MORE_THRESHOLD
    ) {
      onLoadMore();
    }
  }, [metrics.viewportHeight, hasMore, loadingMore, rowCount, win.endIndex, onLoadMore]);

  return { containerRef, measureRow, ...win };
}
