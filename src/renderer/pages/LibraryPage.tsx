import type { ReactElement } from 'react';
import type { CardEntity } from '../../shared/contracts/cards';
import { CardPreviewModal } from '../components/CardPreviewModal';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { AdvancedFilterBar } from '../library/AdvancedFilterBar';
import { CardEditForm } from '../library/CardEditForm';
import { LibraryGridView, LibraryTableView } from '../library/LibraryViews';
import { useLibraryWorkspace } from '../library/useLibraryWorkspace';
import type { PageSlotProps } from '../shell/types';

type Ws = ReturnType<typeof useLibraryWorkspace>;
const LAYOUTS = [
  ['grid', 'Grid'],
  ['table', 'Table'],
] as const;

function LibraryHeader({ ws, total }: Readonly<{ ws: Ws; total: number }>): ReactElement {
  return (
    <header className="library-header row-between">
      <div>
        <h1>Library</h1>
        <p className="library-summary">
          Total cards: {total} · Showing: {ws.visibleCards.length}
        </p>
      </div>
      <div className="row-gap">
        {ws.layout === 'grid' && ws.visibleCards.length > 0 ? (
          <button type="button" onClick={ws.toggleSelectAll}>
            {ws.allVisibleSelected ? 'Deselect Visible' : 'Select Visible'}
          </button>
        ) : null}
        <div className="row-gap" role="group" aria-label="Layout view">
          {LAYOUTS.map(([mode, label]) => (
            <button
              key={mode}
              type="button"
              aria-pressed={ws.layout === mode}
              onClick={() => {
                ws.setLayout(mode);
              }}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
    </header>
  );
}

function BatchToolbar({ ws }: Readonly<{ ws: Ws }>): ReactElement | null {
  if (ws.selectedIds.size === 0) return null;
  return (
    <div className="library-batch row-between" role="toolbar" aria-label="Batch actions">
      <span>{ws.selectedIds.size} selected</span>
      <div className="row-gap">
        <button
          type="button"
          disabled={ws.actionBusy}
          onClick={() => {
            void ws.resetIds([...ws.selectedIds], true);
          }}
        >
          Reset Selected SRS
        </button>
        <button
          type="button"
          className="btn-danger"
          disabled={ws.actionBusy}
          onClick={ws.requestBatchDelete}
        >
          Delete Selected
        </button>
        <button type="button" disabled={ws.actionBusy} onClick={ws.clearSelection}>
          Clear Selection
        </button>
      </div>
    </div>
  );
}

function LibraryContent({
  ws,
  onStartDrill,
}: Readonly<{ ws: Ws; onStartDrill?: ((cardId: number) => void) | undefined }>): ReactElement {
  const activeError = ws.searchActive ? ws.searchError : ws.loadError;
  if (activeError !== null) {
    return (
      <div className="modal-alert" role="alert">
        [{activeError.code}] {activeError.message}
      </div>
    );
  }
  if (ws.searchActive && ws.searchLoading) return <p role="status">Searching cards...</p>;
  if (!ws.searchActive && ws.loading) return <p role="status">Loading library...</p>;
  if (ws.visibleCards.length === 0) {
    return (
      <p data-testid="library-empty">
        {!ws.searchActive && ws.cards.length === 0
          ? 'No cards in your library yet.'
          : 'No cards match the current filters.'}
      </p>
    );
  }
  const viewProps = {
    cards: ws.visibleCards,
    selectedIds: ws.selectedIds,
    allVisibleSelected: ws.allVisibleSelected,
    busy: ws.actionBusy,
    onToggleSelect: ws.toggleSelect,
    onToggleSelectAll: ws.toggleSelectAll,
    onPreview: ws.setPreviewCard,
    onEdit: ws.setEditingCard,
    ...(onStartDrill !== undefined
      ? {
          onDrill: (card: CardEntity) => {
            onStartDrill(card.id);
          },
        }
      : {}),
    onResetCard: (card: CardEntity) => {
      void ws.resetIds([card.id], false);
    },
    onRequestDeleteCard: (card: CardEntity) => {
      ws.setDeleteTarget({ ids: [card.id], label: card.expression });
    },
  };
  return ws.layout === 'grid' ? (
    <LibraryGridView {...viewProps} />
  ) : (
    <LibraryTableView {...viewProps} />
  );
}

export function LibraryPage(props: PageSlotProps): ReactElement {
  const ws = useLibraryWorkspace(props);
  const total = props.stats !== null ? props.stats.totalCards : ws.cards.length;
  const del = ws.deleteTarget;
  return (
    <section className="library-page col-gap" aria-label="Library">
      <LibraryHeader ws={ws} total={total} />
      <AdvancedFilterBar
        filter={ws.filter}
        stageCounts={ws.stageCounts}
        taxonomyCounts={ws.taxonomyCounts}
        onChange={ws.setFilter}
        onSubmitSearch={ws.submitSearch}
      />
      <BatchToolbar ws={ws} />
      <LibraryContent ws={ws} onStartDrill={props.onStartDrill} />
      {ws.previewCard !== null ? (
        <CardPreviewModal
          client={props.client}
          card={ws.previewCard}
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
