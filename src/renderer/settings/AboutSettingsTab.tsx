import { Check, Copy, Download, FolderOpen, RefreshCw } from 'lucide-react';
import { useEffect, useState, type ReactElement } from 'react';
import type { AppInfo } from '../../shared/contracts/ipc';
import wordieLogo from '../assets/icon.png';
import { copyTextToClipboard } from '../boundary/ipc-client/clipboard';
import type { UpdaterBarState } from '../shell/types';
import { saveSettingsPatch, type SettingsTabBaseProps } from './constants';
import { ToggleRow } from './GeneralSettingsFields';
import {
  SETTINGS_CARD_CLS,
  SETTINGS_PRIMARY_BTN_CLS,
  SETTINGS_SECONDARY_BTN_CLS,
  SETTINGS_SECTION_HEADER_CLS,
} from './settingsStyles';

type UpdaterAction = 'start-download' | 'cancel-download' | 'quit-and-install';

export type AboutSettingsTabProps = SettingsTabBaseProps &
  Readonly<{
    updater?: UpdaterBarState | undefined;
    onUpdaterAction?: ((action: UpdaterAction) => void) | undefined;
  }>;

const PLATFORM_LABELS: Readonly<Record<string, string>> = {
  win32: 'Windows',
  darwin: 'macOS',
  linux: 'Linux',
};

