import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CardEntity } from '../../shared/contracts/cards';
import type { DomainError } from '../../shared/contracts/errors';
import type { PageSlotProps } from '../shell/types';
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
  const hasInitial = submitted !== undefined && submitted !== null;
  const [filter, setFilterRaw] = useState<LibraryFilterState>(() =>
    hasInitial ? { ...INITIAL_LIBRARY_FILTER, query: submitted.query } : INITIAL_LIBRARY_FILTER,
  );
  const [immediateKey, setImmediateKey] = useState(() => (hasInitial ? 1 : 0));
  const lastSeqRef = useRef<number | null>(submitted?.seq ?? null);

  const submitSearch = useCallback(() => {
    setImmediateKey((n) => n + 1);
  }, []);

  useEffect(() => {
    const seq = submitted?.seq ?? null;
    if (seq === lastSeqRef.current) return;
    lastSeqRef.current = seq;
    if (submitted !== undefined && submitted !== null) {
      setFilterRaw({ ...INITIAL_LIBRARY_FILTER, query: submitted.query });
      setImmediateKey((n) => n + 1);
    } else {
      setFilterRaw(INITIAL_LIBRARY_FILTER);
    }
  }, [submitted]);

  const setFilter = useCallback(
    (next: LibraryFilterState) => {
      if (next.dueOnly !== filter.dueOnly) setImmediateKey((n) => n + 1);
      setFilterRaw(next);
    },
    [filter.dueOnly],
  );

  const effectiveQuery = useMemo(() => buildLibrarySearchQuery(filter), [filter]);
  const search = useLibrarySearchQuery(client, report, effectiveQuery, immediateKey, reloadTick);
  return { filter, setFilter, submitSearch, searchActive: effectiveQuery !== '', search };
}
