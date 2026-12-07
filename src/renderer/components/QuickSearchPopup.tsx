import { useEffect, useState, type ReactElement } from 'react';
import type { CardEntity } from '../../shared/contracts/cards';
import type { DomainError } from '../../shared/contracts/errors';
import type { Result } from '../../shared/contracts/result';
import type { IpcClient } from '../boundary/ipc-client';
import { CARD_KIND_LABELS } from '../library/libraryFilters';

const QUICK_SEARCH_LIMIT = 15;
const DEBOUNCE_MS = 150;

type QuickSearchPopupProps = Readonly<{
  client: IpcClient;
  query: string;
  onReportResult: <T>(result: Result<T>) => void;
  onSelectCard: (card: CardEntity) => void;
  onViewAll: () => void;
  onClose: () => void;
}>;

type PopupState = Readonly<{
  cards: readonly CardEntity[];
  loading: boolean;
  error: DomainError | null;
}>;

function useDebouncedQuickSearch(
  client: IpcClient,
  trimmed: string,
  onReportResult: <T>(result: Result<T>) => void,
): PopupState {
  const [state, setState] = useState<PopupState>({ cards: [], loading: true, error: null });

  useEffect(() => {
    let cancelled = false;
    setState((prev) => ({ ...prev, loading: true, error: null }));
    const timer = window.setTimeout(() => {
      void client
        .invoke('search-cards', { query: trimmed, limit: QUICK_SEARCH_LIMIT })
        .then((res) => {
          if (cancelled) return;
          onReportResult(res);
          if (res.ok) {
            setState({
              cards: res.value.slice(0, QUICK_SEARCH_LIMIT),
              loading: false,
              error: null,
            });
          } else {
            setState({ cards: [], loading: false, error: res.error });
          }
        });
    }, DEBOUNCE_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [client, trimmed, onReportResult]);

  return state;
}

function PopupBody(
  props: Readonly<{ state: PopupState; onSelectCard: (card: CardEntity) => void }>,
): ReactElement {
  const { state, onSelectCard } = props;
  if (state.error !== null) {
    return (
      <div
        className="m-2 px-3 py-2 rounded-lg bg-red-50 dark:bg-red-900/30 text-red-700 dark:text-red-200 text-xs"
        role="alert"
      >
        [{state.error.code}] {state.error.message}
      </div>
    );
  }
  if (state.loading) {
    return (
      <p className="p-4 text-center text-sm text-gray-500 dark:text-gray-400" role="status">
        Searching...
      </p>
    );
  }
  if (state.cards.length === 0) {
    return (
      <p className="p-4 text-center text-sm text-gray-500 dark:text-gray-400">No matching cards.</p>
    );
  }
  return (
    <ul className="py-1 list-none m-0 p-0">
      {state.cards.map((card) => (
        <li key={card.id} className="border-b border-gray-100 dark:border-gray-800 last:border-0">
          <button
            type="button"
            className="w-full text-left px-4 py-2 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors flex flex-col"
            data-testid={`quick-search-item-${String(card.id)}`}
            onClick={() => {
              onSelectCard(card);
            }}
          >
            <div className="text-sm font-bold text-gray-900 dark:text-gray-100 truncate">
              {card.expression}
            </div>
            <div className="text-xs text-gray-500 dark:text-gray-400 truncate mt-0.5">
              {card.meaning}
            </div>
            <div className="text-[10px] mt-1 self-start inline-block px-1.5 py-0.5 bg-purple-100 dark:bg-purple-900/40 text-purple-600 dark:text-purple-400 rounded uppercase tracking-wider font-medium">
              {CARD_KIND_LABELS[card.kind]}
            </div>
          </button>
        </li>
      ))}
    </ul>
  );
}

export function QuickSearchPopup(props: QuickSearchPopupProps): ReactElement | null {
  const { client, query, onReportResult, onSelectCard, onViewAll, onClose } = props;
  const trimmed = query.trim();
  const state = useDebouncedQuickSearch(client, trimmed, onReportResult);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      // Do not bail on defaultPrevented: useAppShell also handles Escape.
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [onClose]);

  if (trimmed.length === 0) return null;

  return (
    <div
      className="absolute top-full mt-2 left-0 w-full md:w-80 max-h-72 overflow-y-auto bg-white dark:bg-[#1f2028] border border-gray-200 dark:border-gray-700 rounded-xl shadow-[0_4px_20px_0_rgba(0,0,0,0.1)] flex flex-col z-50 animate-in fade-in zoom-in-95 duration-200"
      role="region"
      aria-label="Quick search results"
      data-testid="quick-search-popup"
    >
      <PopupBody state={state} onSelectCard={onSelectCard} />
      <button
        type="button"
        className="w-full text-left px-4 py-2.5 text-xs font-semibold text-purple-600 dark:text-purple-400 hover:bg-purple-50 dark:hover:bg-purple-900/20 border-t border-gray-100 dark:border-gray-800 transition-colors"
        onClick={onViewAll}
      >
        View all results for &ldquo;{trimmed}&rdquo;
      </button>
    </div>
  );
}
