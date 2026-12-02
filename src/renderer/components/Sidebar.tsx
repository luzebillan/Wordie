import {
  useEffect,
  useRef,
  useState,
  type ReactElement,
  type RefObject,
  type SyntheticEvent,
} from 'react';
import type { CardEntity } from '../../shared/contracts/cards';
import type { IpcClient } from '../boundary/ipc-client';
import type { DashboardView } from '../shell/types';
import type { AppShellState } from '../shell/useAppShell';
import { QuickSearchPopup } from './QuickSearchPopup';

type SidebarProps = Readonly<{
  client: IpcClient;
  shell: AppShellState;
  onPreviewCard: (card: CardEntity) => void;
}>;

const NAV_ITEMS: readonly (readonly [DashboardView, string])[] = [
  ['new-cards', 'New Cards'],
  ['library', 'Library'],
  ['revision', 'Revision'],
  ['practice', 'Practice'],
  ['search-results', 'Search Results'],
];

function useOutsideClick(
  ref: RefObject<HTMLDivElement | null>,
  active: boolean,
  onOutside: () => void,
): void {
  useEffect(() => {
    if (!active) return;
    const onMouseDown = (event: MouseEvent): void => {
      const wrap = ref.current;
      if (wrap !== null && event.target instanceof Node && !wrap.contains(event.target)) {
        onOutside();
      }
    };
    document.addEventListener('mousedown', onMouseDown);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
    };
  }, [ref, active, onOutside]);
}

function SidebarSearchBox({ client, shell, onPreviewCard }: SidebarProps): ReactElement {
  const [popupOpen, setPopupOpen] = useState(false);
  const searchWrapRef = useRef<HTMLDivElement | null>(null);
  const close = (): void => {
    setPopupOpen(false);
  };
  useOutsideClick(searchWrapRef, popupOpen, close);

  const submit = (): void => {
    close();
    shell.submitSearch(shell.searchQuery.trim());
  };

  return (
    <div ref={searchWrapRef} className="sidebar-search-wrap">
      <form
        role="search"
        onSubmit={(e: SyntheticEvent<HTMLFormElement>) => {
          e.preventDefault();
          submit();
        }}
      >
        <input
          ref={shell.searchInputRef}
          type="search"
          aria-label="Quick search"
          placeholder="Search cards (Ctrl+K)"
          value={shell.searchQuery}
          onFocus={() => {
            setPopupOpen(true);
          }}
          onChange={(e) => {
            shell.setSearchQuery(e.target.value);
            if (document.activeElement === e.currentTarget) setPopupOpen(true);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') close();
          }}
        />
      </form>
      {popupOpen && shell.searchQuery.trim().length > 0 ? (
        <QuickSearchPopup
          client={client}
          query={shell.searchQuery}
          onReportResult={shell.reportResult}
          onSelectCard={(card) => {
            close();
            onPreviewCard(card);
          }}
          onViewAll={submit}
          onClose={close}
        />
      ) : null}
    </div>
  );
}

export function Sidebar(props: SidebarProps): ReactElement {
  const { shell } = props;
  return (
    <aside className="sidebar" aria-label="Primary navigation">
      <SidebarSearchBox {...props} />
      <nav className="sidebar-nav" aria-label="Views">
        {NAV_ITEMS.map(([id, label]) => (
          <button
            key={id}
            type="button"
            aria-current={shell.activeView === id ? 'page' : undefined}
            onClick={() => {
              shell.setActiveView(id);
            }}
          >
            {label}
            {id === 'revision' && shell.stats !== null ? ` (${String(shell.stats.dueCount)})` : ''}
          </button>
        ))}
      </nav>
      <button type="button" aria-pressed={shell.settingsOpen} onClick={shell.toggleSettings}>
        Settings
      </button>
    </aside>
  );
}
