import { Edit3, Eye, Loader2, Play, RotateCcw, Trash2 } from 'lucide-react';
import { memo, useEffect, useState, type ReactElement } from 'react';
import type { CardEntity, SrsState } from '../../shared/contracts/cards';
import { TaxonomyTagBadge, taxonomyTagKey } from '../components/TaxonomyTagBadge';
import { CARD_KIND_LABELS, SRS_STATE_LABELS, summarizeCardSecondary } from './libraryFilters';
import { useVirtualRows } from './useVirtualRows';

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
    hasMore: boolean;
    loadingMore: boolean;
    onLoadMore: () => void;
  }>;

const TABLE_COLS = ['Expression', 'Details', 'Kind', 'Stage', 'Counters', 'Actions'] as const;
const GRID_ROW_ESTIMATE = 248;
const GRID_ROW_GAP = 20;
const TABLE_ROW_ESTIMATE = 68;

const KIND_BADGE =
  'inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider bg-purple-100 dark:bg-purple-900/40 text-purple-700 dark:text-purple-300 whitespace-nowrap';
const STAGE_BADGE: Readonly<Record<SrsState, string>> = {
  0: 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 monochrome:bg-gray-100 monochrome:text-gray-600 dark:monochrome:bg-gray-800 dark:monochrome:text-gray-300',
  1: 'bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300',
  2: 'bg-purple-50 dark:bg-purple-950/40 text-purple-700 dark:text-purple-300',
  3: 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 monochrome:bg-gray-100 monochrome:text-gray-600 dark:monochrome:bg-gray-800 dark:monochrome:text-gray-300',
};
const STAGE_PILL =
  'inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider whitespace-nowrap shrink-0';
const ACT_BASE =
  'inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-medium transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed';
const ACT_NEUTRAL =
  'text-gray-600 dark:text-gray-300 bg-gray-100/80 dark:bg-gray-800/80 hover:bg-purple-100 dark:hover:bg-purple-900/40 hover:text-purple-700 dark:hover:text-purple-300';
const ACT_RESET =
  'text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/30 hover:bg-amber-100 dark:hover:bg-amber-900/50 monochrome:text-gray-700 monochrome:bg-gray-100 dark:monochrome:text-gray-300 dark:monochrome:bg-gray-800';
const ACT_DANGER =
  'text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/30 hover:bg-red-100 dark:hover:bg-red-900/50';
const CHECKBOX_CLS =
  'w-4 h-4 rounded border-gray-300 dark:border-gray-600 accent-purple-600 cursor-pointer shrink-0';
const ICONS = {
  Preview: <Eye className="w-3.5 h-3.5" aria-hidden="true" />,
  Edit: <Edit3 className="w-3.5 h-3.5" aria-hidden="true" />,
  Drill: <Play className="w-3.5 h-3.5" aria-hidden="true" />,
  'Reset SRS': <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />,
  Delete: <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />,
} as const;

const getGridColumns = (width: number): number => (width >= 1280 ? 3 : width >= 768 ? 2 : 1);

function useGridColumns(): number {
  const [cols, setCols] = useState(() => getGridColumns(window.innerWidth));
  useEffect(() => {
    const onResize = (): void => {
      setCols(getGridColumns(window.innerWidth));
    };
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
    };
  }, []);
  return cols;
}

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
      className={CHECKBOX_CLS}
    />
  );
}

type ActionKey = keyof typeof ICONS;
type ActionRow = readonly [ActionKey, string, boolean, string, () => void];

function CardActions(p: Omit<CardHandlers, 'onToggleSelect'> & Readonly<{ card: CardEntity }>) {
  const { card, busy, onPreview, onEdit, onDrill, onResetCard, onRequestDeleteCard } = p;
  const e = card.expression;
  const run = (fn: (c: CardEntity) => void) => () => {
    fn(card);
  };
  const rows: readonly ActionRow[] = [
    ['Preview', `Preview ${e}`, false, ACT_NEUTRAL, run(onPreview)],
    ['Edit', `Edit ${e}`, busy, ACT_NEUTRAL, run(onEdit)],
    ...(onDrill !== undefined
      ? ([['Drill', `Drill ${e}`, busy, ACT_NEUTRAL, run(onDrill)]] as const)
      : []),
    ['Reset SRS', `Reset SRS for ${e}`, busy, ACT_RESET, run(onResetCard)],
    ['Delete', `Delete ${e}`, busy, ACT_DANGER, run(onRequestDeleteCard)],
  ];
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {rows.map(([text, label, disabled, cls, onClick]) => (
        <button
          key={text}
          type="button"
          className={`${ACT_BASE} ${cls}`}
          aria-label={label}
          disabled={disabled}
          onClick={onClick}
        >
          {ICONS[text]}
          <span>{text}</span>
        </button>
      ))}
    </div>
  );
}

