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
  const bindStr = (k: StrKey) => (e: ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    setDraft((p) => ({ ...p, [k]: e.target.value }));
  };
  const onTheme = (e: ChangeEvent<HTMLSelectElement>) => {
    const next = parseTheme(e.target.value);
    if (next !== null) setDraft((p) => ({ ...p, theme: next }));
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
  return { draft, saving, errorText, bindBool, bindStr, onTheme, onSubmit };
}

function GeneralGrid({ f }: Readonly<{ f: ReturnType<typeof useGeneralForm> }>): ReactElement {
  const colors = THEME_COLOR_OPTIONS.some(([v]) => v === f.draft.themeColor)
    ? THEME_COLOR_OPTIONS
    : [...THEME_COLOR_OPTIONS, [f.draft.themeColor, f.draft.themeColor] as const];
  return (
    <div className="settings-grid">
      <label>
        Theme
        <select value={f.draft.theme} onChange={f.onTheme}>
          {THEME_OPTIONS.map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
      </label>
      <label>
        Accent color
        <select value={f.draft.themeColor} onChange={f.bindStr('themeColor')}>
          {colors.map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
      </label>
      <label>
        Semantic match distance (0.1 - 2.0)
        <input
          type="number"
          step="0.1"
          min="0.1"
          max="2.0"
          value={f.draft.semanticMatchDistance}
          onChange={f.bindStr('semanticMatchDistance')}
        />
      </label>
      <label>
        Rewrite divider (5 - 30)
        <input
          type="number"
          step="1"
          min="5"
          max="30"
          value={f.draft.rewriteDivider}
          onChange={f.bindStr('rewriteDivider')}
        />
      </label>
    </div>
  );
}

export function GeneralSettingsTab(props: SettingsTabBaseProps): ReactElement {
  const f = useGeneralForm(props);
  return (
    <form className="modal-form settings-form" noValidate onSubmit={f.onSubmit}>
      {f.errorText !== null ? (
        <div className="modal-alert" role="alert">
          {f.errorText}
        </div>
      ) : null}
      <label className="settings-checkbox">
        <input
          type="checkbox"
          checked={f.draft.skipSplashScreen}
          onChange={f.bindBool('skipSplashScreen')}
        />
        Skip startup splash screen
      </label>
      <label className="settings-checkbox">
        <input
          type="checkbox"
          checked={f.draft.autoDownloadUpdates}
          onChange={f.bindBool('autoDownloadUpdates')}
        />
        Automatically download updates
      </label>
      <GeneralGrid f={f} />
      <div className="modal-actions">
        <button type="submit" className="btn-primary" disabled={f.saving}>
          {f.saving ? 'Saving...' : 'Save General Settings'}
        </button>
      </div>
    </form>
  );
}
