import { AlertTriangle, Check, ChevronDown, Loader2, RefreshCw, Search } from 'lucide-react';
import {
  useEffect,
  useId,
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent,
  type ReactElement,
} from 'react';
import { SETTINGS_LABEL_CLS, SETTINGS_MONO_INPUT_CLS } from './settingsStyles';

export type AiModelComboboxProps = Readonly<{
  id: string;
  value: string;
  models: readonly string[];
  loading: boolean;
  disabled: boolean;
  errorText: string | null;
  canFetch: boolean;
  onBlur: () => void;
  onChange: (model: string, selected?: boolean) => void;
  onRefresh: () => void;
}>;

const POPOVER_CLS =
  'absolute left-0 right-0 bottom-full mb-2 z-40 rounded-xl bg-white dark:bg-[#1a1b23] border border-gray-200/90 dark:border-gray-700/80 shadow-[0_12px_32px_-4px_rgba(0,0,0,0.14)] dark:shadow-[0_16px_40px_-6px_rgba(0,0,0,0.6)] ring-1 ring-black/[0.04] dark:ring-white/[0.06] overflow-hidden animate-in fade-in zoom-in-95 duration-150';
const POPOVER_HEADER_CLS =
  'px-3.5 py-2 border-b border-gray-100 dark:border-gray-800/80 bg-gray-50/70 dark:bg-white/[0.02] flex items-center justify-between gap-2 text-[11px] font-medium text-gray-500 dark:text-gray-400';
const FETCH_BTN_CLS =
  'inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold bg-white dark:bg-[#1f2028] border border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-800 hover:border-gray-300 dark:hover:border-gray-600 transition-all shadow-2xs cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed shrink-0';
const OPTION_BASE_CLS =
  'w-full flex items-center justify-between gap-2.5 px-3 py-2 rounded-lg text-left text-xs font-mono transition-colors cursor-pointer select-none';
const OPTION_SELECTED_CLS =
  'bg-purple-100/80 dark:bg-purple-900/40 text-purple-800 dark:text-purple-200 font-semibold';
const OPTION_ACTIVE_CLS = 'bg-gray-100 dark:bg-gray-800/80 text-gray-900 dark:text-white';
const OPTION_IDLE_CLS =
  'text-gray-700 dark:text-gray-300 hover:bg-gray-100/80 dark:hover:bg-gray-800/60 hover:text-gray-900 dark:hover:text-white';
const COUNT_PILL_CLS =
  'inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-300 border border-gray-200/70 dark:border-gray-700/70';

function filterModels(
  models: readonly string[],
  query: string,
  filtering: boolean,
): readonly string[] {
  if (!filtering) return models;
  const q = query.trim().toLowerCase();
  if (q.length === 0) return models;
  return models.filter((m) => m.toLowerCase().includes(q));
}

function HighlightedModel(p: Readonly<{ model: string; query: string }>): ReactElement {
  const q = p.query.trim();
  if (q.length === 0) return <span className="truncate">{p.model}</span>;
  const idx = p.model.toLowerCase().indexOf(q.toLowerCase());
  if (idx < 0) return <span className="truncate">{p.model}</span>;
  const end = idx + q.length;
  return (
    <span className="truncate">
      {p.model.slice(0, idx)}
      <mark className="bg-purple-200/70 dark:bg-purple-700/50 text-inherit rounded-xs px-0.5">
        {p.model.slice(idx, end)}
      </mark>
      {p.model.slice(end)}
    </span>
  );
}

