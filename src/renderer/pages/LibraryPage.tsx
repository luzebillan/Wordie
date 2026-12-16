import { Library as LibraryIcon, Loader2 } from 'lucide-react';
import { useCallback, type ReactElement } from 'react';
import type { CardEntity } from '../../shared/contracts/cards';
import { CardPreviewModal } from '../components/CardPreviewModal';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { AdvancedFilterBar } from '../library/AdvancedFilterBar';
import { CardEditForm } from '../library/CardEditForm';
import { BatchToolbar, LibraryHeader } from '../library/LibraryChrome';
import { hasActiveFilters } from '../library/libraryFilters';
import { LibraryGridView, LibraryTableView } from '../library/LibraryViews';
import { useLibraryWorkspace } from '../library/useLibraryWorkspace';
import { FORM_ALERT_CLS } from '../new-cards/formHelpers';
import type { PageSlotProps } from '../shell/types';

type Ws = ReturnType<typeof useLibraryWorkspace>;

function LibraryStatus({ ws, total }: Readonly<{ ws: Ws; total: number }>): ReactElement | null {
  if (ws.loadError !== null) {
    return (
      <div className={FORM_ALERT_CLS} role="alert">
        [{ws.loadError.code}] {ws.loadError.message}
      </div>
    );
  }
  if (ws.loading) {
    return (
      <p
        className="flex items-center justify-center gap-2 py-16 text-sm text-gray-500 dark:text-gray-400 m-0"
        role="status"
      >
        <Loader2
          className="w-4 h-4 animate-spin text-purple-600 dark:text-purple-400"
          aria-hidden="true"
        />
        Loading library...
      </p>
    );
  }
  if (ws.cards.length > 0) return null;
  const emptyLibrary = total === 0 && !hasActiveFilters(ws.filter);
  return (
    <div className="flex flex-col items-center justify-center h-60 bg-gray-50/50 dark:bg-[#1f2028]/50 rounded-3xl border border-dashed border-gray-200 dark:border-gray-800 px-6 text-center">
      <LibraryIcon className="w-11 h-11 text-gray-300 dark:text-gray-600 mb-3" aria-hidden="true" />
      <p
        className="text-sm font-medium text-gray-500 dark:text-gray-400 m-0"
        data-testid="library-empty"
      >
        {emptyLibrary ? 'No cards in your library yet.' : 'No cards match the current filters.'}
      </p>
    </div>
  );
}

function LibraryContent({
  ws,
  total,
  onStartDrill,
}: Readonly<{
  ws: Ws;
  total: number;
  onStartDrill?: ((cardId: number) => void) | undefined;
}>): ReactElement {
  const handleDrill = useCallback(
    (card: CardEntity) => {
      onStartDrill?.(card.id);
    },
    [onStartDrill],
  );
  const handleResetCard = useCallback(
    (card: CardEntity) => {
      void ws.resetIds([card.id], false);
    },
    [ws.resetIds],
  );
  const handleRequestDeleteCard = useCallback(
    (card: CardEntity) => {
      ws.setDeleteTarget({ ids: [card.id], label: card.expression });
    },
    [ws.setDeleteTarget],
  );
  const status = LibraryStatus({ ws, total });
  if (status !== null) return status;
  const viewProps = {
    cards: ws.cards,
    selectedIds: ws.selectedIds,
    hasMore: ws.hasMore,
    loadingMore: ws.loadingMore,
    onLoadMore: ws.loadMore,
    busy: ws.actionBusy,
    onToggleSelect: ws.toggleSelect,
    onPreview: ws.setPreviewCard,
    onEdit: ws.setEditingCard,
    ...(onStartDrill !== undefined ? { onDrill: handleDrill } : {}),
    onResetCard: handleResetCard,
    onRequestDeleteCard: handleRequestDeleteCard,
  };
  return ws.layout === 'grid' ? (
    <LibraryGridView {...viewProps} />
  ) : (
    <LibraryTableView {...viewProps} />
  );
}

export function LibraryPage(props: PageSlotProps): ReactElement {
  const ws = useLibraryWorkspace(props);
  const total = props.stats !== null ? props.stats.totalCards : ws.totalFiltered;
  const del = ws.deleteTarget;
  return (
    <section
      className="flex flex-col flex-1 min-h-0 gap-5 animate-in fade-in duration-300"
      aria-label="Library"
    >
      <LibraryHeader ws={ws} total={total} />
      <AdvancedFilterBar
        filter={ws.filter}
        stageCounts={ws.stageCounts}
        taxonomyCounts={ws.taxonomyCounts}
        onChange={ws.setFilter}
        onSubmitSearch={ws.submitSearch}
      />
      <BatchToolbar ws={ws} />
      <LibraryContent ws={ws} total={total} onStartDrill={props.onStartDrill} />
      {ws.previewCard !== null ? (
        <CardPreviewModal
          client={props.client}
          card={ws.previewCard}
          onCounterSaved={ws.updatePreviewCounters}
          onClose={() => {
            ws.setPreviewCard(null);
          }}
          onReportResult={props.onReportResult}
        />
      ) : null}
      {ws.editingCard !== null ? (
        <CardEditForm
          card={ws.editingCard}
          client={props.client}
          settings={props.settings}
          onReportResult={props.onReportResult}
          onSaved={ws.completeEdit}
          onClose={() => {
            ws.setEditingCard(null);
          }}
        />
      ) : null}
      {del !== null ? (
        <ConfirmDialog
          title={del.ids.length === 1 ? 'Delete card?' : `Delete ${String(del.ids.length)} cards?`}
          description={`Permanently delete ${del.label}? This cannot be undone.`}
          confirmLabel="Delete"
          busy={ws.actionBusy}
          onConfirm={() => {
            void ws.confirmDelete();
          }}
          onCancel={() => {
            ws.setDeleteTarget(null);
          }}
        />
      ) : null}
    </section>
  );
}
