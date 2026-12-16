import { Check, ChevronDown } from 'lucide-react';
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactElement,
  type ReactNode,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';

export type SelectOption = Readonly<{ value: string; label: string }>;

export type CustomSelectProps = Readonly<{
  id?: string;
  ariaLabel?: string;
  title?: string;
  iconOnly?: boolean;
  value: string;
  options: readonly SelectOption[];
  placeholder?: string;
  disabled?: boolean;
  leadingIcon?: ReactNode;
  className?: string;
  triggerClassName?: string;
  onChange: (value: string) => void;
}>;

const DEFAULT_TRIGGER_CLS =
  'w-full inline-flex items-center justify-between gap-2 px-3.5 py-2 bg-white dark:bg-[#1f2028] border border-gray-200 dark:border-gray-700 rounded-lg text-sm font-medium text-gray-800 dark:text-gray-100 hover:border-gray-300 dark:hover:border-gray-600 focus:border-purple-500 focus:ring-2 focus:ring-purple-500/20 outline-none transition-all shadow-2xs cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed';
const OPEN_TRIGGER_RING_CLS = 'border-purple-500 ring-2 ring-purple-500/20';
const POPOVER_CLS =
  'fixed z-[80] rounded-xl bg-white dark:bg-[#1a1b23] border border-gray-200/90 dark:border-gray-700/80 shadow-[0_12px_32px_-4px_rgba(0,0,0,0.14)] dark:shadow-[0_16px_40px_-6px_rgba(0,0,0,0.6)] ring-1 ring-black/[0.04] dark:ring-white/[0.06] overflow-hidden animate-in fade-in zoom-in-95 duration-150';
const OPTION_BASE_CLS =
  'w-full flex items-center justify-between gap-2.5 px-3 py-2 rounded-lg text-left text-xs font-medium transition-colors cursor-pointer select-none';
const OPTION_SELECTED_CLS =
  'bg-purple-100/80 dark:bg-purple-900/40 text-purple-800 dark:text-purple-200 font-semibold';
const OPTION_ACTIVE_CLS = 'bg-gray-100 dark:bg-gray-800/80 text-gray-900 dark:text-white';
const OPTION_IDLE_CLS =
  'text-gray-700 dark:text-gray-300 hover:bg-gray-100/80 dark:hover:bg-gray-800/60 hover:text-gray-900 dark:hover:text-white';

const MENU_ESTIMATED_HEIGHT = 252;
const VIEWPORT_GAP = 6;

function computeMenuStyle(trigger: HTMLButtonElement | null): CSSProperties {
  if (trigger === null) return { top: 0, left: 0, minWidth: 160 };
  const rect = trigger.getBoundingClientRect();
  const spaceBelow = window.innerHeight - rect.bottom;
  const openUpward = spaceBelow < MENU_ESTIMATED_HEIGHT && rect.top > spaceBelow;
  const minWidth = Math.max(rect.width, 160);
  const maxLeft = Math.max(8, window.innerWidth - minWidth - 8);
  const left = Math.min(Math.max(8, rect.left), maxLeft);
  if (openUpward) {
    return {
      bottom: Math.max(8, window.innerHeight - rect.top + VIEWPORT_GAP),
      left,
      minWidth,
      maxWidth: Math.min(window.innerWidth - 16, Math.max(minWidth, 360)),
    };
  }
  return {
    top: rect.bottom + VIEWPORT_GAP,
    left,
    minWidth,
    maxWidth: Math.min(window.innerWidth - 16, Math.max(minWidth, 360)),
  };
}

function SelectMenuPortal(
  p: Readonly<{
    listId: string;
    menuRef: RefObject<HTMLDivElement | null>;
    style: CSSProperties;
    ariaLabel: string;
    options: readonly SelectOption[];
    value: string;
    activeIdx: number;
    onSelect: (value: string) => void;
    onHover: (idx: number) => void;
  }>,
): ReactElement {
  return createPortal(
    <div ref={p.menuRef} style={p.style} className={POPOVER_CLS}>
      <ul
        id={p.listId}
        role="listbox"
        aria-label={p.ariaLabel}
        className="max-h-60 overflow-y-auto p-1.5 space-y-0.5 list-none m-0"
      >
        {p.options.map((opt, idx) => {
          const selected = opt.value === p.value;
          const stateCls = selected
            ? OPTION_SELECTED_CLS
            : idx === p.activeIdx
              ? OPTION_ACTIVE_CLS
              : OPTION_IDLE_CLS;
          return (
            <li
              key={opt.value}
              role="option"
              aria-label={opt.label}
              aria-selected={selected}
              onMouseEnter={() => {
                p.onHover(idx);
              }}
              onClick={() => {
                p.onSelect(opt.value);
              }}
              className={`${OPTION_BASE_CLS} ${stateCls}`}
            >
              <span className="truncate">{opt.label}</span>
              {selected ? (
                <span className="inline-flex items-center justify-center w-4 h-4 rounded-full bg-purple-600/15 dark:bg-purple-400/20 text-purple-700 dark:text-purple-200 shrink-0">
                  <Check className="w-3 h-3" aria-hidden="true" />
                </span>
              ) : null}
            </li>
          );
        })}
      </ul>
    </div>,
    document.body,
  );
}

