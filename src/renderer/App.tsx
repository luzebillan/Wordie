import { useMemo, type ReactElement } from 'react';
import { createIpcClient, type IpcClient } from './boundary/ipc-client';
import { Titlebar } from './components/Titlebar';
import { ToastBanner } from './components/ToastBanner';
import { Dashboard } from './pages/Dashboard';
import { SplashScreen } from './pages/SplashScreen';
import type { PageSlotProps, SettingsSlotProps } from './shell/types';
import { useAppShell } from './shell/useAppShell';

type AppProps = Readonly<{
  client?: IpcClient;
  now?: () => Date;
  renderPage?: (props: PageSlotProps) => ReactElement;
  renderSettings?: (props: SettingsSlotProps) => ReactElement;
}>;

export function App({
  client: clientProp,
  now,
  renderPage,
  renderSettings,
}: AppProps): ReactElement {
  const client = useMemo(() => clientProp ?? createIpcClient(), [clientProp]);
  const bootDate = useMemo(() => (now !== undefined ? now() : new Date()), [now]);
  const shell = useAppShell(client);

  return (
    <div
      className="app-shell"
      data-testid="app-shell"
      data-theme={shell.settings !== null ? shell.settings.theme : 'system'}
      data-theme-color={shell.settings !== null ? shell.settings.themeColor : 'monochrome'}
    >
      <Titlebar
        isMaximized={shell.isMaximized}
        onWindowAction={(action) => {
          void shell.handleWindowAction(action);
        }}
        onCheckUpdates={() => {
          void shell.handleUpdaterAction('check');
        }}
      />
      <ToastBanner shell={shell} />
      {!shell.bootReady ? (
        <main className="app-loading" role="status">
          Starting Wordie...
        </main>
      ) : shell.showSplash ? (
        <SplashScreen stats={shell.stats} now={bootDate} onContinue={shell.dismissSplash} />
      ) : (
        <Dashboard
          client={client}
          shell={shell}
          renderPage={renderPage}
          renderSettings={renderSettings}
        />
      )}
    </div>
  );
}
