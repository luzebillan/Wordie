import { Check, ChevronDown, RefreshCw } from 'lucide-react';
import {
  useEffect,
  useId,
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent,
  type ReactElement,
} from 'react';
import {
  SETTINGS_LABEL_CLS,
  SETTINGS_MONO_INPUT_CLS,
  SETTINGS_SECONDARY_BTN_CLS,
} from './settingsStyles';

export type AiModelComboboxProps = Readonly<{
  id: string;
  value: string;
  models: readonly string[];
  loading: boolean;
  disabled: boolean;
  errorText: string | null;
  canFetch: boolean;
  onChange: (model: string) => void;
  onRefresh: () => void;
}>;

const LISTBOX_CLS =
  'absolute left-0 right-0 top-full z-30 mt-1 max-h-56 overflow-y-auto rounded-lg bg-white dark:bg-[#1f2028] border border-gray-200 dark:border-gray-700 shadow-lg py-1';
const OPTION_BASE_CLS =
  'w-full flex items-center justify-between gap-2 px-3 py-1.5 text-left text-xs font-mono transition-colors cursor-pointer';
const OPTION_ACTIVE_CLS = 'bg-purple-50 dark:bg-purple-900/40 text-purple-700 dark:text-purple-200';
const OPTION_IDLE_CLS =
  'text-gray-800 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800/80';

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

function ModelListbox(
  p: Readonly<{
    listId: string;
    visible: readonly string[];
    totalCount: number;
    loading: boolean;
    value: string;
    activeIdx: number;
    onSelect: (model: string) => void;
    onHover: (idx: number) => void;
  }>,
): ReactElement {
  return (
    <ul id={p.listId} role="listbox" aria-label="AI models" className={LISTBOX_CLS}>
      {p.visible.length > 0 ? (
        p.visible.map((model, idx) => {
          const selected = model === p.value;
          const highlighted = idx === p.activeIdx;
          return (
            <li
              key={model}
              role="option"
              aria-selected={selected}
              onMouseEnter={() => {
                p.onHover(idx);
              }}
              onClick={() => {
                p.onSelect(model);
              }}
              className={`${OPTION_BASE_CLS} ${highlighted ? OPTION_ACTIVE_CLS : OPTION_IDLE_CLS}`}
            >
              <span className="truncate">{model}</span>
              {selected ? (
                <Check className="w-3.5 h-3.5 shrink-0 text-purple-600 dark:text-purple-300" />
              ) : null}
            </li>
          );
        })
      ) : (
        <li className="px-3 py-2 text-xs text-gray-500 dark:text-gray-400">
          {p.loading
            ? 'Loading models...'
            : p.totalCount === 0
              ? 'No models loaded yet. Click Fetch or type a model ID manually.'
              : 'No matching models — keep typing to use a custom model ID.'}
        </li>
      )}
    </ul>
  );
}

function ModelStatusNote(
  p: Readonly<{ errorText: string | null; count: number }>,
): ReactElement | null {
  if (p.errorText !== null) {
    return (
      <p
        data-testid="ai-models-error"
        className="mt-1.5 text-[11px] text-amber-700 dark:text-amber-300"
      >
        Could not load models: {p.errorText} — you can still enter a model ID manually.
      </p>
    );
  }
  if (p.count === 0) return null;
  return (
    <p
      data-testid="ai-models-count"
      className="mt-1.5 text-[11px] text-gray-500 dark:text-gray-400"
    >
      {String(p.count)} models available from API
    </p>
  );
}

function useComboboxController(
  value: string,
  models: readonly string[],
  onChange: (model: string) => void,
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
    onChange(model);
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
      <label htmlFor={p.id} className={SETTINGS_LABEL_CLS}>
        AI Model
      </label>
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
            onChange={c.onInputChange}
            onKeyDown={c.onKeyDown}
            className={`${SETTINGS_MONO_INPUT_CLS} pr-8`}
          />
          <button
            type="button"
            tabIndex={-1}
            disabled={p.disabled}
            aria-label="Toggle model list"
            onClick={c.toggleOpen}
            className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 cursor-pointer disabled:opacity-40"
          >
            <ChevronDown
              className={`w-3.5 h-3.5 transition-transform ${c.open ? 'rotate-180' : ''}`}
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
          className={`${SETTINGS_SECONDARY_BTN_CLS} shrink-0 py-2`}
        >
          <RefreshCw
            className={`w-3.5 h-3.5 ${p.loading ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
          <span>{p.loading ? 'Loading...' : 'Fetch'}</span>
        </button>
      </div>
      <ModelStatusNote errorText={p.errorText} count={p.models.length} />
    </div>
  );
}
