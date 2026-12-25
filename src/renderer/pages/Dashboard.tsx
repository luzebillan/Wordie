import { useLayoutEffect, useRef, useState, type ReactElement } from 'react';
import type { CardEntity } from '../../shared/contracts/cards';
import type { IpcClient } from '../boundary/ipc-client';
import { CardPreviewModal } from '../components/CardPreviewModal';
import { Sidebar } from '../components/Sidebar';
import { NewCardDraftsProvider, useNewCardDrafts } from '../new-cards/draftStore';
import type { DashboardView, PageSlotProps, SettingsSlotProps } from '../shell/types';
import type { AppShellState } from '../shell/useAppShell';
import { useWorkspaceState, WorkspaceStateProvider } from '../shell/workspaceStore';

type DashboardProps = Readonly<{
  client: IpcClient;
  shell: AppShellState;
  renderPage?: ((props: PageSlotProps) => ReactElement) | undefined;
  renderSettings?: ((props: SettingsSlotProps) => ReactElement) | undefined;
}>;

const TITLES: Readonly<Record<DashboardView, string>> = {
  'new-cards': 'New Cards',
  library: 'Library',
  revision: 'Revision',
  practice: 'Practice',
};

function SettingsPane({ client, shell, renderSettings }: DashboardProps): ReactElement {
  return (
    <section role="dialog" aria-label="Settings" className="fixed inset-0 z-50">
      {renderSettings !== undefined && shell.settings !== null ? (
        renderSettings({
          client,
          settings: shell.settings,
          onSettingsSaved: shell.setSettings,
          onClose: shell.closeSettings,
          onReportResult: shell.reportResult,
          onNotify: shell.notify,
          onRefreshStats: shell.refreshStats,
          initialTab: shell.settingsInitialTab,
          updater: shell.updater,
          onUpdaterAction: (action) => {
            void shell.handleUpdaterAction(action);
          },
        })
      ) : (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white dark:bg-[#1f2028] border border-gray-200 dark:border-gray-800 rounded-2xl shadow-2xl p-6 min-w-[320px] flex flex-col gap-4">
            <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100 m-0">Settings</h2>
            <button
              type="button"
              onClick={shell.closeSettings}
              className="self-end px-4 py-2 rounded-lg text-sm font-medium bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-200 hover:bg-gray-200 dark:hover:bg-gray-700 transition-colors"
            >
              Close Settings
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

function DashboardBody(props: DashboardProps): ReactElement {
  const { client, shell, renderPage } = props;
  const { hasAnyDraft } = useNewCardDrafts();
  const { practiceActivity, getScrollTop, setScrollTop } = useWorkspaceState();
  const [quickPreviewCard, setQuickPreviewCard] = useState<CardEntity | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);

  useLayoutEffect(() => {
    if (scrollContainerRef.current !== null) {
      scrollContainerRef.current.scrollTop = getScrollTop(shell.activeView);
    }
  }, [shell.activeView, getScrollTop]);

  const pageProps: PageSlotProps = {
    view: shell.activeView,
    client,
    settings: shell.settings,
    stats: shell.stats,
    searchQuery: shell.searchQuery,
    submittedSearch: shell.submittedSearch,
    onNavigate: shell.setActiveView,
    onSearchSubmit: shell.submitSearch,
    onReportResult: shell.reportResult,
    onDismissDegraded: shell.dismissDegraded,
    onNotify: shell.notify,
    onRefreshStats: shell.refreshStats,
    onSettingsSaved: shell.setSettings,
    onOpenSettings: shell.openSettings,
    drillCardId: shell.drillCardId,
    onStartDrill: shell.startDrill,
    onClearDrill: shell.clearDrill,
  };
  return (
    <div className="flex h-screen w-full bg-gray-50 dark:bg-[#111216] overflow-hidden text-left">
      <Sidebar
        client={client}
        shell={shell}
        hasNewCardDraft={hasAnyDraft}
        practiceActivity={practiceActivity}
        onPreviewCard={setQuickPreviewCard}
      />
      <main
        className="flex-1 overflow-hidden flex flex-col relative bg-white dark:bg-[#16171d]"
        data-view={shell.activeView}
      >
        <div
          ref={scrollContainerRef}
          onScroll={(event) => {
            setScrollTop(shell.activeView, event.currentTarget.scrollTop);
          }}
          className="flex-1 pt-12 pb-8 pl-8 pr-6 overflow-y-auto flex flex-col relative"
        >
          {renderPage !== undefined ? (
            renderPage(pageProps)
          ) : (
            <section aria-label={TITLES[shell.activeView]} className="space-y-3">
              <h1 className="text-2xl font-bold text-gray-900 dark:text-gray-100 m-0">
                {TITLES[shell.activeView]}
              </h1>
              {shell.stats !== null ? (
                <p className="text-sm text-gray-500 dark:text-gray-400">
                  Total cards: {shell.stats.totalCards}
                </p>
              ) : null}
            </section>
          )}
        </div>
        {shell.settingsOpen ? <SettingsPane {...props} /> : null}
        {quickPreviewCard !== null ? (
          <CardPreviewModal
            client={client}
            card={quickPreviewCard}
            onClose={() => {
              setQuickPreviewCard(null);
            }}
            onReportResult={shell.reportResult}
          />
        ) : null}
      </main>
    </div>
  );
}

export function Dashboard(props: DashboardProps): ReactElement {
  return (
    <NewCardDraftsProvider>
      <WorkspaceStateProvider>
        <DashboardBody {...props} />
      </WorkspaceStateProvider>
    </NewCardDraftsProvider>
  );
}
