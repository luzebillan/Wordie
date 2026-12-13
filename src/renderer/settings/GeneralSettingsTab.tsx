import { AlertTriangle, Check, RefreshCw } from 'lucide-react';
import {
  useEffect,
  useState,
  type ChangeEvent,
  type ReactElement,
  type SyntheticEvent,
} from 'react';
import type { AppSettings } from '../../shared/contracts/settings';
import {
  parseTheme,
  saveSettingsPatch,
  THEME_COLOR_OPTIONS,
  THEME_OPTIONS,
  type SettingsTabBaseProps,
} from './constants';
import { NumberField, SelectRow, ToggleRow } from './GeneralSettingsFields';
import {
  SETTINGS_ALERT_CLS,
  SETTINGS_CARD_CLS,
  SETTINGS_PRIMARY_BTN_CLS,
  SETTINGS_SECONDARY_BTN_CLS,
  SETTINGS_SECTION_HEADER_CLS,
} from './settingsStyles';

type GeneralDraft = Pick<
  AppSettings,
  'skipSplashScreen' | 'theme' | 'themeColor' | 'autoDownloadUpdates'
> &
  Readonly<{ semanticMatchDistance: string; rewriteDivider: string }>;
type StrKey = 'themeColor' | 'semanticMatchDistance' | 'rewriteDivider';
type BoolKey = 'skipSplashScreen' | 'autoDownloadUpdates';

const toDraft = (s: AppSettings): GeneralDraft => ({
  skipSplashScreen: s.skipSplashScreen,
  theme: s.theme,
  themeColor: s.themeColor,
  autoDownloadUpdates: s.autoDownloadUpdates,
  semanticMatchDistance: String(s.semanticMatchDistance),
  rewriteDivider: String(s.rewriteDivider),
});

function validateGeneral(d: GeneralDraft): Partial<AppSettings> | string {
  const dist = Number(d.semanticMatchDistance);
  if (!Number.isFinite(dist) || dist < 0.1 || dist > 2.0) {
    return 'Semantic match distance must be between 0.1 and 2.0.';
  }
  const div = Number(d.rewriteDivider);
  if (!Number.isInteger(div) || div < 5 || div > 30) {
    return 'Rewrite divider must be a whole number between 5 and 30.';
  }
  const themeColor = d.themeColor.trim();
  if (themeColor.length === 0) return 'Accent color is required.';
  return { ...d, themeColor, semanticMatchDistance: dist, rewriteDivider: div };
}

function useGeneralForm(props: SettingsTabBaseProps) {
  const [draft, setDraft] = useState<GeneralDraft>(() => toDraft(props.settings));
  const [saving, setSaving] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  useEffect(() => {
    setDraft(toDraft(props.settings));
  }, [props.settings]);

  const bindBool = (k: BoolKey) => (e: ChangeEvent<HTMLInputElement>) => {
    setDraft((p) => ({ ...p, [k]: e.target.checked }));
  };
  const bindStr = (k: StrKey) => (e: ChangeEvent<HTMLInputElement>) => {
    setDraft((p) => ({ ...p, [k]: e.target.value }));
  };
  const onTheme = (raw: string) => {
    const next = parseTheme(raw);
    if (next !== null) setDraft((p) => ({ ...p, theme: next }));
  };
  const onThemeColor = (themeColor: string) => {
    setDraft((p) => ({ ...p, themeColor }));
  };
  const onSubmit = (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saving) return;
    const validated = validateGeneral(draft);
    if (typeof validated === 'string') {
      setErrorText(validated);
      return;
    }
    setSaving(true);
    setErrorText(null);
    void saveSettingsPatch(props, validated, 'General settings saved.').then((err) => {
      setSaving(false);
      setErrorText(err);
    });
  };
  return { draft, saving, errorText, bindBool, bindStr, onTheme, onThemeColor, onSubmit };
}

function AppearanceSection({
  f,
}: Readonly<{ f: ReturnType<typeof useGeneralForm> }>): ReactElement {
  const colors = THEME_COLOR_OPTIONS.some(([v]) => v === f.draft.themeColor)
    ? THEME_COLOR_OPTIONS
    : [...THEME_COLOR_OPTIONS, [f.draft.themeColor, f.draft.themeColor] as const];

  return (
    <section className={SETTINGS_CARD_CLS}>
      <div className={SETTINGS_SECTION_HEADER_CLS}>
        <span className="w-2 h-2 rounded-full bg-purple-500" aria-hidden="true" />
        <span>Appearance</span>
      </div>
      <SelectRow
        label="Theme"
        description="Light, dark, or system preference."
        value={f.draft.theme}
        options={THEME_OPTIONS}
        onChange={f.onTheme}
      />
      <SelectRow
        label="Accent color"
        description="Monochrome minimal palette or colorful accents."
        value={f.draft.themeColor}
        options={colors}
        onChange={f.onThemeColor}
        bordered
      />
    </section>
  );
}

function AlgorithmSection({ f }: Readonly<{ f: ReturnType<typeof useGeneralForm> }>): ReactElement {
  return (
    <section className={SETTINGS_CARD_CLS}>
      <div className={SETTINGS_SECTION_HEADER_CLS}>
        <span className="w-2 h-2 rounded-full bg-blue-500" aria-hidden="true" />
        <span>Algorithm Parameters</span>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <NumberField
          label="Semantic match distance (0.1 - 2.0)"
          hint="Strictness for fuzzy vector matching (default 1.4)."
          value={f.draft.semanticMatchDistance}
          step="0.1"
          min="0.1"
          max="2.0"
          onChange={f.bindStr('semanticMatchDistance')}
        />
        <NumberField
          label="Rewrite divider (5 - 30)"
          hint="Controls Practice rewrite candidate budget (default 20)."
          value={f.draft.rewriteDivider}
          step="1"
          min="5"
          max="30"
          onChange={f.bindStr('rewriteDivider')}
        />
      </div>
    </section>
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

export function GeneralSettingsTab(props: SettingsTabBaseProps): ReactElement {
  const f = useGeneralForm(props);
  return (
    <form className="space-y-5" noValidate onSubmit={f.onSubmit}>
      {f.errorText !== null ? (
        <div className={SETTINGS_ALERT_CLS} role="alert">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{f.errorText}</span>
        </div>
      ) : null}
      <AppearanceSection f={f} />
      <section className={SETTINGS_CARD_CLS}>
        <div className={SETTINGS_SECTION_HEADER_CLS}>
          <span className="w-2 h-2 rounded-full bg-emerald-500" aria-hidden="true" />
          <span>Startup &amp; Updates</span>
        </div>
        <ToggleRow
          label="Skip startup splash screen"
          description="Go straight to the workspace without showing the daily welcome screen."
          checked={f.draft.skipSplashScreen}
          onChange={f.bindBool('skipSplashScreen')}
        />
        <div className="pt-3 border-t border-gray-200/60 dark:border-gray-800/80">
          <ToggleRow
            label="Automatically download updates"
            description="Download new Wordie releases in the background when available."
            checked={f.draft.autoDownloadUpdates}
            onChange={f.bindBool('autoDownloadUpdates')}
          />
        </div>
        <ManualUpdateRow {...props} />
      </section>
      <AlgorithmSection f={f} />
      <div className="flex justify-end pt-1">
        <button type="submit" className={SETTINGS_PRIMARY_BTN_CLS} disabled={f.saving}>
          <Check className="w-3.5 h-3.5" aria-hidden="true" />
          <span>{f.saving ? 'Saving...' : 'Save General Settings'}</span>
        </button>
      </div>
    </form>
  );
}
