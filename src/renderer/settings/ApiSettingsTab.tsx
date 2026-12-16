import { AlertTriangle, Check } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ChangeEvent,
  type ReactElement,
  type ReactNode,
} from 'react';
import type { AppSettings } from '../../shared/contracts/settings';
import { ToggleRow } from './GeneralSettingsFields';
import { AiModelCombobox } from './AiModelCombobox';
import { saveSettingsPatch, type SettingsTabBaseProps } from './constants';
import {
  SETTINGS_ACCENT_BTN_CLS,
  SETTINGS_ALERT_CLS,
  SETTINGS_CARD_CLS,
  SETTINGS_INPUT_CLS,
  SETTINGS_LABEL_CLS,
  SETTINGS_MONO_INPUT_CLS,
  SETTINGS_SECTION_HEADER_CLS,
  SETTINGS_SECONDARY_BTN_CLS,
} from './settingsStyles';

type ApiDraft = Pick<
  AppSettings,
  'sketchEngineUrl' | 'sketchEngineKey' | 'aiUrl' | 'aiKey' | 'aiModel'
>;
type ApiBusy = 'sketch' | 'ai' | 'balance' | null;
type Outcome = Readonly<{ ok: true; status: string } | { ok: false; error: string }>;
type FieldDef = readonly [keyof ApiDraft, string, 'text' | 'password', string, boolean];

const SKETCH_FIELDS: readonly FieldDef[] = [
  ['sketchEngineUrl', 'Sketch Engine URL', 'text', 'https://api.sketchengine.eu/...', true],
  ['sketchEngineKey', 'Sketch Engine API Key', 'password', 'Enter Sketch Engine API key', false],
];
const AI_FIELDS: readonly FieldDef[] = [
  ['aiUrl', 'AI API Base URL', 'text', 'https://bak.cabo.lol/v1', true],
  ['aiKey', 'AI API Key', 'password', 'sk-...', false],
];
const toDraft = (s: AppSettings): ApiDraft => ({
  sketchEngineUrl: s.sketchEngineUrl,
  sketchEngineKey: s.sketchEngineKey,
  aiUrl: s.aiUrl,
  aiKey: s.aiKey,
  aiModel: s.aiModel,
});

const verified = (time: string) => 'Corpus verified · ' + new Date(time).toLocaleString();
async function checkSketch(props: SettingsTabBaseProps, d: ApiDraft): Promise<Outcome> {
  const [url, apiKey] = [d.sketchEngineUrl.trim(), d.sketchEngineKey.trim()];
  if (!url || !apiKey) return { ok: false, error: 'Sketch Engine URL and API key are required.' };
  const res = await props.client.invoke('validate-sketch-engine', { url, apiKey });
  props.onReportResult(res);
  const error = await saveSettingsPatch(
    props,
    {
      sketchEngineUrl: url,
      sketchEngineKey: apiKey,
      sketchCheckedAt: res.ok ? res.value.checkedAt : '',
    },
    res.ok ? 'English corpus verified.' : 'Connection settings saved.',
  );
  if (error !== null) return { ok: false, error };
  return res.ok
    ? { ok: true, status: verified(res.value.checkedAt) }
    : { ok: false, error: res.error.message };
}
async function runApiCheck(
  kind: NonNullable<ApiBusy>,
  props: SettingsTabBaseProps,
  d: ApiDraft,
): Promise<Outcome> {
  if (kind === 'sketch') return checkSketch(props, d);
  if (kind === 'balance') {
    const balance = await props.client.invoke('check-ai-balance', {
      url: d.aiUrl.trim(),
      apiKey: d.aiKey.trim(),
    });
    props.onReportResult(balance);
    if (!balance.ok) return { ok: false, error: 'Balance unavailable. ' + balance.error.message };
    const value = balance.value.remaining.toLocaleString('en-US', { maximumFractionDigits: 8 });
    return { ok: true, status: 'Remaining: ' + value + ' provider units (account or key)' };
  }
  const res = await props.client.invoke('validate-ai-api', {
    url: d.aiUrl.trim(),
    apiKey: d.aiKey.trim(),
    model: d.aiModel.trim(),
  });
  props.onReportResult(res);
  if (!res.ok) return { ok: false, error: `[${res.error.code}] ${res.error.message}` };
  const error = await saveSettingsPatch(props, aiPatch(d), 'AI connection verified and saved.');
  if (error !== null) return { ok: false, error };
  return {
    ok: true,
    status: `Connected to ${res.value.model} (${String(res.value.latencyMs)} ms)`,
  };
}