function ModelOptionRow(
  p: Readonly<{
    model: string;
    query: string;
    selected: boolean;
    highlighted: boolean;
    onSelect: (model: string) => void;
    onHover: () => void;
  }>,
): ReactElement {
  const stateCls = p.selected
    ? OPTION_SELECTED_CLS
    : p.highlighted
      ? OPTION_ACTIVE_CLS
      : OPTION_IDLE_CLS;
  return (
    <li
      role="option"
      aria-label={p.model}
      aria-selected={p.selected}
      onMouseDown={(event) => {
        event.preventDefault();
      }}
      onMouseEnter={p.onHover}
      onClick={() => {
        p.onSelect(p.model);
      }}
      className={`${OPTION_BASE_CLS} ${stateCls}`}
    >
      <HighlightedModel model={p.model} query={p.query} />
      {p.selected ? (
        <span className="inline-flex items-center justify-center w-4 h-4 rounded-full bg-purple-600/15 dark:bg-purple-400/20 text-purple-700 dark:text-purple-200 shrink-0">
          <Check className="w-3 h-3" aria-hidden="true" />
        </span>
      ) : null}
    </li>
  );
}

function EmptyListboxState(p: Readonly<{ loading: boolean; totalCount: number }>): ReactElement {
  if (p.loading) {
    return (
      <div className="px-4 py-6 flex flex-col items-center justify-center gap-2 text-xs text-gray-500 dark:text-gray-400">
        <Loader2 className="w-4 h-4 animate-spin text-purple-500" aria-hidden="true" />
        <span>Fetching models from API...</span>
      </div>
    );
  }
  return (
    <div className="px-4 py-6 flex flex-col items-center justify-center gap-1.5 text-center text-xs text-gray-500 dark:text-gray-400">
      <Search className="w-4 h-4 text-gray-400 dark:text-gray-500" aria-hidden="true" />
      <span>
        {p.totalCount === 0
          ? 'No models loaded yet. Click Fetch or type a model ID manually.'
          : 'No matching models — keep typing to use a custom model ID.'}
      </span>
    </div>
  );
}

function ModelListbox(
  p: Readonly<{
    listId: string;
    visible: readonly string[];
    totalCount: number;
    loading: boolean;
    value: string;
    query: string;
    activeIdx: number;
    onSelect: (model: string) => void;
    onHover: (idx: number) => void;
  }>,
): ReactElement {
  const countLabel =
    p.query.trim().length > 0 && p.totalCount > 0
      ? `${String(p.visible.length)} / ${String(p.totalCount)}`
      : `${String(p.totalCount)} models`;
  return (
    <div className={POPOVER_CLS}>
      <div className={POPOVER_HEADER_CLS}>
        <span>Available Models</span>
        {p.totalCount > 0 ? <span className={COUNT_PILL_CLS}>{countLabel}</span> : null}
      </div>
      <ul
        id={p.listId}
        role="listbox"
        aria-label="AI models"
        className="max-h-60 overflow-y-auto p-1.5 space-y-0.5 list-none m-0"
      >
        {p.visible.length > 0 ? (
          p.visible.map((model, idx) => (
            <ModelOptionRow
              key={model}
              model={model}
              query={p.query}
              selected={model === p.value}
              highlighted={idx === p.activeIdx}
              onSelect={p.onSelect}
              onHover={() => {
                p.onHover(idx);
              }}
            />
          ))
        ) : (
          <li>
            <EmptyListboxState loading={p.loading} totalCount={p.totalCount} />
          </li>
        )}
      </ul>
    </div>
  );
}

function ModelStatusNote(p: Readonly<{ errorText: string | null }>): ReactElement | null {
  if (p.errorText === null) return null;
  return (
    <div
      data-testid="ai-models-error"
      className="mt-2 flex items-start gap-2 px-3 py-2 rounded-lg bg-amber-50/90 dark:bg-amber-950/35 border border-amber-200/80 dark:border-amber-800/60 text-[11px] text-amber-800 dark:text-amber-200"
    >
      <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
      <span>Could not load models: {p.errorText} — you can still enter a model ID manually.</span>
    </div>
  );
}

