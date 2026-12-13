import { AlertTriangle, Check } from 'lucide-react';
import {
  useEffect,
  useId,
  useState,
  type ChangeEvent,
  type ReactElement,
  type SyntheticEvent,
} from 'react';
import type { AppSettings } from '../../shared/contracts/settings';
import { saveSettingsPatch, type SettingsTabBaseProps } from './constants';
import {
  SETTINGS_ACCENT_BTN_CLS,
  SETTINGS_ALERT_CLS,
  SETTINGS_CARD_CLS,
  SETTINGS_INPUT_CLS,
  SETTINGS_LABEL_CLS,
  SETTINGS_MONO_INPUT_CLS,
  SETTINGS_PRIMARY_BTN_CLS,
  SETTINGS_SECTION_HEADER_CLS,
} from './settingsStyles';

type ApiDraft = Pick<
  AppSettings,
  'sketchEngineUrl' | 'sketchEngineKey' | 'aiUrl' | 'aiKey' | 'aiModel'
>;
type ApiBusy = 'save' | 'sketch' | 'ai' | null;
type Outcome = Readonly<{ ok: true; status: string } | { ok: false; error: string }>;
type FieldDef = readonly [keyof ApiDraft, string, 'text' | 'password', string, boolean];

const SKETCH_FIELDS: readonly FieldDef[] = [
  ['sketchEngineUrl', 'Sketch Engine URL', 'text', 'https://api.sketchengine.eu/...', true],
  ['sketchEngineKey', 'Sketch Engine API Key', 'password', 'Enter Sketch Engine API key', false],
];
const AI_FIELDS: readonly FieldDef[] = [
  ['aiUrl', 'AI API Base URL', 'text', 'https://api.openai.com/v1', true],
  ['aiKey', 'AI API Key', 'password', 'sk-...', false],
  ['aiModel', 'AI Model', 'text', 'gemini-3.8-flash', true],
];
const toDraft = (s: AppSettings): ApiDraft => ({
  sketchEngineUrl: s.sketchEngineUrl,
  sketchEngineKey: s.sketchEngineKey,
  aiUrl: s.aiUrl,
  aiKey: s.aiKey,
  aiModel: s.aiModel,
});

async function runApiCheck(
  kind: 'sketch' | 'ai',
  props: SettingsTabBaseProps,
  d: ApiDraft,
): Promise<Outcome> {
  if (kind === 'sketch') {
    const [url, apiKey] = [d.sketchEngineUrl.trim(), d.sketchEngineKey.trim()];
    if (url.length === 0 || apiKey.length === 0) {
      return { ok: false, error: 'Sketch Engine URL and API key are required.' };
    }
    const res = await props.client.invoke('validate-sketch-engine', { url, apiKey });
    props.onReportResult(res);
    if (!res.ok) return { ok: false, error: `[${res.error.code}] ${res.error.message}` };
    const err = await saveSettingsPatch(
      props,
      {
        sketchEngineUrl: url,
        sketchEngineKey: apiKey,
        sketchEngineValidUntil: res.value.validUntil,
      },
      `Sketch Engine verified (valid until ${res.value.validUntil}).`,
    );
    return err !== null
      ? { ok: false, error: err }
      : { ok: true, status: `Valid until: ${res.value.validUntil}` };
  }
  const res = await props.client.invoke('validate-ai-api', {
    url: d.aiUrl.trim(),
    apiKey: d.aiKey.trim(),
    model: d.aiModel.trim(),
  });
  props.onReportResult(res);
  if (!res.ok) return { ok: false, error: `[${res.error.code}] ${res.error.message}` };
  return {
    ok: true,
    status: `Connected to ${res.value.model} (${String(res.value.latencyMs)} ms)`,
  };
}

type ApiGroupProps = Readonly<{
  legend: string;
  dotCls: string;
  fields: readonly FieldDef[];
  draft: ApiDraft;
  bind: (k: keyof ApiDraft) => (e: ChangeEvent<HTMLInputElement>) => void;
  btnLabel: string;
  disabled: boolean;
  onValidate: () => void;
  status: string | null;
  testId: string;
}>;

const STATUS_PILL_CLS =
  'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200/80 dark:border-emerald-800/60';