function CardTags({ card }: Readonly<{ card: CardEntity }>): ReactElement | null {
  if (card.kind !== 'glossary' || card.tags.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-1.5">
      {card.tags.map((tag) => (
        <TaxonomyTagBadge key={taxonomyTagKey(tag)} tag={tag} />
      ))}
    </div>
  );
}

function LoadMoreIndicator({
  loadingMore,
}: Readonly<{ loadingMore: boolean }>): ReactElement | null {
  if (!loadingMore) return null;
  return (
    <p
      className="flex items-center justify-center gap-2 py-4 text-xs text-gray-500 dark:text-gray-400 m-0"
      role="status"
    >
      <Loader2
        className="w-3.5 h-3.5 animate-spin text-purple-600 dark:text-purple-400"
        aria-hidden="true"
      />
      Loading more cards...
    </p>
  );
}

const LibraryGridCard = memo(function LibraryGridCard(
  p: CardHandlers & Readonly<{ card: CardEntity; selected: boolean }>,
): ReactElement {
  const { card, selected, onToggleSelect, ...actions } = p;
  const border = selected
    ? 'border-purple-500 ring-1 ring-purple-500/20 shadow-md'
    : 'border-gray-200 dark:border-gray-800 shadow-2xs';
  return (
    <article
      className={`group rounded-2xl bg-white dark:bg-[#1f2028] border ${border} hover:border-purple-300 dark:hover:border-purple-700 hover:shadow-md transition-all p-5 flex flex-col gap-3`}
      data-testid={`library-card-${String(card.id)}`}
    >
      <div className="flex items-center justify-between gap-2">
        <label className="flex items-center gap-2 cursor-pointer min-w-0">
          <CardSelectBox card={card} checked={selected} onToggle={onToggleSelect} />
          <span className={KIND_BADGE}>{CARD_KIND_LABELS[card.kind]}</span>
        </label>
        <span className={`${STAGE_PILL} ${STAGE_BADGE[card.state]}`}>
          {SRS_STATE_LABELS[card.state]}
        </span>
      </div>
      <h2 className="text-base font-bold text-gray-900 dark:text-gray-100 line-clamp-2 break-words leading-snug m-0">
        {card.expression}
      </h2>
      <p className="text-sm text-gray-600 dark:text-gray-400 line-clamp-3 break-words leading-relaxed flex-1 m-0">
        {summarizeCardSecondary(card)}
      </p>
      <CardTags card={card} />
      <div className="pt-3 mt-auto border-t border-gray-100 dark:border-gray-800 flex flex-col gap-2.5">
        <p className="text-xs font-medium text-gray-400 dark:text-gray-500 m-0">
          Enc: {card.encounterCount} · Use: {card.useCount} · Rev: {card.manualReviewCount}
        </p>
        <CardActions card={card} {...actions} />
      </div>
    </article>
  );
});

export function LibraryGridView(p: LibraryViewProps): ReactElement {
  const { cards, selectedIds, hasMore, loadingMore, onLoadMore, ...handlers } = p;
  const cols = useGridColumns();
  const rowCount = Math.ceil(cards.length / cols);
  const v = useVirtualRows({
    rowCount,
    estimateRowHeight: GRID_ROW_ESTIMATE,
    rowGap: GRID_ROW_GAP,
    hasMore,
    loadingMore,
    onLoadMore,
  });
  const rows: ReactElement[] = [];
  for (let r = v.startIndex; r < v.endIndex; r += 1) {
    const slice = cards.slice(r * cols, (r + 1) * cols);
    rows.push(
      <div
        key={slice[0]?.id ?? r}
        ref={(el) => {
          v.measureRow(r, el);
        }}
        className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5"
      >
        {slice.map((card) => (
          <LibraryGridCard
            key={card.id}
            card={card}
            selected={selectedIds.has(card.id)}
            {...handlers}
          />
        ))}
      </div>,
    );
  }
  return (
    <div ref={v.containerRef} data-testid="library-grid">
      <div
        className="flex flex-col gap-5"
        style={{ paddingTop: v.topSpacer, paddingBottom: v.bottomSpacer }}
      >
        {rows}
      </div>
      <LoadMoreIndicator loadingMore={loadingMore} />
    </div>
  );
}

