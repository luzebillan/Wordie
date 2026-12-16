import {
  ArrowUpDown,
  Grid,
  Library as LibraryIcon,
  List,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import type { ReactElement } from 'react';
import type { LibrarySort } from '../../shared/contracts/cards';
import { CustomSelect } from '../components/CustomSelect';
import { DEFAULT_LIBRARY_SORT, LIBRARY_SORT_OPTIONS } from './libraryFilters';
import type { LibraryLayout } from './LibraryViews';
import type { useLibraryWorkspace } from './useLibraryWorkspace';

type Ws = ReturnType<typeof useLibraryWorkspace>;
const LAYOUTS = [
  ['grid', 'Grid'],
  ['table', 'Table'],
] as const;

const SORT_TRIGGER_CLS =
  'inline-flex items-center justify-center w-9 h-9 rounded-lg bg-gray-100 dark:bg-gray-800/80 border border-gray-200 dark:border-gray-800 text-gray-600 dark:text-gray-300 hover:text-purple-600 dark:hover:text-purple-400 hover:border-gray-300 dark:hover:border-gray-700 outline-none focus:border-purple-500 focus:ring-2 focus:ring-purple-500/20 shadow-2xs transition-all cursor-pointer';
const RESET_BTN_CLS =
  'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold text-amber-700 bg-amber-100 hover:bg-amber-200 dark:text-amber-300 dark:bg-amber-900/30 dark:hover:bg-amber-900/50 transition-colors cursor-pointer disabled:opacity-50';
const DEL_BTN_CLS =
  'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold text-red-600 bg-red-100 hover:bg-red-200 dark:text-red-400 dark:bg-red-900/30 dark:hover:bg-red-900/50 transition-colors cursor-pointer disabled:opacity-50';
const CLR_BTN_CLS =
  'inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium text-purple-700 dark:text-purple-300 hover:bg-purple-100 dark:hover:bg-purple-900/40 transition-colors cursor-pointer disabled:opacity-50';

const parseSort = (raw: string): LibrarySort =>
  LIBRARY_SORT_OPTIONS.find(([value]) => value === raw)?.[0] ?? DEFAULT_LIBRARY_SORT;

function SortSelect(
  p: Readonly<{ value: LibrarySort; onChange: (sort: LibrarySort) => void }>,
): ReactElement {
  const options = LIBRARY_SORT_OPTIONS.map(([value, label]) => ({ value, label }));
  return (
    <CustomSelect
      ariaLabel="Sort cards"
      iconOnly
      value={p.value}
      options={options}
      leadingIcon={<ArrowUpDown className="w-4 h-4 shrink-0" aria-hidden="true" />}
      triggerClassName={SORT_TRIGGER_CLS}
      className="relative shrink-0"
      onChange={(raw) => {
        p.onChange(parseSort(raw));
      }}
    />
  );
}

function LayoutToggle(
  p: Readonly<{ layout: LibraryLayout; onChange: (mode: LibraryLayout) => void }>,
): ReactElement {
  return (
    <div
      className="inline-flex items-center bg-gray-100 dark:bg-gray-800/80 border border-gray-200 dark:border-gray-800 p-1 rounded-lg shadow-2xs"
      role="group"
      aria-label="Layout view"
    >
      {LAYOUTS.map(([mode, label]) => {
        const active = p.layout === mode;
        const cls = active
          ? 'bg-white dark:bg-[#1f2028] shadow-2xs text-purple-600 dark:text-purple-400'
          : 'text-gray-500 dark:text-gray-400 hover:text-gray-800 dark:hover:text-gray-200';
        return (
          <button
            key={mode}
            type="button"
            aria-pressed={active}
            onClick={() => {
              p.onChange(mode);
            }}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-semibold transition-all cursor-pointer ${cls}`}
          >
            {mode === 'grid' ? (
              <Grid className="w-3.5 h-3.5" aria-hidden="true" />
            ) : (
              <List className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            {label}
          </button>
        );
      })}
    </div>
  );
}

export function LibraryHeader({ ws, total }: Readonly<{ ws: Ws; total: number }>): ReactElement {
  return (
    <header className="flex flex-wrap items-center justify-between gap-4">
      <div className="flex items-center gap-3 min-w-0">
        <div className="w-10 h-10 rounded-xl bg-purple-100 dark:bg-purple-900/30 flex items-center justify-center text-purple-600 dark:text-purple-400 shadow-2xs shrink-0">
          <LibraryIcon className="w-5 h-5" aria-hidden="true" />
        </div>
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-normal text-gray-900 dark:text-white m-0 leading-tight">
            Library
          </h1>
          <p className="text-sm text-gray-500 dark:text-gray-400 m-0">
            Total cards: {total} · Showing: {ws.totalFiltered}
          </p>
        </div>
      </div>
      <div className="flex items-center gap-2 shrink-0">
        <SortSelect value={ws.sort} onChange={ws.setSort} />
        <LayoutToggle layout={ws.layout} onChange={ws.setLayout} />
      </div>
    </header>
  );
}

export function BatchToolbar({ ws }: Readonly<{ ws: Ws }>): ReactElement | null {
  if (ws.selectedIds.size === 0) return null;
  return (
    <div
      className="p-3 bg-purple-50 dark:bg-purple-900/20 border border-purple-200/70 dark:border-purple-900/50 rounded-xl flex flex-wrap items-center justify-between gap-3 animate-in fade-in slide-in-from-top-2 duration-200"
      role="toolbar"
      aria-label="Batch actions"
    >
      <span className="text-sm font-semibold text-purple-700 dark:text-purple-300 px-1">
        {ws.selectedIds.size} selected
      </span>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={ws.actionBusy}
          onClick={() => {
            void ws.resetIds([...ws.selectedIds], true);
          }}
          className={RESET_BTN_CLS}
        >
          <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
          Reset Selected SRS
        </button>
        <button
          type="button"
          disabled={ws.actionBusy}
          onClick={ws.requestBatchDelete}
          className={DEL_BTN_CLS}
        >
          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
          Delete Selected
        </button>
        <button
          type="button"
          disabled={ws.actionBusy}
          onClick={ws.clearSelection}
          className={CLR_BTN_CLS}
        >
          <X className="w-3.5 h-3.5" aria-hidden="true" />
          Clear Selection
        </button>
      </div>
    </div>
  );
}
