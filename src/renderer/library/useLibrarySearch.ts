import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CardEntity } from '../../shared/contracts/cards';
import type { DomainError } from '../../shared/contracts/errors';
import type { PageSlotProps } from '../shell/types';
import { useWorkspaceState } from '../shell/workspaceStore';
import {
  buildLibrarySearchQuery,
  INITIAL_LIBRARY_FILTER,
  type LibraryFilterState,
} from './libraryFilters';

type LibrarySearchState = Readonly<{
  query: string;
  cards: readonly CardEntity[];
  loading: boolean;
  error: DomainError | null;
}>;

const SEARCH_DEBOUNCE_MS = 150;
const IDLE_SEARCH: LibrarySearchState = { query: '', cards: [], loading: false, error: null };

function useLibrarySearchQuery(
  client: PageSlotProps['client'],
  report: PageSlotProps['onReportResult'],
  effectiveQuery: string,
  immediateKey: number,
  reloadTick: number,
): LibrarySearchState {
  const [state, setState] = useState<LibrarySearchState>(IDLE_SEARCH);
  const lastImmediateRef = useRef(0);
  const lastReloadRef = useRef(0);

  useEffect(() => {
    const immediate =
      immediateKey !== lastImmediateRef.current || reloadTick !== lastReloadRef.current;
    lastImmediateRef.current = immediateKey;
    lastReloadRef.current = reloadTick;
    if (effectiveQuery === '') {
      setState(IDLE_SEARCH);
      return;
    }
    let cancelled = false;
    setState((prev) => ({
      query: effectiveQuery,
      cards: prev.query === effectiveQuery ? prev.cards : [],
      loading: true,
      error: null,
    }));
    const run = (): void => {
      void client.invoke('search-cards', { query: effectiveQuery }).then((res) => {
        if (cancelled) return;
        report(res);
        setState(
          res.ok
            ? { query: effectiveQuery, cards: res.value, loading: false, error: null }
            : { query: effectiveQuery, cards: [], loading: false, error: res.error },
        );
      });
    };
    if (immediate) {
      run();
      return () => {
        cancelled = true;
      };
    }
    const timer = window.setTimeout(run, SEARCH_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [client, report, effectiveQuery, immediateKey, reloadTick]);

  if (effectiveQuery === '') return IDLE_SEARCH;
  return state.query === effectiveQuery
    ? state
    : { query: effectiveQuery, cards: [], loading: true, error: null };
}

export function useLibraryFilterSearch(
  client: PageSlotProps['client'],
  report: PageSlotProps['onReportResult'],
  submitted: PageSlotProps['submittedSearch'],
  reloadTick: number,
) {
  const { library, setLibrary } = useWorkspaceState();
  const { filter, lastSubmittedSeq } = library;
  const hasNewSubmitted =
    submitted !== undefined && submitted !== null && submitted.seq !== lastSubmittedSeq;
  const [immediateKey, setImmediateKey] = useState(() =>
    hasNewSubmitted || buildLibrarySearchQuery(filter) !== '' ? 1 : 0,
  );

  const submitSearch = useCallback(() => {
    setImmediateKey((n) => n + 1);
  }, []);

  useEffect(() => {
    const seq = submitted?.seq ?? null;
    if (seq === lastSubmittedSeq) return;
    if (submitted !== undefined && submitted !== null) {
      setLibrary((prev) => ({
        ...prev,
        filter: { ...INITIAL_LIBRARY_FILTER, query: submitted.query },
        lastSubmittedSeq: submitted.seq,
      }));
      setImmediateKey((n) => n + 1);
    } else {
      setLibrary((prev) => ({
        ...prev,
        filter: INITIAL_LIBRARY_FILTER,
        lastSubmittedSeq: null,
      }));
    }
  }, [submitted, lastSubmittedSeq, setLibrary]);

  const setFilter = useCallback(
    (next: LibraryFilterState) => {
      if (next.dueOnly !== filter.dueOnly) setImmediateKey((n) => n + 1);
      setLibrary((prev) => ({ ...prev, filter: next }));
    },
    [filter.dueOnly, setLibrary],
  );

  const effectiveQuery = useMemo(() => buildLibrarySearchQuery(filter), [filter]);
  const search = useLibrarySearchQuery(client, report, effectiveQuery, immediateKey, reloadTick);
  return { filter, setFilter, submitSearch, searchActive: effectiveQuery !== '', search };
}
