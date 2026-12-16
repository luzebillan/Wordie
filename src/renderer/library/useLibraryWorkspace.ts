import { useCallback, useEffect, useRef, useState } from 'react';
import type { CardEntity, LibrarySort } from '../../shared/contracts/cards';
import type { DomainError } from '../../shared/contracts/errors';
import type { PageSlotProps } from '../shell/types';
import { useWorkspaceState } from '../shell/workspaceStore';
import {
  buildLibraryQueryInput,
  INITIAL_LIBRARY_FILTER,
  toNonEmptyIds,
  type LibraryFilterState,
} from './libraryFilters';
import type { LibraryLayout } from './LibraryViews';

type DeleteTarget = Readonly<{ ids: readonly [number, ...number[]]; label: string }>;

const LIBRARY_PAGE_SIZE = 60;
const SEARCH_DEBOUNCE_MS = 150;

function mergeUniqueCards(
  existing: readonly CardEntity[],
  incoming: readonly CardEntity[],
): readonly CardEntity[] {
  if (incoming.length === 0) return existing;
  const seen = new Set(existing.map((c) => c.id));
  const appended = incoming.filter((c) => !seen.has(c.id));
  return appended.length === 0 ? existing : [...existing, ...appended];
}

function useSubmittedSearchSync(submitted: PageSlotProps['submittedSearch']) {
  const { library, setLibrary } = useWorkspaceState();
  const { lastSubmittedSeq } = library;
  const [immediateKey, setImmediateKey] = useState(0);

  useEffect(() => {
    const seq = submitted?.seq ?? null;
    if (seq === lastSubmittedSeq) return;
    if (submitted !== undefined && submitted !== null) {
      setLibrary((prev) => ({
        ...prev,
        filter: { ...INITIAL_LIBRARY_FILTER, query: submitted.query },
        lastSubmittedSeq: submitted.seq,
      }));
    } else {
      setLibrary((prev) => ({
        ...prev,
        filter: INITIAL_LIBRARY_FILTER,
        lastSubmittedSeq: null,
      }));
    }
    setImmediateKey((n) => n + 1);
  }, [submitted, lastSubmittedSeq, setLibrary]);

  const bumpImmediate = useCallback(() => {
    setImmediateKey((n) => n + 1);
  }, []);

  return { immediateKey, bumpImmediate };
}

function useTaxonomyCountsLoader(
  client: PageSlotProps['client'],
  report: PageSlotProps['onReportResult'],
) {
  const { setLibrary } = useWorkspaceState();
  useEffect(() => {
    let cancelled = false;
    void client.invoke('get-taxonomy-counts').then((tRes) => {
      if (cancelled) return;
      report(tRes);
      if (tRes.ok) setLibrary((prev) => ({ ...prev, taxonomyCounts: tRes.value }));
    });
    return () => {
      cancelled = true;
    };
  }, [client, report, setLibrary]);
}

