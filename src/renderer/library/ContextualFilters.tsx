import { Image as ImageIcon, Tag } from 'lucide-react';
import type { ReactElement } from 'react';
import type { RegisterStyle, SyntacticCategory } from '../../shared/contracts/cards';
import type { IpcChannelMap } from '../../shared/contracts/ipc';
import { CustomSelect } from '../components/CustomSelect';
import { REGISTER_STYLES, SYNTACTIC_CATEGORIES } from './cardEditModel';
import type { LibraryFilterState } from './libraryFilters';

type TaxItem = IpcChannelMap['get-taxonomy-counts']['res'][number];

const SUB_TRIGGER_CLS =
  'inline-flex items-center justify-between gap-2 px-3 py-2 bg-gray-50 dark:bg-[#16171d] border border-gray-200 dark:border-gray-800 rounded-xl text-xs font-medium text-gray-700 dark:text-gray-200 hover:border-gray-300 dark:hover:border-gray-700 outline-none focus:border-purple-500 focus:ring-2 focus:ring-purple-500/20 transition-all cursor-pointer min-w-[144px] max-w-[220px]';
const IMG_ACTIVE_CLS =
  'bg-purple-600 text-white border-purple-600 shadow-xs monochrome:bg-gray-900 monochrome:border-gray-900 dark:monochrome:bg-gray-100 dark:monochrome:text-gray-900 dark:monochrome:border-gray-100';
const IMG_IDLE_CLS =
  'bg-gray-50 dark:bg-[#16171d] text-gray-700 dark:text-gray-200 border-gray-200 dark:border-gray-800 hover:border-gray-300 dark:hover:border-gray-700';

type DomainSummary = Readonly<{
  domain: string;
  totalCount: number;
  fields: readonly TaxItem[];
}>;

function groupPopulatedTaxonomy(
  items: readonly TaxItem[],
  activeDomain: string | null,
  activeField: string | null,
): readonly DomainSummary[] {
  const map = new Map<string, TaxItem[]>();
  for (const item of items) {
    const isActive =
      activeDomain === item.domain && (activeField === null || activeField === item.field);
    if (item.cardCount <= 0 && !isActive) continue;
    const list = map.get(item.domain);
    if (list === undefined) map.set(item.domain, [item]);
    else list.push(item);
  }
  return [...map.entries()]
    .map(([domain, fields]) => ({
      domain,
      totalCount: fields.reduce((sum, f) => sum + f.cardCount, 0),
      fields: [...fields].sort((a, b) => b.cardCount - a.cardCount || a.sortOrder - b.sortOrder),
    }))
    .sort((a, b) => b.totalCount - a.totalCount || a.domain.localeCompare(b.domain));
}

function GlossaryTaxonomySelects(
  p: Readonly<{
    filter: LibraryFilterState;
    taxonomyCounts: readonly TaxItem[];
    patch: (next: Partial<LibraryFilterState>) => void;
  }>,
): ReactElement | null {
  const { filter, taxonomyCounts, patch } = p;
  const groups = groupPopulatedTaxonomy(taxonomyCounts, filter.domain, filter.field);
  if (groups.length === 0) return null;
  const activeGroup =
    filter.domain !== null ? groups.find((g) => g.domain === filter.domain) : undefined;
  const domainOptions = [
    { value: '', label: 'All domains' },
    ...groups.map((g) => ({
      value: g.domain,
      label: `${g.domain} (${String(g.totalCount)})`,
    })),
  ];
  return (
    <>
      <CustomSelect
        ariaLabel="Filter by domain"
        value={filter.domain ?? ''}
        options={domainOptions}
        leadingIcon={<Tag className="w-3.5 h-3.5 text-gray-400 shrink-0" />}
        triggerClassName={SUB_TRIGGER_CLS}
        className="relative shrink-0"
        onChange={(raw) => {
          patch({ domain: raw.length > 0 ? raw : null, field: null });
        }}
      />
      {activeGroup !== undefined ? (
        <CustomSelect
          ariaLabel="Filter by field"
          value={filter.field ?? ''}
          options={[
            { value: '', label: 'All fields' },
            ...activeGroup.fields.map((f) => ({
              value: f.field,
              label: `${f.field} (${String(f.cardCount)})`,
            })),
          ]}
          triggerClassName={SUB_TRIGGER_CLS}
          className="relative shrink-0"
          onChange={(raw) => {
            patch({ field: raw.length > 0 ? raw : null });
          }}
        />
      ) : null}
    </>
  );
}

const parseStyle = (raw: string): RegisterStyle | 'all' =>
  REGISTER_STYLES.find((s) => s === raw) ?? 'all';
const parseCategory = (raw: string): SyntacticCategory | 'all' =>
  SYNTACTIC_CATEGORIES.find((c) => c === raw) ?? 'all';

export function ContextualSubFilters(
  p: Readonly<{
    filter: LibraryFilterState;
    taxonomyCounts: readonly TaxItem[];
    patch: (next: Partial<LibraryFilterState>) => void;
  }>,
): ReactElement | null {
  const { filter, taxonomyCounts, patch } = p;
  if (filter.kind === 'all' || filter.kind === 'glossary') {
    return (
      <GlossaryTaxonomySelects filter={filter} taxonomyCounts={taxonomyCounts} patch={patch} />
    );
  }
  if (filter.kind === 'useful_expression') {
    return (
      <CustomSelect
        ariaLabel="Filter by style"
        value={filter.style}
        options={[
          { value: 'all', label: 'All styles' },
          ...REGISTER_STYLES.map((s) => ({ value: s, label: s })),
        ]}
        triggerClassName={SUB_TRIGGER_CLS}
        className="relative shrink-0"
        onChange={(raw) => {
          patch({ style: parseStyle(raw) });
        }}
      />
    );
  }
  if (filter.kind === 'ready_version') {
    return (
      <CustomSelect
        ariaLabel="Filter by category"
        value={filter.syntacticCategory}
        options={[
          { value: 'all', label: 'All categories' },
          ...SYNTACTIC_CATEGORIES.map((c) => ({ value: c, label: c })),
        ]}
        triggerClassName={SUB_TRIGGER_CLS}
        className="relative shrink-0"
        onChange={(raw) => {
          patch({ syntacticCategory: parseCategory(raw) });
        }}
      />
    );
  }
  return (
    <button
      type="button"
      aria-pressed={filter.withImageOnly}
      onClick={() => {
        patch({ withImageOnly: !filter.withImageOnly });
      }}
      className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold border transition-all cursor-pointer shrink-0 ${filter.withImageOnly ? IMG_ACTIVE_CLS : IMG_IDLE_CLS}`}
    >
      <ImageIcon className="w-3.5 h-3.5" aria-hidden="true" />
      <span>With image</span>
    </button>
  );
}
