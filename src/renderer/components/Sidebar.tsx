import { useEffect, useRef, useState, type ReactElement, type RefObject } from 'react';
import {
  ArrowRight,
  FileText,
  FolderClock,
  Library,
  PenTool,
  Search,
  Settings,
} from 'lucide-react';
import type { CardEntity } from '../../shared/contracts/cards';
import wordieLogo from '../assets/icon.png';
import type { IpcClient } from '../boundary/ipc-client';
import type { DashboardView, PracticeActivity } from '../shell/types';
import type { AppShellState } from '../shell/useAppShell';
import { QuickSearchPopup } from './QuickSearchPopup';

type SidebarProps = Readonly<{
  client: IpcClient;
  shell: AppShellState;
  hasNewCardDraft?: boolean;
  practiceActivity?: PracticeActivity;
  onPreviewCard: (card: CardEntity) => void;
}>;

const NAV_ITEMS: ReadonlyArray<readonly [DashboardView, string, ReactElement]> = [
  ['new-cards', 'New Cards', <FileText key="nc" className="w-5 h-5" />],
  ['revision', 'Revision', <FolderClock key="rev" className="w-5 h-5" />],
  ['practice', 'Practice', <PenTool key="pr" className="w-5 h-5" />],
  ['library', 'Library', <Library key="lib" className="w-5 h-5" />],
];

const BTN_ROW =
  'w-full flex items-center gap-3 px-4 py-2.5 rounded-lg transition-all duration-200 text-sm font-medium';
const NAV_ACTIVE =
  'bg-purple-100 dark:bg-purple-900/30 text-purple-700 dark:text-purple-300 monochrome:bg-gray-200 monochrome:text-black dark:monochrome:bg-gray-800 dark:monochrome:text-white shadow-sm';
const NAV_IDLE =
  'text-gray-600 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-800/50 hover:text-gray-900 dark:hover:text-gray-200';
const SEC_LBL =
  'text-[11px] font-bold text-gray-400 dark:text-gray-500 uppercase tracking-widest mb-2';
function useOutsideClick(ref: RefObject<HTMLDivElement | null>, on: boolean, cb: () => void) {
  useEffect(() => {
    if (!on) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current !== null && e.target instanceof Node && !ref.current.contains(e.target)) cb();
    };
    document.addEventListener('mousedown', onDown);
    return () => {
      document.removeEventListener('mousedown', onDown);
    };
  }, [ref, on, cb]);
}

function sketchStatus(s: AppShellState['settings']): string {
  if (!s) return 'Loading…';
  if (!s.sketchEnabled) return 'Off';
  if (!s.sketchEngineKey.trim() || !s.sketchEngineUrl.trim()) return 'Not Configured';
  return s.sketchCheckedAt
    ? 'Verified · ' + new Date(s.sketchCheckedAt).toLocaleDateString()
    : 'Not verified';
}

function SidebarStatus({ shell }: Readonly<{ shell: AppShellState }>): ReactElement {
  const st = shell.stats;
  const rows: ReadonlyArray<readonly [string, number | string]> = [
    ['Cards Reviewed', st !== null ? st.reviewedTodayCount : 0],
    [
      'Retention Rate',
      st === null || st.retentionRate === null
        ? '\u2014'
        : new Intl.NumberFormat('en', { style: 'percent', maximumFractionDigits: 1 }).format(
            st.retentionRate,
          ),
    ],
    ['Cards To Review', st !== null ? st.dueCount : 0],
  ];
  return (
    <>
      <div className="mb-6 px-2">
        <h3 className={SEC_LBL}>Sketch Engine</h3>
        <p className="text-sm font-semibold text-gray-700 dark:text-gray-300">
          {sketchStatus(shell.settings)}
        </p>
      </div>
      <div className="mb-6 px-2 space-y-3">
        <h3 className={SEC_LBL}>Today</h3>
        {rows.map(([label, value]) => (
          <div key={label} className="flex justify-between items-center">
            <span className="text-sm text-gray-600 dark:text-gray-400">{label}</span>
            <span className="text-sm font-bold text-gray-900 dark:text-gray-100">{value}</span>
          </div>
        ))}
      </div>
    </>
  );
}

type SearchFormProps = Readonly<{
  shell: AppShellState;
  onOpen: () => void;
  onClose: () => void;
  onSubmit: () => void;
}>;

function SearchForm({ shell, onOpen, onClose, onSubmit }: SearchFormProps): ReactElement {
  const hasQuery = shell.searchQuery.trim().length > 0;
  return (
    <form
      role="search"
      className="relative w-full flex items-center bg-gray-100 dark:bg-black/40 rounded-lg"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
      }}
    >
      <Search className="h-4 w-4 absolute left-3 top-2.5 text-gray-400 pointer-events-none" />
      <input
        ref={shell.searchInputRef}
        type="search"
        aria-label="Quick search"
        placeholder={`Search cards (${shell.settings?.customShortcuts['nav.search'] ?? 'Ctrl+K'})`}
        value={shell.searchQuery}
        onFocus={onOpen}
        onChange={(e) => {
          shell.setSearchQuery(e.target.value);
          if (document.activeElement === e.currentTarget) onOpen();
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') onClose();
        }}
        className="w-full pl-9 pr-8 py-2 bg-transparent border border-transparent focus:border-purple-500 rounded-lg text-sm outline-none transition-all text-gray-900 dark:text-gray-200 placeholder:text-gray-400"
      />
      {hasQuery ? (
        <button
          type="submit"
          aria-label="Submit search"
          className="absolute right-2 top-2 p-0.5 text-purple-500 hover:text-purple-600 dark:text-purple-400 dark:hover:text-purple-300 transition-colors"
        >
          <ArrowRight className="h-4 w-4" aria-hidden="true" />
        </button>
      ) : null}
    </form>
  );
}

