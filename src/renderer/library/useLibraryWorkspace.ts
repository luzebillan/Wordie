import { useCallback, useEffect, useMemo, useState } from 'react';
import type { CardEntity } from '../../shared/contracts/cards';
import type { DomainError } from '../../shared/contracts/errors';
import type { PageSlotProps } from '../shell/types';
import { useWorkspaceState } from '../shell/workspaceStore';
import { computeStageCounts, filterLibraryCards, toNonEmptyIds } from './libraryFilters';
import type { LibraryLayout } from './LibraryViews';
import { useLibraryFilterSearch } from './useLibrarySearch';

type DeleteTarget = Readonly<{ ids: readonly [number, ...number[]]; label: string }>;

function useLibraryData(client: PageSlotProps['client'], report: PageSlotProps['onReportResult']) {
  const { library, setLibrary } = useWorkspaceState();
  const [loading, setLoading] = useState(!library.hasLoaded);
  const [loadError, setLoadError] = useState<DomainError | null>(null);
  const fetchAll = useCallback(
    () => Promise.all([client.invoke('get-cards', {}), client.invoke('get-taxonomy-counts')]),
    [client],
  );
  const apply = useCallback(
    ([cRes, tRes]: Awaited<ReturnType<typeof fetchAll>>): void => {
      report(cRes);
      report(tRes);
      if (cRes.ok) setLoadError(null);
      else setLoadError(cRes.error);
      setLibrary((prev) => ({
        ...prev,
        ...(cRes.ok ? { cards: cRes.value, hasLoaded: true } : {}),
        ...(tRes.ok ? { taxonomyCounts: tRes.value } : {}),
      }));
      setLoading(false);
    },
    [report, setLibrary],
  );
  const reload = useCallback(async () => {
    apply(await fetchAll());
  }, [apply, fetchAll]);

  useEffect(() => {
    let cancelled = false;
    void fetchAll().then((res) => {
      if (!cancelled) apply(res);
    });
    return () => {
      cancelled = true;
    };
  }, [apply, fetchAll]);
  return {
    cards: library.cards,
    taxonomyCounts: library.taxonomyCounts,
    loading,
    loadError,
    reload,
  };
}

function useSelection(visibleCards: readonly CardEntity[]) {
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<number>>(() => new Set());
  const allVisibleSelected =
    visibleCards.length > 0 && visibleCards.every((c) => selectedIds.has(c.id));
  const toggleSelect = (id: number): void => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };
  const toggleSelectAll = (): void => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const c of visibleCards) {
        if (allVisibleSelected) next.delete(c.id);
        else next.add(c.id);
      }
      return next;
    });
  };
  const removeIds = (ids: readonly number[]): void => {
    setSelectedIds((prev) => new Set([...prev].filter((id) => !ids.includes(id))));
  };
  const clearSelection = (): void => {
    setSelectedIds(new Set());
  };
  return {
    selectedIds,
    allVisibleSelected,
    toggleSelect,
    toggleSelectAll,
    removeIds,
    clearSelection,
  };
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

  const finishMutation = async (message: string): Promise<void> => {
    await reload();
    await onRefreshStats();
    onNotify('info', message);
  };
  const resetIds = async (rawIds: readonly number[], clearBatch: boolean): Promise<void> => {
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
  };
  const confirmDelete = async (): Promise<void> => {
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
  };
  const requestBatchDelete = (): void => {
    const ids = toNonEmptyIds([...selection.selectedIds]);
    if (ids !== null) setDeleteTarget({ ids, label: `${String(ids.length)} selected cards` });
  };
  return { deleteTarget, setDeleteTarget, actionBusy, resetIds, confirmDelete, requestBatchDelete };
}

export function useLibraryWorkspace(props: PageSlotProps) {
  const { library, setLibrary } = useWorkspaceState();
  const data = useLibraryData(props.client, props.onReportResult);
  const [reloadTick, setReloadTick] = useState(0);
  const [previewCard, setPreviewCard] = useState<CardEntity | null>(null);
  const [editingCard, setEditingCard] = useState<CardEntity | null>(null);
  const setLayout = useCallback(
    (layout: LibraryLayout) => {
      setLibrary((prev) => ({ ...prev, layout }));
    },
    [setLibrary],
  );
  const { client, onReportResult, onRefreshStats, onNotify, submittedSearch } = props;
  const fs = useLibraryFilterSearch(client, onReportResult, submittedSearch, reloadTick);
  const baseCards = fs.searchActive ? fs.search.cards : data.cards;
  const stageCounts = useMemo(
    () => computeStageCounts(baseCards, fs.filter),
    [baseCards, fs.filter],
  );
  const visibleCards = useMemo(
    () => filterLibraryCards(baseCards, fs.filter),
    [baseCards, fs.filter],
  );
  const selection = useSelection(visibleCards);
  const reloadAll = useCallback(async () => {
    await data.reload();
    setReloadTick((n) => n + 1);
  }, [data.reload]);
  const mutations = useLibraryMutations(props, reloadAll, selection, (ids) => {
    setPreviewCard((prev) => (prev !== null && ids.includes(prev.id) ? null : prev));
    setEditingCard((prev) => (prev !== null && ids.includes(prev.id) ? null : prev));
  });
  const completeEdit = useCallback(
    async (updated: CardEntity): Promise<void> => {
      setEditingCard(null);
      setPreviewCard((prev) => (prev !== null && prev.id === updated.id ? updated : prev));
      await reloadAll();
      await onRefreshStats();
      onNotify('info', `Updated "${updated.expression}".`);
    },
    [reloadAll, onRefreshStats, onNotify],
  );
  return {
    ...data,
    ...selection,
    ...mutations,
    ...fs,
    searchLoading: fs.search.loading,
    searchError: fs.search.error,
    layout: library.layout,
    setLayout,
    stageCounts,
    visibleCards,
    previewCard,
    setPreviewCard,
    editingCard,
    setEditingCard,
    completeEdit,
  };
}
