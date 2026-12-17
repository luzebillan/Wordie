import { RefreshCw } from 'lucide-react';
import { useState, useEffect, type ReactElement } from 'react';
import {
  parseTheme,
  saveSettingsPatch,
  THEME_COLOR_OPTIONS,
  THEME_OPTIONS,
  type SettingsTabBaseProps,
} from './constants';
import { SelectRow, ToggleRow } from './GeneralSettingsFields';
import {
  SETTINGS_CARD_CLS,
  SETTINGS_SECTION_HEADER_CLS,
  SETTINGS_SECONDARY_BTN_CLS,
} from './settingsStyles';

export function GeneralSettingsTab(props: SettingsTabBaseProps): ReactElement {
  const { settings } = props;
  const colors = THEME_COLOR_OPTIONS.some(([v]) => v === settings.themeColor)
    ? THEME_COLOR_OPTIONS
    : [...THEME_COLOR_OPTIONS, [settings.themeColor, settings.themeColor] as const];
  return (
    <div className="space-y-5">
      <section className={SETTINGS_CARD_CLS}>
        <h3 className={SETTINGS_SECTION_HEADER_CLS}>Appearance</h3>
        <SelectRow
          label="Theme"
          description="Light, dark, or system preference."
          value={settings.theme}
          options={THEME_OPTIONS}
          onChange={(raw) => {
            const theme = parseTheme(raw);
            if (theme !== null) void saveSettingsPatch(props, { theme }, 'Theme saved.');
          }}
        />
        <SelectRow
          label="Accent color"
          description="Choose the accent for controls and navigation."
          value={settings.themeColor}
          options={colors}
          onChange={(themeColor) => {
            void saveSettingsPatch(props, { themeColor }, 'Accent saved.');
          }}
          bordered
        />
      </section>
      <section className={SETTINGS_CARD_CLS}>
        <h3 className={SETTINGS_SECTION_HEADER_CLS}>Startup</h3>
        <ToggleRow
          label="Skip startup splash screen"
          description="Go straight to the workspace without showing the daily welcome screen."
          checked={settings.skipSplashScreen}
          onChange={(e) => {
            void saveSettingsPatch(
              props,
              { skipSplashScreen: e.target.checked },
              'Startup preference saved.',
            );
          }}
        />
      </section>
    </div>
  );
}

function ManualUpdateRow(props: SettingsTabBaseProps): ReactElement {
  const [version, setVersion] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void props.client.invoke('updater-control', { action: 'get-version' }).then((res) => {
      if (!cancelled && res.ok) setVersion(res.value.version);
    });
    return () => {
      cancelled = true;
    };
  }, [props.client]);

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
    <div className="pt-3 border-t border-gray-200/60 dark:border-gray-800/80 flex items-center justify-between gap-4">
      <div className="min-w-0">
        <div className="text-sm font-medium text-gray-800 dark:text-gray-200">
          Application updates
        </div>
        <div className="text-xs text-gray-500 dark:text-gray-400">
          {version !== null
            ? `Current version: v${version}. Checks automatically on startup.`
            : 'Checks automatically on startup.'}
        </div>
      </div>
      <button
        type="button"
        onClick={onCheck}
        disabled={checking}
        className={SETTINGS_SECONDARY_BTN_CLS}
      >
        <RefreshCw className={`w-3.5 h-3.5 ${checking ? 'animate-spin' : ''}`} aria-hidden="true" />
        <span>{checking ? 'Checking...' : 'Check for Updates'}</span>
      </button>
    </div>
  );
}

export function AboutSettingsTab(props: SettingsTabBaseProps): ReactElement {
  return (
    <div className="space-y-5">
      <section className={SETTINGS_CARD_CLS}>
        <h3 className="text-lg font-bold">Wordie</h3>
        <ManualUpdateRow {...props} />
        <ToggleRow
          label="Automatically download updates"
          description="Download new Wordie releases in the background when available."
          checked={props.settings.autoDownloadUpdates}
          onChange={(e) => {
            void saveSettingsPatch(
              props,
              { autoDownloadUpdates: e.target.checked },
              'Update preference saved.',
            );
          }}
        />
      </section>
      <section className={SETTINGS_CARD_CLS}>
        <h3 className={SETTINGS_SECTION_HEADER_CLS}>Diagnostics</h3>
        <div className="flex items-center justify-between gap-4 pb-3">
          <p className="text-xs text-gray-500 dark:text-gray-400">
            Startup, update and error logs stay on this device. Up to 5 files, 2 MB each.
          </p>
          <button
            type="button"
            className={SETTINGS_SECONDARY_BTN_CLS}
            onClick={() => {
              void props.client.invoke('open-logs').then((res) => {
                props.onReportResult(res);
              });
            }}
          >
            Open Logs Folder
          </button>
        </div>
      </section>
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
