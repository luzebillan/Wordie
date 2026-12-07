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
    <div className="tag-list" role="group" aria-label="Filter by SRS stage">
      {entries.map(([stage, label, count]) => (
        <button
          key={String(stage)}
          type="button"
          className="tag-badge tag-badge-btn"
          aria-pressed={p.active === stage}
          onClick={() => {
            p.onSelect(stage === 'all' || p.active === stage ? 'all' : stage);
          }}
        >
          {label} ({count})
        </button>
      ))}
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
    <div className="tag-list" role="group" aria-label="Filter by taxonomy">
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

function SearchFilterRow(
  p: Readonly<{
    filter: LibraryFilterState;
    patch: (next: Partial<LibraryFilterState>) => void;
    onClear: () => void;
    onSubmitSearch: () => void;
  }>,
): ReactElement {
  const { filter, patch, onClear, onSubmitSearch } = p;
  const handleSubmit = (event: SyntheticEvent<HTMLFormElement>): void => {
    event.preventDefault();
    onSubmitSearch();
  };
  return (
    <form className="library-filter-row row-gap" onSubmit={handleSubmit}>
      <input
        type="search"
        className="library-search-input"
        aria-label="Filter library text"
        placeholder="Search cards or operators: is:due, type:glossary, tag:Finance"
        value={filter.query}
        onChange={(e) => {
          patch({ query: e.target.value });
        }}
      />
      <button
        type="button"
        aria-pressed={filter.dueOnly}
        onClick={() => {
          patch({ dueOnly: !filter.dueOnly });
        }}
      >
        Due only
      </button>
      <select
        aria-label="Filter by card kind"
        value={filter.kind}
        onChange={(e) => {
          patch({ kind: parseKind(e.target.value) });
        }}
      >
        <option value="all">All kinds</option>
        {CARD_KIND_OPTIONS.map(([kind, label]) => (
          <option key={kind} value={kind}>
            {label}
          </option>
        ))}
      </select>
      {hasActiveFilters(filter) ? (
        <button type="button" onClick={onClear}>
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
    <section className="library-filters col-gap" aria-label="Library filters">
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