function useDebouncedQueryTrigger(
  filter: LibraryFilterState,
  sort: LibrarySort,
  immediateKey: number,
  runPageQuery: (f: LibraryFilterState, s: LibrarySort, limit: number) => Promise<void>,
) {
  const prevQueryRef = useRef(filter.query);
  const prevImmediateRef = useRef(immediateKey);
  useEffect(() => {
    const queryChanged = filter.query !== prevQueryRef.current;
    const immediateBumped = immediateKey !== prevImmediateRef.current;
    prevQueryRef.current = filter.query;
    prevImmediateRef.current = immediateKey;
    if (!queryChanged || immediateBumped) {
      void runPageQuery(filter, sort, LIBRARY_PAGE_SIZE);
      return undefined;
    }
    const timer = window.setTimeout(() => {
      void runPageQuery(filter, sort, LIBRARY_PAGE_SIZE);
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [filter, sort, immediateKey, runPageQuery]);
}

const applyPageState = (
  prev: ReturnType<typeof useWorkspaceState>['library'],
  page: {
    items: readonly CardEntity[];
    totalFiltered: number;
    hasMore: boolean;
    stageCounts: ReturnType<typeof useWorkspaceState>['library']['stageCounts'];
  },
  append: boolean,
) => ({
  ...prev,
  cards: append ? mergeUniqueCards(prev.cards, page.items) : page.items,
  totalFiltered: page.totalFiltered,
  hasMore: page.hasMore,
  stageCounts: page.stageCounts,
  hasLoaded: true,
});

function useLibraryFeed(
  client: PageSlotProps['client'],
  report: PageSlotProps['onReportResult'],
  immediateKey: number,
) {
  const { library, setLibrary } = useWorkspaceState();
  const { filter, sort } = library;
  const [loading, setLoading] = useState(!library.hasLoaded);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState<DomainError | null>(null);
  const reqSeqRef = useRef(0);
  const loadingMoreRef = useRef(false);
  const loadedCountRef = useRef(library.cards.length);
  loadedCountRef.current = library.cards.length;

  useTaxonomyCountsLoader(client, report);

  const runPageQuery = useCallback(
    async (f: LibraryFilterState, s: LibrarySort, limit: number): Promise<void> => {
      reqSeqRef.current += 1;
      const seq = reqSeqRef.current;
      loadingMoreRef.current = false;
      setLoadingMore(false);
      const res = await client.invoke(
        'query-library-cards',
        buildLibraryQueryInput(f, s, 0, limit),
      );
      if (seq !== reqSeqRef.current) return;
      report(res);
      if (res.ok) {
        setLoadError(null);
        setLibrary((prev) => applyPageState(prev, res.value, false));
      } else {
        setLoadError(res.error);
      }
      setLoading(false);
    },
    [client, report, setLibrary],
  );

  useDebouncedQueryTrigger(filter, sort, immediateKey, runPageQuery);

  const loadMore = useCallback(() => {
    if (loading || loadingMoreRef.current || !library.hasMore) return;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    const seq = reqSeqRef.current;
    const payload = buildLibraryQueryInput(filter, sort, loadedCountRef.current, LIBRARY_PAGE_SIZE);
    void client.invoke('query-library-cards', payload).then((res) => {
      if (seq !== reqSeqRef.current) return;
      loadingMoreRef.current = false;
      setLoadingMore(false);
      report(res);
      if (!res.ok) {
        setLoadError(res.error);
        return;
      }
      setLibrary((prev) => applyPageState(prev, res.value, true));
    });
  }, [client, filter, sort, library.hasMore, loading, report, setLibrary]);

  const reload = useCallback(async (): Promise<void> => {
    const limit = Math.max(LIBRARY_PAGE_SIZE, loadedCountRef.current);
    const [, tRes] = await Promise.all([
      runPageQuery(filter, sort, limit),
      client.invoke('get-taxonomy-counts'),
    ]);
    report(tRes);
    if (tRes.ok) setLibrary((prev) => ({ ...prev, taxonomyCounts: tRes.value }));
  }, [client, filter, sort, report, runPageQuery, setLibrary]);

  return { ...library, loading, loadingMore, loadError, loadMore, reload };
}

function useSelection() {
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<number>>(() => new Set());
  const toggleSelect = useCallback((id: number): void => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);
  const removeIds = useCallback((ids: readonly number[]): void => {
    setSelectedIds((prev) => new Set([...prev].filter((id) => !ids.includes(id))));
  }, []);
  const clearSelection = useCallback((): void => {
    setSelectedIds(new Set());
  }, []);
  return { selectedIds, toggleSelect, removeIds, clearSelection };
}

function useLibraryMutations(
  props: PageSlotProps,
  reload: () => Promise<void>,
  selection: ReturnType<typeof useSelection>,
  onPrunePreview: (ids: readonly number[]) => void,
) {
  const { client, onReportResult, onNotify, onRefreshStats } = props;
  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget | null>(null);
  const [actionBusy, setActionBusy] = useState(false);

  const finishMutation = useCallback(
    async (message: string): Promise<void> => {
      await reload();
      await onRefreshStats();
      onNotify('info', message);
    },
    [reload, onRefreshStats, onNotify],
  );
  const resetIds = useCallback(
    async (rawIds: readonly number[], clearBatch: boolean): Promise<void> => {
      const ids = toNonEmptyIds(rawIds);
      if (ids === null) return;
      setActionBusy(true);
      const res = await client.invoke('reset-cards-progress', { ids });
      onReportResult(res);
      if (res.ok) {
        if (clearBatch) selection.clearSelection();
        await finishMutation(`Reset SRS progress for ${String(res.value.resetCount)} card(s).`);
      }
      setActionBusy(false);
    },
    [client, finishMutation, onReportResult, selection],
  );
  const confirmDelete = useCallback(async (): Promise<void> => {
    if (deleteTarget === null) return;
    const ids = deleteTarget.ids;
    setActionBusy(true);
    const res = await client.invoke('delete-cards', { ids });
    onReportResult(res);
    if (res.ok) {
      selection.removeIds(ids);
      onPrunePreview(ids);
      await finishMutation(`Deleted ${String(res.value.deletedCount)} card(s).`);
    }
    setDeleteTarget(null);
    setActionBusy(false);
  }, [client, deleteTarget, finishMutation, onPrunePreview, onReportResult, selection]);
  const requestBatchDelete = useCallback((): void => {
    const ids = toNonEmptyIds([...selection.selectedIds]);
    if (ids !== null) setDeleteTarget({ ids, label: `${String(ids.length)} selected cards` });
  }, [selection.selectedIds]);
  return { deleteTarget, setDeleteTarget, actionBusy, resetIds, confirmDelete, requestBatchDelete };
}

export function useLibraryWorkspace(props: PageSlotProps) {
  const { library, setLibrary } = useWorkspaceState();
  const { immediateKey, bumpImmediate } = useSubmittedSearchSync(props.submittedSearch);
  const feed = useLibraryFeed(props.client, props.onReportResult, immediateKey);
  const [previewCard, setPreviewCard] = useState<CardEntity | null>(null);
  const [editingCard, setEditingCard] = useState<CardEntity | null>(null);

  const setLayout = useCallback(
    (layout: LibraryLayout) => {
      setLibrary((prev) => ({ ...prev, layout }));
    },
    [setLibrary],
  );
  const setSort = useCallback(
    (sort: LibrarySort) => {
      setLibrary((prev) => ({ ...prev, sort }));
    },
    [setLibrary],
  );
  const setFilter = useCallback(
    (next: LibraryFilterState) => {
      setLibrary((prev) => ({ ...prev, filter: next }));
    },
    [setLibrary],
  );

  const selection = useSelection();
  const pruneModals = useCallback((ids: readonly number[]) => {
    setPreviewCard((prev) => (prev !== null && ids.includes(prev.id) ? null : prev));
    setEditingCard((prev) => (prev !== null && ids.includes(prev.id) ? null : prev));
  }, []);
  const mutations = useLibraryMutations(props, feed.reload, selection, pruneModals);

  const { onRefreshStats, onNotify } = props;
  const completeEdit = useCallback(
    async (updated: CardEntity): Promise<void> => {
      setEditingCard(null);
      setPreviewCard((prev) => (prev !== null && prev.id === updated.id ? updated : prev));
      await feed.reload();
      await onRefreshStats();
      onNotify('info', `Updated "${updated.expression}".`);
    },
    [feed.reload, onRefreshStats, onNotify],
  );

  return {
    ...feed,
    ...selection,
    ...mutations,
    filter: library.filter,
    setFilter,
    submitSearch: bumpImmediate,
    layout: library.layout,
    setLayout,
    sort: library.sort,
    setSort,
    updatePreviewCounters: (updated: CardEntity) => {
      setLibrary((prev) => ({
        ...prev,
        cards: prev.cards.map((card) => (card.id === updated.id ? updated : card)),
      }));
      setPreviewCard((prev) => (prev?.id === updated.id ? updated : prev));
    },
    previewCard,
    setPreviewCard,
    editingCard,
    setEditingCard,
    completeEdit,
  };
}
