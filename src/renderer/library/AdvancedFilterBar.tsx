import { ChevronDown, Clock, RotateCcw, Search, SlidersHorizontal, Sparkles } from 'lucide-react';
import type { ReactElement, SyntheticEvent } from 'react';
import type { CardKind, SrsState, TaxonomyTag } from '../../shared/contracts/cards';
import type { IpcChannelMap } from '../../shared/contracts/ipc';
import { TaxonomyTagBadge, taxonomyTagKey } from '../components/TaxonomyTagBadge';
import {
  CARD_KIND_OPTIONS,
  hasActiveFilters,
  INITIAL_LIBRARY_FILTER,
  SRS_STAGES,
  SRS_STATE_LABELS,
  type LibraryFilterState,
} from './libraryFilters';

type TaxItem = IpcChannelMap['get-taxonomy-counts']['res'][number];
type FilterBarProps = Readonly<{
  filter: LibraryFilterState;
  stageCounts: Readonly<Record<SrsState, number>>;
  taxonomyCounts: readonly TaxItem[];
  onChange: (next: LibraryFilterState) => void;
  onSubmitSearch: () => void;
}>;
const parseKind = (val: string): CardKind | 'all' =>
  CARD_KIND_OPTIONS.find(([kind]) => kind === val)?.[0] ?? 'all';