function useComboboxController(
  value: string,
  models: readonly string[],
  onChange: (model: string, selected?: boolean) => void,
) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [filtering, setFiltering] = useState(false);
  const [activeIdx, setActiveIdx] = useState(-1);
  const visible = filterModels(models, value, filtering);

  useEffect(() => {
    if (!open) return;
    const onDown = (ev: MouseEvent): void => {
      if (containerRef.current !== null && !containerRef.current.contains(ev.target as Node))
        setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => {
      document.removeEventListener('mousedown', onDown);
    };
  }, [open]);

  const selectModel = (model: string): void => {
    onChange(model, true);
    setOpen(false);
    setFiltering(false);
    setActiveIdx(-1);
  };
  const onInputChange = (e: ChangeEvent<HTMLInputElement>): void => {
    onChange(e.target.value);
    setOpen(true);
    setFiltering(true);
    setActiveIdx(0);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === 'Escape' && open) {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setOpen(true);
      setActiveIdx((i) => (visible.length === 0 ? -1 : (i + 1) % visible.length));
    } else if (e.key === 'ArrowUp' && open) {
      e.preventDefault();
      setActiveIdx((i) => (visible.length === 0 ? -1 : (i - 1 + visible.length) % visible.length));
    } else if (e.key === 'Enter' && open && activeIdx >= 0 && visible[activeIdx] !== undefined) {
      e.preventDefault();
      selectModel(visible[activeIdx]);
    }
  };
  const onFocus = (): void => {
    setOpen(true);
    setFiltering(false);
  };
  const toggleOpen = (): void => {
    setOpen((w) => !w);
    setFiltering(false);
    setActiveIdx(-1);
  };
  return {
    containerRef,
    open,
    filtering,
    activeIdx,
    visible,
    setActiveIdx,
    selectModel,
    onInputChange,
    onKeyDown,
    onFocus,
    toggleOpen,
  };
}

export function AiModelCombobox(p: AiModelComboboxProps): ReactElement {
  const listId = useId();
  const c = useComboboxController(p.value, p.models, p.onChange);

  return (
    <div>
      <div className="flex items-center justify-between gap-2 mb-1.5">
        <label htmlFor={p.id} className={`${SETTINGS_LABEL_CLS} mb-0`}>
          AI Model
        </label>
        {p.models.length > 0 && p.errorText === null ? (
          <span data-testid="ai-models-count" className={COUNT_PILL_CLS}>
            {String(p.models.length)} models available
          </span>
        ) : null}
      </div>
      <div className="flex items-center gap-2">
        <div ref={c.containerRef} className="relative flex-1">
          <input
            id={p.id}
            type="text"
            role="combobox"
            aria-expanded={c.open}
            aria-controls={listId}
            aria-autocomplete="list"
            value={p.value}
            placeholder="gemini-3.8-flash"
            disabled={p.disabled}
            onFocus={c.onFocus}
            onBlur={p.onBlur}
            onChange={c.onInputChange}
            onKeyDown={c.onKeyDown}
            className={`${SETTINGS_MONO_INPUT_CLS} pr-9`}
          />
          <button
            type="button"
            tabIndex={-1}
            disabled={p.disabled}
            aria-label="Toggle model list"
            onClick={c.toggleOpen}
            className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1 rounded-md text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors cursor-pointer disabled:opacity-40"
          >
            <ChevronDown
              className={`w-3.5 h-3.5 transition-transform duration-150 ${c.open ? 'rotate-180' : ''}`}
              aria-hidden="true"
            />
          </button>
          {c.open ? (
            <ModelListbox
              listId={listId}
              visible={c.visible}
              totalCount={p.models.length}
              loading={p.loading}
              value={p.value}
              query={c.filtering ? p.value : ''}
              activeIdx={c.activeIdx}
              onSelect={c.selectModel}
              onHover={c.setActiveIdx}
            />
          ) : null}
        </div>
        <button
          type="button"
          onClick={p.onRefresh}
          disabled={p.disabled || p.loading || !p.canFetch}
          aria-label="Fetch AI models"
          title="Fetch available models from API"
          className={FETCH_BTN_CLS}
        >
          <RefreshCw
            className={`w-3.5 h-3.5 ${p.loading ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
          <span>{p.loading ? 'Loading...' : 'Fetch'}</span>
        </button>
      </div>
      <ModelStatusNote errorText={p.errorText} />
    </div>
  );
}
