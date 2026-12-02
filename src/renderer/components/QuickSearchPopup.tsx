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
      <div className="modal-alert" role="alert">
        [{state.error.code}] {state.error.message}
      </div>
    );
  }
  if (state.loading) return <p role="status">Searching...</p>;
  if (state.cards.length === 0) return <p className="quick-search-empty">No matching cards.</p>;
  return (
    <ul className="quick-search-list col-gap">
      {state.cards.map((card) => (
        <li key={card.id}>
          <button
            type="button"
            className="quick-search-item"
            data-testid={`quick-search-item-${String(card.id)}`}
            onClick={() => {
              onSelectCard(card);
            }}
          >
            <span className="row-between">
              <strong>{card.expression}</strong>
              <span className="tag-badge">{CARD_KIND_LABELS[card.kind]}</span>
            </span>
            <span className="quick-search-meaning">{card.meaning}</span>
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
      className="quick-search-popup col-gap"
      role="region"
      aria-label="Quick search results"
      data-testid="quick-search-popup"
    >
      <PopupBody state={state} onSelectCard={onSelectCard} />
      <button type="button" className="quick-search-all" onClick={onViewAll}>
        View all results for &ldquo;{trimmed}&rdquo;
      </button>
    </div>
  );
}
