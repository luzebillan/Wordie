import { useCallback, useEffect, useMemo, useState, type ReactElement } from 'react';
import { createIpcClient, type IpcClient } from './boundary/ipc-client';
import { Titlebar } from './components/Titlebar';
import { ToastBanner } from './components/ToastBanner';
import { Dashboard } from './pages/Dashboard';
import { SplashScreen } from './pages/SplashScreen';
import { StartupUpgradeScreen } from './pages/StartupUpgradeScreen';
import type { PageSlotProps, SettingsSlotProps } from './shell/types';
import { useAppShell } from './shell/useAppShell';

type StartupMode = 'normal' | 'upgrade-v2';

type AppProps = Readonly<{
  client?: IpcClient;
  now?: () => Date;
  startupMode?: StartupMode;
  renderPage?: (props: PageSlotProps) => ReactElement;
  renderSettings?: (props: SettingsSlotProps) => ReactElement;
}>;

function resolveInitialStartupMode(propMode?: StartupMode): StartupMode {
  if (propMode !== undefined) return propMode;
  const param = new URLSearchParams(window.location.search).get('startup');
  return param === 'upgrade-v2' ? 'upgrade-v2' : 'normal';
}

function useDocumentThemeSync(theme: 'system' | 'light' | 'dark', themeColor: string): void {
  useEffect(() => {
    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = (): void => {
      const isDark = theme === 'dark' || (theme === 'system' && mediaQuery.matches);
      document.documentElement.classList.toggle('dark', isDark);
      document.documentElement.dataset['accent'] = themeColor;
      document.documentElement.classList.toggle('monochrome', themeColor === 'monochrome');
    };
    apply();
    mediaQuery.addEventListener('change', apply);
    return () => {
      mediaQuery.removeEventListener('change', apply);
    };
  }, [theme, themeColor]);
}

function AppWorkspace({
  client,
  now,
  renderPage,
  renderSettings,
}: Readonly<{
  client: IpcClient;
  now?: () => Date;
  renderPage?: (props: PageSlotProps) => ReactElement;
  renderSettings?: (props: SettingsSlotProps) => ReactElement;
}>): ReactElement {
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
        updater={shell.updater}
        onWindowAction={(action) => {
          void shell.handleWindowAction(action);
        }}
        onUpdaterAction={(action) => {
          void shell.handleUpdaterAction(action);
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

function UpgradeShell({
  client,
  onComplete,
}: Readonly<{ client: IpcClient; onComplete: () => void }>): ReactElement {
  const [isMaximized, setIsMaximized] = useState(false);
  useDocumentThemeSync('system', 'monochrome');

  useEffect(
    () =>
      client.onWindowMaximized((ev) => {
        setIsMaximized(ev.isMaximized);
      }),
    [client],
  );

  return (
    <div
      className="app-shell h-screen w-full overflow-hidden bg-white dark:bg-[#16171d] text-gray-900 dark:text-gray-100 flex flex-col"
      data-testid="app-shell"
    >
      <Titlebar
        isMaximized={isMaximized}
        onWindowAction={(action) => {
          void client.invoke('window-control', { action }).then((res) => {
            if (res.ok) setIsMaximized(res.value.isMaximized);
          });
        }}
      />
      <StartupUpgradeScreen client={client} onComplete={onComplete} />
    </div>
  );
}

function usePreventWindowFileDrop(): void {
  useEffect(() => {
    const prevent = (event: DragEvent): void => {
      if (event.dataTransfer?.types.includes('Files') !== true) return;
      if (!event.defaultPrevented) {
        event.preventDefault();
        if (event.type === 'dragover') {
          event.dataTransfer.dropEffect = 'none';
        }
      }
    };
    window.addEventListener('dragover', prevent);
    window.addEventListener('drop', prevent);
    return () => {
      window.removeEventListener('dragover', prevent);
      window.removeEventListener('drop', prevent);
    };
  }, []);
}

export function App({
  client: clientProp,
  now,
  startupMode,
  renderPage,
  renderSettings,
}: AppProps): ReactElement {
  usePreventWindowFileDrop();
  const client = useMemo(() => clientProp ?? createIpcClient(), [clientProp]);
  const [upgrading, setUpgrading] = useState(
    () => resolveInitialStartupMode(startupMode) === 'upgrade-v2',
  );
  const handleComplete = useCallback(() => {
    setUpgrading(false);
  }, []);

  if (upgrading) {
    return <UpgradeShell client={client} onComplete={handleComplete} />;
  }
  return (
    <AppWorkspace
      client={client}
      {...(now !== undefined ? { now } : {})}
      {...(renderPage !== undefined ? { renderPage } : {})}
      {...(renderSettings !== undefined ? { renderSettings } : {})}
    />
  );
}
