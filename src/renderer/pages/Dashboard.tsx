import type { ReactElement } from 'react';
import type { IpcClient } from '../boundary/ipc-client';
import { Sidebar } from '../components/Sidebar';
import type { DashboardView, PageSlotProps, SettingsSlotProps } from '../shell/types';
import type { AppShellState } from '../shell/useAppShell';

type DashboardProps = Readonly<{
  client: IpcClient;
  shell: AppShellState;
  renderPage?: ((props: PageSlotProps) => ReactElement) | undefined;
  renderSettings?: ((props: SettingsSlotProps) => ReactElement) | undefined;
}>;

const TITLES: Readonly<Record<DashboardView, string>> = {
  'new-cards': 'New Cards',
  library: 'Library',
  'search-results': 'Search Results',
  revision: 'Revision',
  practice: 'Practice',
};

function SettingsPane({ client, shell, renderSettings }: DashboardProps): ReactElement {
  return (
    <section role="dialog" aria-label="Settings">
      {renderSettings !== undefined && shell.settings !== null ? (
        renderSettings({
          client,
          settings: shell.settings,
          onSettingsSaved: shell.setSettings,
          onClose: shell.closeSettings,
          onReportResult: shell.reportResult,
          onNotify: shell.notify,
        })
      ) : (
        <div>
          <h2>Settings</h2>
          <button type="button" onClick={shell.closeSettings}>
            Close Settings
          </button>
        </div>
      )}
    </section>
  );
}

export function Dashboard(props: DashboardProps): ReactElement {
  const { client, shell, renderPage } = props;
  const pageProps: PageSlotProps = {
    view: shell.activeView,
    client,
    settings: shell.settings,
    stats: shell.stats,
    searchQuery: shell.searchQuery,
    onNavigate: shell.setActiveView,
    onSearchSubmit: shell.submitSearch,
    onReportResult: shell.reportResult,
    onNotify: shell.notify,
    onRefreshStats: shell.refreshStats,
    onSettingsSaved: shell.setSettings,
  };
  return (
    <div className="dashboard">
      <Sidebar shell={shell} />
      <main className="dashboard-main" data-view={shell.activeView}>
        {renderPage !== undefined ? (
          renderPage(pageProps)
        ) : (
          <section aria-label={TITLES[shell.activeView]}>
            <h1>{TITLES[shell.activeView]}</h1>
            {shell.activeView === 'search-results' && shell.searchQuery.length > 0 ? (
              <p data-testid="active-search-query">Query: {shell.searchQuery}</p>
            ) : null}
            {shell.stats !== null ? <p>Total cards: {shell.stats.totalCards}</p> : null}
          </section>
        )}
        {shell.settingsOpen ? <SettingsPane {...props} /> : null}
      </main>
    </div>
  );
}