const aiPatch = (d: ApiDraft) => ({
  aiUrl: d.aiUrl.trim(),
  aiKey: d.aiKey.trim(),
  aiModel: d.aiModel.trim(),
});
type ApiGroupProps = Readonly<{
  legend: string;
  dotCls: string;
  fields: readonly FieldDef[];
  extraField?: ReactNode;
  extraAction?: ReactNode;
  draft: ApiDraft;
  onBlur: () => void;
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
              disabled={p.disabled}
              onBlur={p.onBlur}
              onChange={p.bind(k)}
              className={isMono ? SETTINGS_MONO_INPUT_CLS : SETTINGS_INPUT_CLS}
            />
          </div>
        ))}
        {p.extraField ?? null}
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
        {p.extraAction}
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

function useAiModelCatalog(props: SettingsTabBaseProps, aiUrl: string, aiKey: string) {
  const [models, setModels] = useState<readonly string[]>([]);
  const [loading, setLoading] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const seqRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const fetchModels = useCallback(
    (rawUrl: string, rawKey: string) => {
      const [url, apiKey] = [rawUrl.trim(), rawKey.trim()];
      if (url.length === 0 || apiKey.length === 0) return;
      const seq = ++seqRef.current;
      setLoading(true);
      setErrorText(null);
      void props.client.invoke('list-ai-models', { url, apiKey }).then((res) => {
        if (!mountedRef.current || seq !== seqRef.current) return;
        setLoading(false);
        if (res.ok) setModels(res.value.models);
        else setErrorText(`[${res.error.code}] ${res.error.message}`);
      });
    },
    [props.client],
  );

  const initial = useRef(props.settings);
  useEffect(() => {
    seqRef.current++;
    setModels([]);
    setLoading(false);
    setErrorText(null);
    if (initial.current.aiKey === aiKey && initial.current.aiUrl === aiUrl)
      fetchModels(aiUrl, aiKey);
  }, [aiUrl, aiKey, fetchModels]);

  const onRefresh = () => {
    fetchModels(aiUrl, aiKey);
  };
  const canFetch = aiUrl.trim().length > 0 && aiKey.trim().length > 0;
  return { models, loading, errorText, canFetch, onRefresh };
}

function savedSketchNote(draft: ApiDraft, settings: AppSettings): string | null {
  const saved =
    draft.sketchEngineKey === settings.sketchEngineKey &&
    draft.sketchEngineUrl === settings.sketchEngineUrl
      ? settings.sketchCheckedAt
      : '';
  return saved.length > 0 ? verified(saved) : null;
}

