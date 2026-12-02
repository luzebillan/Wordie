import type { ReactElement } from 'react';
import type { CardEntity } from '../../shared/contracts/cards';
import { TaxonomyTagBadge, taxonomyTagKey } from '../components/TaxonomyTagBadge';
import { CARD_KIND_LABELS, SRS_STATE_LABELS, summarizeCardSecondary } from './libraryFilters';

export type LibraryLayout = 'grid' | 'table';
type CardHandlers = Readonly<{
  busy: boolean;
  onToggleSelect: (cardId: number) => void;
  onPreview: (card: CardEntity) => void;
  onEdit: (card: CardEntity) => void;
  onDrill?: (card: CardEntity) => void;
  onResetCard: (card: CardEntity) => void;
  onRequestDeleteCard: (card: CardEntity) => void;
}>;
type LibraryViewProps = CardHandlers &
  Readonly<{
    cards: readonly CardEntity[];
    selectedIds: ReadonlySet<number>;
    allVisibleSelected: boolean;
    onToggleSelectAll: () => void;
  }>;

const TABLE_COLS = ['Expression', 'Details', 'Kind', 'Stage', 'Counters', 'Actions'] as const;

function CardSelectBox(
  p: Readonly<{ card: CardEntity; checked: boolean; onToggle: (id: number) => void }>,
): ReactElement {
  return (
    <input
      type="checkbox"
      aria-label={`Select ${p.card.expression}`}
      checked={p.checked}
      onChange={() => {
        p.onToggle(p.card.id);
      }}
    />
  );
}

function CardActions(p: Omit<CardHandlers, 'onToggleSelect'> & Readonly<{ card: CardEntity }>) {
  const { card, busy, onPreview, onEdit, onDrill, onResetCard, onRequestDeleteCard } = p;
  const run = (fn: (c: CardEntity) => void) => () => {
    fn(card);
  };
  const buttons: ReadonlyArray<readonly [string, string, boolean, string, () => void]> = [
    ['Preview', `Preview ${card.expression}`, false, '', run(onPreview)],
    ['Edit', `Edit ${card.expression}`, busy, '', run(onEdit)],
    ...(onDrill !== undefined
      ? ([['Drill', `Drill ${card.expression}`, busy, '', run(onDrill)]] as const)
      : []),
    ['Reset SRS', `Reset SRS for ${card.expression}`, busy, '', run(onResetCard)],
    ['Delete', `Delete ${card.expression}`, busy, 'btn-danger', run(onRequestDeleteCard)],
  ];
  return (
    <div className="library-card-actions row-gap">
      {buttons.map(([text, label, disabled, cls, run]) => (
        <button
          key={text}
          type="button"
          className={cls}
          aria-label={label}
          disabled={disabled}
          onClick={run}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

function CardTags({ card }: Readonly<{ card: CardEntity }>): ReactElement | null {
  if (card.kind !== 'glossary' || card.tags.length === 0) return null;
  return (
    <div className="tag-list">
      {card.tags.map((tag) => (
        <TaxonomyTagBadge key={taxonomyTagKey(tag)} tag={tag} />
      ))}
    </div>
  );
}

export function LibraryGridView(p: LibraryViewProps): ReactElement {
  const { cards, selectedIds, onToggleSelect, ...actions } = p;
  return (
    <div className="library-grid" data-testid="library-grid">
      {cards.map((card) => (
        <article
          key={card.id}
          className="library-card col-gap"
          data-testid={`library-card-${String(card.id)}`}
        >
          <div className="row-between">
            <label className="row-gap">
              <CardSelectBox
                card={card}
                checked={selectedIds.has(card.id)}
                onToggle={onToggleSelect}
              />
              <span className="tag-badge">{CARD_KIND_LABELS[card.kind]}</span>
            </label>
            <span className="tag-badge">{SRS_STATE_LABELS[card.state]}</span>
          </div>
          <h2 className="library-card-title">{card.expression}</h2>
          <p className="library-card-detail">{summarizeCardSecondary(card)}</p>
          <CardTags card={card} />
          <p className="library-card-meta">
            Enc: {card.encounterCount} · Use: {card.useCount} · Rev: {card.manualReviewCount}
          </p>
          <CardActions card={card} {...actions} />
        </article>
      ))}
    </div>
  );
}

function LibraryTableRow(p: CardHandlers & Readonly<{ card: CardEntity; selected: boolean }>) {
  const { card, selected, onToggleSelect, ...actions } = p;
  return (
    <tr data-testid={`library-row-${String(card.id)}`}>
      <td>
        <CardSelectBox card={card} checked={selected} onToggle={onToggleSelect} />
      </td>
      <td>
        <div className="col-gap">
          <strong>{card.expression}</strong>
          <CardTags card={card} />
        </div>
      </td>
      <td>{summarizeCardSecondary(card)}</td>
      <td>{CARD_KIND_LABELS[card.kind]}</td>
      <td>{SRS_STATE_LABELS[card.state]}</td>
      <td>
        {card.encounterCount}/{card.useCount}/{card.manualReviewCount}
      </td>
      <td>
        <CardActions card={card} {...actions} />
      </td>
    </tr>
  );
}

export function LibraryTableView(p: LibraryViewProps): ReactElement {
  const { cards, selectedIds, allVisibleSelected, onToggleSelectAll, ...handlers } = p;
  return (
    <div className="library-table-wrap">
      <table className="library-table" aria-label="Library cards table" data-testid="library-table">
        <thead>
          <tr>
            <th>
              <input
                type="checkbox"
                aria-label="Select all visible cards"
                checked={allVisibleSelected}
                onChange={onToggleSelectAll}
              />
            </th>
            {TABLE_COLS.map((col) => (
              <th key={col}>{col}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {cards.map((card) => (
            <LibraryTableRow
              key={card.id}
              card={card}
              selected={selectedIds.has(card.id)}
              {...handlers}
            />
          ))}
        </tbody>
      </table>
    </div>
  );
}