function ApiGroup(p: ApiGroupProps): ReactElement {
  const prefix = useId();
  return (
    <fieldset className={SETTINGS_CARD_CLS}>
      <legend className="sr-only">{p.legend}</legend>
      <div className={SETTINGS_SECTION_HEADER_CLS} aria-hidden="true">
        <span className={`w-2 h-2 rounded-full ${p.dotCls}`} />
        <span>{p.legend}</span>
      </div>
      <div className="space-y-3">
        {p.fields.map(([k, label, type, placeholder, isMono]) => (
          <div key={k}>
            <label htmlFor={`${prefix}-${k}`} className={SETTINGS_LABEL_CLS}>
              {label}
            </label>
            <input
              id={`${prefix}-${k}`}
              type={type}
              value={p.draft[k]}
              placeholder={placeholder}
              onChange={p.bind(k)}
              className={isMono ? SETTINGS_MONO_INPUT_CLS : SETTINGS_INPUT_CLS}
            />
          </div>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-3 pt-1">
        <button
          type="button"
          disabled={p.disabled}
          onClick={p.onValidate}
          className={SETTINGS_ACCENT_BTN_CLS}
        >
          {p.btnLabel}
        </button>
        {p.status !== null ? (
          <span role="status" data-testid={p.testId} className={STATUS_PILL_CLS}>
            <Check className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>{p.status}</span>
          </span>
        ) : null}
      </div>
    </fieldset>
  );
}

function useApiActions(props: SettingsTabBaseProps) {
  const [draft, setDraft] = useState<ApiDraft>(() => toDraft(props.settings));
  const [busy, setBusy] = useState<ApiBusy>(null);
  const [status, setStatus] = useState<Readonly<{ sketch: string | null; ai: string | null }>>({
    sketch: null,
    ai: null,
  });
  const [errorText, setErrorText] = useState<string | null>(null);
  useEffect(() => {
    setDraft(toDraft(props.settings));
  }, [props.settings]);

  const bind = (k: keyof ApiDraft) => (e: ChangeEvent<HTMLInputElement>) => {
    setDraft((p) => ({ ...p, [k]: e.target.value }));
  };
  const check = (kind: 'sketch' | 'ai') => () => {
    if (busy !== null) return;
    setBusy(kind);
    setErrorText(null);
    setStatus((p) => ({ ...p, [kind]: null }));
    void runApiCheck(kind, props, draft).then((out) => {
      setBusy(null);
      if (out.ok) setStatus((p) => ({ ...p, [kind]: out.status }));
      else setErrorText(out.error);
    });
  };
  const onSave = (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy !== null) return;
    setBusy('save');
    setErrorText(null);
    const patch: Partial<AppSettings> = {
      sketchEngineUrl: draft.sketchEngineUrl.trim(),
      sketchEngineKey: draft.sketchEngineKey.trim(),
      aiUrl: draft.aiUrl.trim(),
      aiKey: draft.aiKey.trim(),
      aiModel: draft.aiModel.trim(),
    };
    void saveSettingsPatch(props, patch, 'API settings saved.').then((err) => {
      setBusy(null);
      setErrorText(err);
    });
  };
  return {
    draft,
    busy,
    status,
    errorText,
    bind,
    onSave,
    onSketch: check('sketch'),
    onAi: check('ai'),
  };
}

export function ApiSettingsTab(props: SettingsTabBaseProps): ReactElement {
  const api = useApiActions(props);
  const saved = props.settings.sketchEngineValidUntil;
  const sketchNote = api.status.sketch ?? (saved.length > 0 ? `Valid until: ${saved}` : null);
  return (
    <form className="space-y-5" onSubmit={api.onSave}>
      {api.errorText !== null ? (
        <div className={SETTINGS_ALERT_CLS} role="alert">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{api.errorText}</span>
        </div>
      ) : null}
      <ApiGroup
        legend="Sketch Engine"
        dotCls="bg-purple-500"
        fields={SKETCH_FIELDS}
        draft={api.draft}
        bind={api.bind}
        btnLabel={api.busy === 'sketch' ? 'Validating...' : 'Validate Sketch Engine'}
        disabled={api.busy !== null}
        onValidate={api.onSketch}
        status={sketchNote}
        testId="sketch-valid-until"
      />
      <ApiGroup
        legend="OpenAI-Compatible AI API"
        dotCls="bg-blue-500"
        fields={AI_FIELDS}
        draft={api.draft}
        bind={api.bind}
        btnLabel={api.busy === 'ai' ? 'Validating...' : 'Validate AI API'}
        disabled={api.busy !== null}
        onValidate={api.onAi}
        status={api.status.ai}
        testId="ai-api-status"
      />
      <div className="flex justify-end pt-1">
        <button type="submit" className={SETTINGS_PRIMARY_BTN_CLS} disabled={api.busy !== null}>
          <Check className="w-3.5 h-3.5" aria-hidden="true" />
          <span>{api.busy === 'save' ? 'Saving...' : 'Save API Settings'}</span>
        </button>
      </div>
    </form>
  );
}