type KeyNavState = Readonly<{
  open: boolean;
  activeIdx: number;
  value: string;
  options: readonly SelectOption[];
  setOpen: (open: boolean) => void;
  setActiveIdx: (updater: number | ((prev: number) => number)) => void;
  select: (value: string) => void;
}>;

function stepActiveIndex(s: KeyNavState, delta: 1 | -1): void {
  if (!s.open) {
    s.setOpen(true);
    const idx = s.options.findIndex((o) => o.value === s.value);
    s.setActiveIdx(Math.max(0, idx));
    return;
  }
  if (s.options.length > 0) {
    s.setActiveIdx((i) => (i + delta + s.options.length) % s.options.length);
  }
}

function handleSelectKeyDown(e: KeyboardEvent<HTMLButtonElement>, s: KeyNavState): void {
  if (e.key === 'Escape' && s.open) {
    e.preventDefault();
    e.stopPropagation();
    s.setOpen(false);
    return;
  }
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    stepActiveIndex(s, e.key === 'ArrowDown' ? 1 : -1);
    return;
  }
  const picked = s.open ? s.options[s.activeIdx] : undefined;
  if ((e.key === 'Enter' || e.key === ' ') && picked !== undefined) {
    e.preventDefault();
    s.select(picked.value);
  }
}

function useSelectMenu(
  options: readonly SelectOption[],
  value: string,
  disabled: boolean,
  onChange: (next: string) => void,
) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [activeIdx, setActiveIdx] = useState(-1);
  const [menuStyle, setMenuStyle] = useState<CSSProperties>({});

  useLayoutEffect(() => {
    if (open) setMenuStyle(computeMenuStyle(triggerRef.current));
  }, [open, options.length]);

  useEffect(() => {
    if (!open) return;
    const onDown = (ev: MouseEvent): void => {
      const target = ev.target as Node;
      const inTrigger = triggerRef.current?.contains(target) === true;
      const inMenu = menuRef.current?.contains(target) === true;
      if (!inTrigger && !inMenu) setOpen(false);
    };
    const onResize = (): void => {
      setMenuStyle(computeMenuStyle(triggerRef.current));
    };
    document.addEventListener('mousedown', onDown);
    window.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('resize', onResize);
    };
  }, [open]);

  const select = (next: string): void => {
    onChange(next);
    setOpen(false);
    triggerRef.current?.focus();
  };
  const toggle = (): void => {
    if (disabled) return;
    setOpen((wasOpen) => {
      if (!wasOpen)
        setActiveIdx(
          Math.max(
            0,
            options.findIndex((o) => o.value === value),
          ),
        );
      return !wasOpen;
    });
  };
  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>): void => {
    if (!disabled)
      handleSelectKeyDown(e, { open, activeIdx, value, options, setOpen, setActiveIdx, select });
  };
  return {
    triggerRef,
    menuRef,
    open,
    activeIdx,
    menuStyle,
    setActiveIdx,
    select,
    toggle,
    onKeyDown,
  };
}

function SelectTriggerContent(
  p: Readonly<{
    iconOnly: boolean;
    leadingIcon?: ReactNode;
    displayLabel: string;
    hasCurrent: boolean;
    open: boolean;
  }>,
): ReactElement {
  if (p.iconOnly) return <>{p.leadingIcon ?? null}</>;
  return (
    <>
      <span className="inline-flex items-center gap-2 min-w-0">
        {p.leadingIcon ?? null}
        <span className={`truncate ${!p.hasCurrent ? 'text-gray-400 dark:text-gray-500' : ''}`}>
          {p.displayLabel}
        </span>
      </span>
      <ChevronDown
        className={`w-3.5 h-3.5 text-gray-400 shrink-0 transition-transform duration-150 ${p.open ? 'rotate-180 text-gray-600 dark:text-gray-200' : ''}`}
        aria-hidden="true"
      />
    </>
  );
}

export function CustomSelect(p: CustomSelectProps): ReactElement {
  const listId = useId();
  const disabled = p.disabled === true;
  const iconOnly = p.iconOnly === true;
  const m = useSelectMenu(p.options, p.value, disabled, p.onChange);
  const current = p.options.find((o) => o.value === p.value);
  const displayLabel = current?.label ?? p.placeholder ?? p.value;
  const triggerCls = `${p.triggerClassName ?? DEFAULT_TRIGGER_CLS} ${m.open ? OPEN_TRIGGER_RING_CLS : ''}`;

  return (
    <div className={p.className ?? 'relative'}>
      <button
        ref={m.triggerRef}
        id={p.id}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={m.open}
        aria-controls={listId}
        aria-label={p.ariaLabel}
        title={p.title ?? (iconOnly ? displayLabel : undefined)}
        disabled={disabled}
        onClick={m.toggle}
        onKeyDown={m.onKeyDown}
        className={triggerCls}
      >
        <SelectTriggerContent
          iconOnly={iconOnly}
          leadingIcon={p.leadingIcon}
          displayLabel={displayLabel}
          hasCurrent={current !== undefined}
          open={m.open}
        />
      </button>
      {m.open ? (
        <SelectMenuPortal
          listId={listId}
          menuRef={m.menuRef}
          style={m.menuStyle}
          ariaLabel={p.ariaLabel ?? 'Options'}
          options={p.options}
          value={p.value}
          activeIdx={m.activeIdx}
          onSelect={m.select}
          onHover={m.setActiveIdx}
        />
      ) : null}
    </div>
  );
}