function formatPlatform(platform: string, arch: string): string {
  const label = PLATFORM_LABELS[platform] ?? platform;
  return `${label} (${arch})`;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${String(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function shortModelName(modelId: string): string {
  const slash = modelId.lastIndexOf('/');
  return slash >= 0 ? modelId.slice(slash + 1) : modelId;
}

function formatSystemInfo(info: AppInfo): string {
  const mode = info.isPackaged ? 'packaged' : 'dev';
  return [
    `Wordie: v${info.appVersion} (${mode})`,
    `Platform: ${formatPlatform(info.platform, info.arch)}`,
    `Electron: ${info.versions.electron}`,
    `Chromium: ${info.versions.chrome}`,
    `Node.js: ${info.versions.node}`,
    `Database: SQLite schema v${String(info.dataVersion)}`,
    `Embeddings: ${info.embedderModel}`,
  ].join('\n');
}

function useAppInfo(client: SettingsTabBaseProps['client']): AppInfo | null {
  const [info, setInfo] = useState<AppInfo | null>(null);
  useEffect(() => {
    let cancelled = false;
    void client.invoke('get-app-info').then((res) => {
      if (!cancelled && res.ok) setInfo(res.value);
    });
    return () => {
      cancelled = true;
    };
  }, [client]);
  return info;
}

function IdentityCard({
  info,
  onNotify,
}: Readonly<{
  info: AppInfo | null;
  onNotify: SettingsTabBaseProps['onNotify'];
}>): ReactElement {
  const [copied, setCopied] = useState(false);

  const onCopy = (): void => {
    if (info === null) return;
    void copyTextToClipboard(formatSystemInfo(info)).then((ok) => {
      if (!ok) {
        onNotify('error', 'Could not copy system info to clipboard.');
        return;
      }
      setCopied(true);
      onNotify('info', 'System info copied to clipboard.');
      window.setTimeout(() => {
        setCopied(false);
      }, 2000);
    });
  };

  return (
    <section className={SETTINGS_CARD_CLS} data-testid="about-identity-card">
      <div className="flex items-center justify-between gap-4">
        <div className="flex items-center gap-3.5 min-w-0">
          <img
            src={wordieLogo}
            alt="Wordie"
            className="w-11 h-11 rounded-xl shrink-0 shadow-xs border border-gray-200/80 dark:border-gray-700/60"
          />
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-lg font-bold text-gray-900 dark:text-white m-0">Wordie</h3>
              {info !== null ? (
                <span
                  data-testid="about-version-badge"
                  className="font-mono text-xs font-semibold px-2 py-0.5 rounded-md bg-purple-100 dark:bg-purple-900/40 text-purple-700 dark:text-purple-300 monochrome:bg-gray-200 monochrome:text-gray-800 dark:monochrome:bg-gray-800 dark:monochrome:text-gray-200"
                >
                  v{info.appVersion}
                </span>
              ) : null}
              {info !== null && !info.isPackaged ? (
                <span className="text-[10px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-300">
                  Dev
                </span>
              ) : null}
            </div>
            <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5 m-0">
              Personal offline-first vocabulary &amp; writing studio
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onCopy}
          disabled={info === null}
          className={`${SETTINGS_SECONDARY_BTN_CLS} shrink-0`}
        >
          {copied ? (
            <Check
              className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400"
              aria-hidden="true"
            />
          ) : (
            <Copy className="w-3.5 h-3.5" aria-hidden="true" />
          )}
          <span>{copied ? 'Copied' : 'Copy System Info'}</span>
        </button>
      </div>
    </section>
  );
}

function ActiveUpdateRow({
  updater,
  onUpdaterAction,
}: Readonly<{
  updater: Exclude<UpdaterBarState, { status: 'idle' }>;
  onUpdaterAction?: ((action: UpdaterAction) => void) | undefined;
}>): ReactElement {
  if (updater.status === 'available') {
    return (
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0">
          <div className="text-sm font-medium text-gray-800 dark:text-gray-200">
            Wordie v{updater.version} is available
          </div>
          <div className="text-xs text-gray-500 dark:text-gray-400">
            Ready to download in the background.
          </div>
        </div>
        <button
          type="button"
          onClick={() => {
            onUpdaterAction?.('start-download');
          }}
          className={`${SETTINGS_PRIMARY_BTN_CLS} shrink-0`}
        >
          <Download className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Download Update</span>
        </button>
      </div>
    );
  }
  if (updater.status === 'downloading') {
    return (
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="text-sm font-medium text-gray-800 dark:text-gray-200">
            Downloading update ({String(updater.percent)}%)
          </div>
          <progress
            max={100}
            value={updater.percent}
            aria-label="Update download progress"
            className="w-full max-w-xs h-1.5 rounded-full overflow-hidden accent-purple-600 dark:accent-purple-400"
          />
        </div>
        <button
          type="button"
          onClick={() => {
            onUpdaterAction?.('cancel-download');
          }}
          className={`${SETTINGS_SECONDARY_BTN_CLS} shrink-0`}
        >
          Cancel
        </button>
      </div>
    );
  }
  return (
    <div className="flex items-center justify-between gap-4">
      <div className="min-w-0">
        <div className="text-sm font-medium text-gray-800 dark:text-gray-200">
          Wordie v{updater.version} ready to install
        </div>
        <div className="text-xs text-gray-500 dark:text-gray-400">
          Restart Wordie to finish applying the update.
        </div>
      </div>
      <button
        type="button"
        onClick={() => {
          onUpdaterAction?.('quit-and-install');
        }}
        className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs transition-colors cursor-pointer shrink-0"
      >
        <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
        <span>Restart &amp; Update</span>
      </button>
    </div>
  );
}

function UpdateStatusRow(
  props: AboutSettingsTabProps & Readonly<{ version: string | null }>,
): ReactElement {
  const [checking, setChecking] = useState(false);
  const updater = props.updater ?? { status: 'idle' as const };

  if (updater.status !== 'idle') {
    return <ActiveUpdateRow updater={updater} onUpdaterAction={props.onUpdaterAction} />;
  }

  const onCheck = (): void => {
    if (checking) return;
    setChecking(true);
    void props.client
      .invoke('updater-control', { action: 'check' })
      .then((res) => {
        props.onReportResult(res);
        if (!res.ok) return;
        if (res.value.updateAvailable === false) {
          props.onNotify('info', `Wordie v${res.value.version} is up to date.`);
        }
      })
      .finally(() => {
        setChecking(false);
      });
  };

  return (
    <div className="flex items-center justify-between gap-4">
      <div className="min-w-0">
        <div className="text-sm font-medium text-gray-800 dark:text-gray-200">
          Application updates
        </div>
        <div className="text-xs text-gray-500 dark:text-gray-400">
          {props.version !== null
            ? `Current version: v${props.version}. Checks automatically on startup.`
            : 'Checks automatically on startup.'}
        </div>
      </div>
      <button
        type="button"
        onClick={onCheck}
        disabled={checking}
        className={`${SETTINGS_SECONDARY_BTN_CLS} shrink-0`}
      >
        <RefreshCw className={`w-3.5 h-3.5 ${checking ? 'animate-spin' : ''}`} aria-hidden="true" />
        <span>{checking ? 'Checking...' : 'Check for Updates'}</span>
      </button>
    </div>
  );
}

function EnvironmentCard({ info }: Readonly<{ info: AppInfo | null }>): ReactElement | null {
  if (info === null) return null;
  const rows: ReadonlyArray<readonly [string, string, string?]> = [
    ['Version', `v${info.appVersion}${info.isPackaged ? '' : ' (dev)'}`],
    ['Platform', formatPlatform(info.platform, info.arch)],
    ['Electron / Node', `${info.versions.electron} · Node ${info.versions.node}`],
    ['Chromium', info.versions.chrome],
    ['Database', `SQLite · Schema v${String(info.dataVersion)}`],
    ['Embeddings', shortModelName(info.embedderModel), info.embedderModel],
  ];

  return (
    <section className={SETTINGS_CARD_CLS} data-testid="about-environment-card">
      <h3 className={SETTINGS_SECTION_HEADER_CLS}>Environment</h3>
      <dl className="grid grid-cols-2 gap-x-6 gap-y-2.5 m-0">
        {rows.map(([label, value, tooltip]) => (
          <div key={label} className="min-w-0">
            <dt className="text-[11px] font-medium text-gray-500 dark:text-gray-400">{label}</dt>
            <dd
              title={tooltip}
              className="text-xs font-mono text-gray-800 dark:text-gray-200 truncate m-0 mt-0.5"
            >
              {value}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function DiagnosticsCard({
  info,
  client,
  onReportResult,
}: Readonly<{
  info: AppInfo | null;
  client: SettingsTabBaseProps['client'];
  onReportResult: SettingsTabBaseProps['onReportResult'];
}>): ReactElement {
  const logs = info?.logs;
  const summary =
    logs === undefined
      ? 'Daily local logs stay on this device.'
      : logs.fileCount === 0
        ? `No log files yet · Retained ${String(logs.retentionDays)} days`
        : `${String(logs.fileCount)} ${logs.fileCount === 1 ? 'file' : 'files'} · ${formatBytes(logs.totalBytes)} · Retained ${String(logs.retentionDays)} days`;

  return (
    <section className={SETTINGS_CARD_CLS} data-testid="about-diagnostics-card">
      <h3 className={SETTINGS_SECTION_HEADER_CLS}>Diagnostics</h3>
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0 space-y-0.5">
          <div className="text-sm font-medium text-gray-800 dark:text-gray-200">
            Local diagnostic logs
          </div>
          <p
            className="text-xs text-gray-500 dark:text-gray-400 m-0"
            data-testid="about-logs-summary"
          >
            {summary}
          </p>
          <p className="text-[11px] text-gray-400 dark:text-gray-500 m-0">
            Daily JSONL files stay on this device. Prompts, cards, API keys, and paths are excluded.
          </p>
        </div>
        <button
          type="button"
          className={`${SETTINGS_SECONDARY_BTN_CLS} shrink-0`}
          onClick={() => {
            void client.invoke('open-logs').then((res) => {
              onReportResult(res);
            });
          }}
        >
          <FolderOpen className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Open Logs Folder</span>
        </button>
      </div>
    </section>
  );
}

export function AboutSettingsTab(props: AboutSettingsTabProps): ReactElement {
  const info = useAppInfo(props.client);

  return (
    <div className="space-y-5">
      <IdentityCard info={info} onNotify={props.onNotify} />
      <section className={SETTINGS_CARD_CLS}>
        <h3 className={SETTINGS_SECTION_HEADER_CLS}>Updates</h3>
        <UpdateStatusRow {...props} version={info?.appVersion ?? null} />
        <ToggleRow
          label="Automatically download updates"
          description="Download new Wordie releases in the background when available."
          checked={props.settings.autoDownloadUpdates}
          bordered
          onChange={(e) => {
            void saveSettingsPatch(
              props,
              { autoDownloadUpdates: e.target.checked },
              'Update preference saved.',
            );
          }}
        />
      </section>
      <EnvironmentCard info={info} />
      <DiagnosticsCard info={info} client={props.client} onReportResult={props.onReportResult} />
      <section className={SETTINGS_CARD_CLS}>
        <ToggleRow
          label="Developer Mode"
          description="Show retrieval settings and diagnostics. Saved limits still apply when hidden."
          checked={props.settings.developerMode}
          onChange={(e) => {
            void saveSettingsPatch(
              props,
              { developerMode: e.target.checked },
              'Developer mode updated.',
            );
          }}
        />
      </section>
    </div>
  );
}