const LibraryTableRow = memo(function LibraryTableRow(
  p: CardHandlers &
    Readonly<{
      card: CardEntity;
      selected: boolean;
      rowIndex: number;
      onMeasure: (index: number, el: HTMLElement | null) => void;
    }>,
): ReactElement {
  const { card, selected, rowIndex, onMeasure, onToggleSelect, ...actions } = p;
  return (
    <tr
      ref={(el) => {
        onMeasure(rowIndex, el);
      }}
      data-testid={`library-row-${String(card.id)}`}
      className={`hover:bg-gray-50 dark:hover:bg-gray-800/30 transition-colors ${selected ? 'bg-purple-50/50 dark:bg-purple-900/15' : ''}`}
    >
      <td className="px-4 py-3 align-top">
        <CardSelectBox card={card} checked={selected} onToggle={onToggleSelect} />
      </td>
      <td className="px-4 py-3 align-top">
        <div className="flex flex-col gap-1.5">
          <strong className="font-semibold text-gray-900 dark:text-gray-100 line-clamp-2 break-words">
            {card.expression}
          </strong>
          <CardTags card={card} />
        </div>
      </td>
      <td className="px-4 py-3 align-top text-gray-600 dark:text-gray-400 max-w-xs">
        <div className="line-clamp-2 break-words">{summarizeCardSecondary(card)}</div>
      </td>
      <td className="px-4 py-3 align-top">
        <span className={KIND_BADGE}>{CARD_KIND_LABELS[card.kind]}</span>
      </td>
      <td className="px-4 py-3 align-top">
        <span className={`${STAGE_PILL} ${STAGE_BADGE[card.state]}`}>
          {SRS_STATE_LABELS[card.state]}
        </span>
      </td>
      <td className="px-4 py-3 align-top text-xs text-gray-500 dark:text-gray-400 font-mono whitespace-nowrap">
        {card.encounterCount}/{card.useCount}/{card.manualReviewCount}
      </td>
      <td className="px-4 py-3 align-top">
        <CardActions card={card} {...actions} />
      </td>
    </tr>
  );
});

export function LibraryTableView(p: LibraryViewProps): ReactElement {
  const { cards, selectedIds, hasMore, loadingMore, onLoadMore, ...handlers } = p;
  const v = useVirtualRows({
    rowCount: cards.length,
    estimateRowHeight: TABLE_ROW_ESTIMATE,
    hasMore,
    loadingMore,
    onLoadMore,
  });
  const visible = cards.slice(v.startIndex, v.endIndex);
  return (
    <div
      ref={v.containerRef}
      className="bg-white dark:bg-[#1f2028] border border-gray-200 dark:border-gray-800 rounded-2xl overflow-hidden shadow-2xs"
    >
      <div className="overflow-x-auto">
        <table
          className="w-full text-left border-collapse min-w-[780px]"
          aria-label="Library cards table"
          data-testid="library-table"
        >
          <thead className="sticky top-0 z-10 bg-gray-50/95 dark:bg-[#1a1b23]/95 border-b border-gray-200 dark:border-gray-800 text-[11px] font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400">
            <tr>
              <th className="px-4 py-3 w-11" aria-label="Select" />
              {TABLE_COLS.map((col) => (
                <th key={col} className="px-4 py-3 font-semibold">
                  {col}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100 dark:divide-gray-800/60 text-sm">
            {v.topSpacer > 0 ? (
              <tr aria-hidden="true">
                <td colSpan={7} style={{ height: v.topSpacer, padding: 0, border: 0 }} />
              </tr>
            ) : null}
            {visible.map((card, idx) => (
              <LibraryTableRow
                key={card.id}
                card={card}
                selected={selectedIds.has(card.id)}
                rowIndex={v.startIndex + idx}
                onMeasure={v.measureRow}
                {...handlers}
              />
            ))}
            {v.bottomSpacer > 0 ? (
              <tr aria-hidden="true">
                <td colSpan={7} style={{ height: v.bottomSpacer, padding: 0, border: 0 }} />
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
      <LoadMoreIndicator loadingMore={loadingMore} />
    </div>
  );
}