const STAGE_ACTIVE: Readonly<Record<SrsState | 'all', string>> = {
  all: 'bg-gray-900 text-white dark:bg-white dark:text-gray-900 shadow-xs',
  0: 'bg-emerald-600 text-white shadow-xs monochrome:bg-gray-900 dark:monochrome:bg-gray-100 dark:monochrome:text-gray-900',
  1: 'bg-blue-600 text-white shadow-xs monochrome:bg-gray-900 dark:monochrome:bg-gray-100 dark:monochrome:text-gray-900',
  2: 'bg-purple-600 text-white shadow-xs monochrome:bg-gray-900 dark:monochrome:bg-gray-100 dark:monochrome:text-gray-900',
  3: 'bg-amber-600 text-white shadow-xs monochrome:bg-gray-900 dark:monochrome:bg-gray-100 dark:monochrome:text-gray-900',
};
const STAGE_IDLE: Readonly<Record<SrsState | 'all', string>> = {
  all: 'bg-gray-100 dark:bg-[#16171d] text-gray-600 dark:text-gray-400 hover:bg-gray-200 dark:hover:bg-gray-800',
  0: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 monochrome:bg-gray-100 monochrome:text-gray-600 dark:monochrome:bg-[#16171d] dark:monochrome:text-gray-400',
  1: 'bg-blue-50 text-blue-700 dark:bg-blue-950/40 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/50',
  2: 'bg-purple-50 text-purple-700 dark:bg-purple-950/40 dark:text-purple-300 hover:bg-purple-100 dark:hover:bg-purple-900/50',
  3: 'bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-900/50 monochrome:bg-gray-100 monochrome:text-gray-600 dark:monochrome:bg-[#16171d] dark:monochrome:text-gray-400',
};
const DUE_ACTIVE_CLS =
  'bg-red-500 text-white border-red-500 shadow-xs shadow-red-500/20 monochrome:bg-gray-900 monochrome:border-gray-900 dark:monochrome:bg-gray-100 dark:monochrome:text-gray-900 dark:monochrome:border-gray-100';
const DUE_IDLE_CLS =
  'bg-red-50/80 text-red-700 border-red-200/70 hover:bg-red-100 dark:bg-red-950/40 dark:text-red-300 dark:border-red-900/50 dark:hover:bg-red-900/50 monochrome:bg-gray-50 monochrome:text-gray-700 monochrome:border-gray-200 dark:monochrome:bg-[#16171d] dark:monochrome:text-gray-300 dark:monochrome:border-gray-800';
const SEARCH_INPUT_CLS =
  'w-full pl-10 pr-4 py-2 bg-gray-50 dark:bg-[#16171d] border border-gray-200 dark:border-gray-800 focus:border-purple-500 focus:ring-2 focus:ring-purple-500/20 rounded-xl text-sm text-gray-800 dark:text-gray-200 placeholder:text-gray-400 outline-none transition-all';
const CLEAR_BTN_CLS =
  'inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold text-purple-600 dark:text-purple-400 hover:bg-purple-50 dark:hover:bg-purple-900/20 transition-colors cursor-pointer shrink-0';

function StageFilterGroup(
  p: Readonly<{
    active: SrsState | 'all';
    counts: Readonly<Record<SrsState, number>>;
    onSelect: (next: SrsState | 'all') => void;
  }>,
): ReactElement {
  const total = p.counts[0] + p.counts[1] + p.counts[2] + p.counts[3];
  const entries: ReadonlyArray<readonly [SrsState | 'all', string, number]> = [
    ['all', 'All Stages', total],
    ...SRS_STAGES.map((s) => [s, SRS_STATE_LABELS[s], p.counts[s]] as const),
  ];
  return (
    <div
      className="flex flex-wrap items-center gap-2 text-xs font-semibold select-none"
      role="group"
      aria-label="Filter by SRS stage"
    >
      {entries.map(([stage, label, count]) => {
        const isActive = p.active === stage;
        return (
          <button
            key={String(stage)}
            type="button"
            className={`px-3 py-1.5 rounded-lg transition-all inline-flex items-center gap-1.5 shrink-0 cursor-pointer ${isActive ? STAGE_ACTIVE[stage] : STAGE_IDLE[stage]}`}
            aria-pressed={isActive}
            onClick={() => {
              p.onSelect(stage === 'all' || isActive ? 'all' : stage);
            }}
          >
            {stage === 0 ? <Sparkles className="w-3 h-3" aria-hidden="true" /> : null}
            {label} ({count})
          </button>
        );
      })}
    </div>
  );
}

function TaxonomyFilterGroup(
  p: Readonly<{
    items: readonly TaxItem[];
    activeKey: string | null;
    onToggle: (t: TaxonomyTag) => void;
  }>,
): ReactElement | null {
  if (p.items.length === 0) return null;
  return (
    <div
      className="flex flex-wrap items-center gap-1.5 pt-2.5 border-t border-gray-100 dark:border-gray-800"
      role="group"
      aria-label="Filter by taxonomy"
    >
      {p.items.map((item) => {
        const tag: TaxonomyTag = { domain: item.domain, field: item.field };
        const key = taxonomyTagKey(tag);
        return (
          <TaxonomyTagBadge
            key={key}
            tag={tag}
            count={item.cardCount}
            active={p.activeKey === key}
            onToggle={p.onToggle}
          />
        );
      })}
    </div>
  );
}

function KindFilterSelect(
  p: Readonly<{ value: CardKind | 'all'; onChange: (kind: CardKind | 'all') => void }>,
): ReactElement {
  return (
    <div className="relative shrink-0">
      <SlidersHorizontal
        className="w-3.5 h-3.5 text-gray-400 pointer-events-none absolute left-3 top-1/2 -translate-y-1/2"
        aria-hidden="true"
      />
      <select
        aria-label="Filter by card kind"
        value={p.value}
        onChange={(e) => {
          p.onChange(parseKind(e.target.value));
        }}
        className="appearance-none pl-8 pr-8 py-2 bg-gray-50 dark:bg-[#16171d] border border-gray-200 dark:border-gray-800 rounded-xl text-xs font-medium text-gray-700 dark:text-gray-200 outline-none focus:border-purple-500 focus:ring-2 focus:ring-purple-500/20 transition-all cursor-pointer"
      >
        <option value="all">All kinds</option>
        {CARD_KIND_OPTIONS.map(([kind, label]) => (
          <option key={kind} value={kind}>
            {label}
          </option>
        ))}
      </select>
      <ChevronDown
        className="w-3.5 h-3.5 text-gray-400 pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2"
        aria-hidden="true"
      />
    </div>
  );
}

function SearchFilterRow(
  p: Readonly<{
    filter: LibraryFilterState;
    patch: (next: Partial<LibraryFilterState>) => void;
    onClear: () => void;
    onSubmitSearch: () => void;
  }>,
): ReactElement {
  const { filter, patch, onClear, onSubmitSearch } = p;
  const dueCls = filter.dueOnly ? DUE_ACTIVE_CLS : DUE_IDLE_CLS;
  return (
    <form
      className="flex flex-wrap items-center gap-2.5"
      onSubmit={(e: SyntheticEvent<HTMLFormElement>) => {
        e.preventDefault();
        onSubmitSearch();
      }}
    >
      <div className="relative flex-1 min-w-[220px]">
        <Search
          className="w-4 h-4 text-gray-400 pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2"
          aria-hidden="true"
        />
        <input
          type="search"
          className={SEARCH_INPUT_CLS}
          aria-label="Filter library text"
          placeholder="Search cards or operators: is:due, type:glossary, tag:Finance"
          value={filter.query}
          onChange={(e) => {
            patch({ query: e.target.value });
          }}
        />
      </div>
      <button
        type="button"
        aria-pressed={filter.dueOnly}
        onClick={() => {
          patch({ dueOnly: !filter.dueOnly });
        }}
        className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold border transition-all cursor-pointer shrink-0 ${dueCls}`}
      >
        <Clock className="w-3.5 h-3.5" aria-hidden="true" />
        Due only
      </button>
      <KindFilterSelect
        value={filter.kind}
        onChange={(kind) => {
          patch({ kind });
        }}
      />
      {hasActiveFilters(filter) ? (
        <button type="button" onClick={onClear} className={CLEAR_BTN_CLS}>
          <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
          Clear Filters
        </button>
      ) : null}
    </form>
  );
}

export function AdvancedFilterBar(p: FilterBarProps): ReactElement {
  const { filter, stageCounts, taxonomyCounts, onChange, onSubmitSearch } = p;
  const activeKey = filter.tag !== null ? taxonomyTagKey(filter.tag) : null;
  const patch = (next: Partial<LibraryFilterState>) => {
    onChange({ ...filter, ...next });
  };
  const onClear = () => {
    onChange(INITIAL_LIBRARY_FILTER);
  };
  return (
    <section
      className="flex flex-col gap-3 bg-white dark:bg-[#1f2028] p-4 rounded-2xl border border-gray-200 dark:border-gray-800 shadow-2xs transition-all"
      aria-label="Library filters"
    >
      <SearchFilterRow
        filter={filter}
        patch={patch}
        onClear={onClear}
        onSubmitSearch={onSubmitSearch}
      />
      <StageFilterGroup
        active={filter.state}
        counts={stageCounts}
        onSelect={(state) => {
          patch({ state });
        }}
      />
      <TaxonomyFilterGroup
        items={taxonomyCounts}
        activeKey={activeKey}
        onToggle={(t) => {
          patch({ tag: activeKey === taxonomyTagKey(t) ? null : t });
        }}
      />
    </section>
  );
}