function SidebarSearchBox({ client, shell, onPreviewCard }: SidebarProps): ReactElement {
  const [popupOpen, setPopupOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const open = () => {
    setPopupOpen(true);
  };
  const close = () => {
    setPopupOpen(false);
  };
  useOutsideClick(wrapRef, popupOpen, close);
  const trimmed = shell.searchQuery.trim();
  const submit = () => {
    close();
    shell.submitSearch(trimmed);
  };
  return (
    <div ref={wrapRef} className="relative z-50 mb-6">
      <SearchForm shell={shell} onOpen={open} onClose={close} onSubmit={submit} />
      {popupOpen && trimmed.length > 0 ? (
        <QuickSearchPopup
          client={client}
          query={shell.searchQuery}
          onReportResult={shell.reportResult}
          onSelectCard={(c) => {
            close();
            onPreviewCard(c);
          }}
          onViewAll={submit}
          onClose={close}
        />
      ) : null}
    </div>
  );
}

function SidebarFooter({ shell }: Readonly<{ shell: AppShellState }>): ReactElement {
  return (
    <button
      type="button"
      aria-pressed={shell.settingsOpen}
      onClick={shell.toggleSettings}
      className={`mb-4 ${BTN_ROW} ${shell.settingsOpen ? NAV_ACTIVE : NAV_IDLE}`}
    >
      <Settings className="w-5 h-5 shrink-0" aria-hidden="true" />
      Settings
    </button>
  );
}

const DOT_CLS =
  'ml-auto w-2 h-2 rounded-full bg-purple-500 dark:bg-purple-400 monochrome:bg-gray-700 dark:monochrome:bg-gray-200 shrink-0';

function NavStatusDot({
  id,
  hasNewCardDraft,
  practiceActivity,
}: Readonly<{
  id: DashboardView;
  hasNewCardDraft?: boolean | undefined;
  practiceActivity?: PracticeActivity | undefined;
}>): ReactElement | null {
  if (id === 'new-cards' && hasNewCardDraft === true) {
    return (
      <span
        className={DOT_CLS}
        title="Unsaved card draft"
        aria-hidden="true"
        data-testid="nav-new-cards-draft-dot"
      />
    );
  }
  if (id !== 'practice') return null;
  if (practiceActivity?.running === true) {
    return (
      <span
        className={`${DOT_CLS} animate-pulse`}
        title="Practice request running"
        aria-hidden="true"
        data-testid="nav-practice-running-dot"
      />
    );
  }
  if (practiceActivity?.hasContent === true) {
    return (
      <span
        className={DOT_CLS}
        title="Unsaved practice content"
        aria-hidden="true"
        data-testid="nav-practice-draft-dot"
      />
    );
  }
  return null;
}

export function Sidebar(props: SidebarProps): ReactElement {
  const { shell } = props;
  return (
    <aside
      className="w-72 shrink-0 h-full bg-white/50 dark:bg-black/20 border-r border-gray-200 dark:border-gray-800 flex flex-col pt-12 pb-6 px-5 backdrop-blur-md"
      aria-label="Primary navigation"
    >
      <div className="flex items-center gap-3 mb-8 px-1">
        <img src={wordieLogo} alt="Wordie Logo" className="w-8 h-8 rounded-lg shrink-0 shadow-sm" />
        <span className="text-xl font-bold bg-clip-text text-transparent bg-gradient-to-r from-gray-800 to-gray-600 dark:from-white dark:to-gray-300 truncate">
          Wordie
        </span>
      </div>
      <SidebarStatus shell={shell} />
      <SidebarSearchBox {...props} />
      <nav className="space-y-1 mb-8" aria-label="Views">
        {NAV_ITEMS.map(([id, label, icon]) => (
          <button
            key={id}
            type="button"
            aria-current={shell.activeView === id ? 'page' : undefined}
            onClick={() => {
              shell.setActiveView(id);
            }}
            className={`${BTN_ROW} ${shell.activeView === id ? NAV_ACTIVE : NAV_IDLE}`}
          >
            <span className="text-base shrink-0" aria-hidden="true">
              {icon}
            </span>
            <span className="truncate">
              {label}
              {id === 'revision' && shell.stats !== null
                ? ` (${String(shell.stats.dueCount)})`
                : ''}
            </span>
            <NavStatusDot
              id={id}
              hasNewCardDraft={props.hasNewCardDraft}
              practiceActivity={props.practiceActivity}
            />
          </button>
        ))}
      </nav>
      <div className="flex-1" />
      <SidebarFooter shell={shell} />
    </aside>
  );
}