function useApiActions(props: SettingsTabBaseProps) {
  const [draft, setDraft] = useState<ApiDraft>(() => toDraft(props.settings));
  const [busy, setBusy] = useState<ApiBusy>(null);
  const [status, setStatus] = useState<Readonly<{ sketch: string | null; ai: string | null }>>({
    sketch: null,
    ai: null,
  });
  const [errorText, setErrorText] = useState<string | null>(null);
  const catalog = useAiModelCatalog(props, draft.aiUrl, draft.aiKey);
  const change = (key: keyof ApiDraft, value: string) => {
    setErrorText(null);
    setStatus((p) => ({ ...p, [key.startsWith('ai') ? 'ai' : 'sketch']: null }));
    setDraft((p) => ({ ...p, [key]: value }));
  };
  const bind = (key: keyof ApiDraft) => (e: ChangeEvent<HTMLInputElement>) => {
    change(key, e.target.value);
  };
  const save = (kind: 'ai' | 'sketch', current = draft) => {
    const patch =
      kind === 'ai'
        ? aiPatch(current)
        : {
            sketchEngineUrl: current.sketchEngineUrl.trim(),
            sketchEngineKey: current.sketchEngineKey.trim(),
          };
    if (Object.entries(patch).every(([k, v]) => props.settings[k as keyof ApiDraft] === v)) return;
    void saveSettingsPatch(
      props,
      kind === 'ai' ? patch : { ...patch, sketchCheckedAt: '' },
      'Connection settings saved.',
    ).then(setErrorText);
  };
  const setAiModel = (aiModel: string, selected = false) => {
    change('aiModel', aiModel);
    if (selected) save('ai', { ...draft, aiModel });
  };
  const check = (kind: NonNullable<ApiBusy>) => () => {
    if (busy !== null) return;
    const group = kind === 'balance' ? 'ai' : kind;
    setBusy(kind);
    setErrorText(null);
    setStatus((p) => ({ ...p, [group]: null }));
    void runApiCheck(kind, props, draft).then((out) => {
      setBusy(null);
      if (out.ok) setStatus((p) => ({ ...p, [group]: out.status }));
      else setErrorText(out.error);
    });
  };
  return {
    sketchNote: status.sketch ?? savedSketchNote(draft, props.settings),
    draft,
    busy,
    status,
    errorText,
    catalog,
    bind,
    setAiModel,
    onAiBlur: () => {
      save('ai');
    },
    onSketchBlur: () => {
      save('sketch');
    },
    toggleSketch: (e: ChangeEvent<HTMLInputElement>) => {
      void saveSettingsPatch(
        props,
        { sketchEnabled: e.target.checked },
        'Sketch preference saved.',
      ).then(setErrorText);
    },
    onSketch: check('sketch'),
    onAi: check('ai'),
    onBalance: check('balance'),
  };
}

export function ApiSettingsTab(props: SettingsTabBaseProps): ReactElement {
  const modelFieldId = useId();
  const api = useApiActions(props);
  return (
    <div className="space-y-5">
      <p className="text-xs text-gray-500">
        Changes save when you leave a field. Validate each connection separately.
      </p>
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
        extraField={
          <ToggleRow
            label="Use Sketch Engine in Revision"
            description="Send the expression to Sketch Engine and matching excerpts to your AI model for cloze exercises."
            checked={props.settings.sketchEnabled}
            onChange={api.toggleSketch}
          />
        }
        onBlur={api.onSketchBlur}
        draft={api.draft}
        bind={api.bind}
        btnLabel={api.busy === 'sketch' ? 'Validating...' : 'Validate Sketch Engine'}
        disabled={api.busy !== null}
        onValidate={api.onSketch}
        status={api.sketchNote}
        testId="sketch-check"
      />
      <ApiGroup
        legend="OpenAI-Compatible AI API"
        dotCls="bg-blue-500"
        fields={AI_FIELDS}
        extraAction={
          <button
            type="button"
            className={SETTINGS_SECONDARY_BTN_CLS}
            disabled={api.busy !== null || !api.catalog.canFetch}
            title="Check the provider’s New API billing endpoints without generating text."
            onClick={api.onBalance}
          >
            {api.busy === 'balance' ? 'Checking…' : 'Check balance'}
          </button>
        }
        onBlur={api.onAiBlur}
        extraField={
          <AiModelCombobox
            id={modelFieldId}
            value={api.draft.aiModel}
            models={api.catalog.models}
            loading={api.catalog.loading}
            disabled={api.busy !== null}
            errorText={api.catalog.errorText}
            canFetch={api.catalog.canFetch}
            onChange={api.setAiModel}
            onBlur={api.onAiBlur}
            onRefresh={api.catalog.onRefresh}
          />
        }
        draft={api.draft}
        bind={api.bind}
        btnLabel={api.busy === 'ai' ? 'Validating...' : 'Validate AI API'}
        disabled={api.busy !== null}
        onValidate={api.onAi}
        status={api.status.ai}
        testId="ai-api-status"
      />
    </div>
  );
}
