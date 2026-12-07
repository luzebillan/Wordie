import { useEffect, useMemo, type ReactElement } from 'react';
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

function useDocumentThemeSync(theme: 'system' | 'light' | 'dark', themeColor: string): void {
  useEffect(() => {
    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = (): void => {
      const isDark = theme === 'dark' || (theme === 'system' && mediaQuery.matches);
      document.documentElement.classList.toggle('dark', isDark);
      document.documentElement.classList.toggle('monochrome', themeColor === 'monochrome');
    };
    apply();
    mediaQuery.addEventListener('change', apply);
    return () => {
      mediaQuery.removeEventListener('change', apply);
    };
  }, [theme, themeColor]);
}

export function App({
  client: clientProp,
  now,
  renderPage,
  renderSettings,
}: AppProps): ReactElement {
  const client = useMemo(() => clientProp ?? createIpcClient(), [clientProp]);
  const bootDate = useMemo(() => (now !== undefined ? now() : new Date()), [now]);
  const shell = useAppShell(client);
  const theme = shell.settings !== null ? shell.settings.theme : 'system';
  const themeColor = shell.settings !== null ? shell.settings.themeColor : 'monochrome';

  useDocumentThemeSync(theme, themeColor);

  return (
    <div
      className="app-shell h-screen w-full overflow-hidden bg-white dark:bg-[#16171d] text-gray-900 dark:text-gray-100 flex flex-col"
      data-testid="app-shell"
      data-theme={theme}
      data-theme-color={themeColor}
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
        <main
          className="flex-1 flex items-center justify-center bg-white dark:bg-[#16171d] text-sm text-gray-400 dark:text-gray-500"
          role="status"
        >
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
