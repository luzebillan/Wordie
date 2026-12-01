import type { ReactElement, SyntheticEvent } from 'react';
import type { DashboardView } from '../shell/types';
import type { AppShellState } from '../shell/useAppShell';

const NAV_ITEMS: readonly (readonly [DashboardView, string])[] = [
  ['new-cards', 'New Cards'],
  ['library', 'Library'],
  ['revision', 'Revision'],
  ['practice', 'Practice'],
  ['search-results', 'Search Results'],
];

export function Sidebar({ shell }: Readonly<{ shell: AppShellState }>): ReactElement {
  const onSubmit = (event: SyntheticEvent<HTMLFormElement>): void => {
    event.preventDefault();
    shell.submitSearch(shell.searchQuery.trim());
  };
  return (
    <aside className="sidebar" aria-label="Primary navigation">
      <form role="search" onSubmit={onSubmit}>
        <input
          ref={shell.searchInputRef}
          type="search"
          aria-label="Quick search"
          placeholder="Search cards (Ctrl+K)"
          value={shell.searchQuery}
          onChange={(e) => {
            shell.setSearchQuery(e.target.value);
          }}
        />
      </form>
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
