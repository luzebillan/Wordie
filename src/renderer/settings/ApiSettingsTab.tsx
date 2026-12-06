import {
  useEffect,
  useState,
  type ChangeEvent,
  type ReactElement,
  type SyntheticEvent,
} from 'react';
import type { AppSettings } from '../../shared/contracts/settings';
import { saveSettingsPatch, type SettingsTabBaseProps } from './constants';

type ApiDraft = Pick<
  AppSettings,
  'sketchEngineUrl' | 'sketchEngineKey' | 'aiUrl' | 'aiKey' | 'aiModel'
>;
type ApiBusy = 'save' | 'sketch' | 'ai' | null;
type Outcome = Readonly<{ ok: true; status: string } | { ok: false; error: string }>;
type FieldDef = readonly [keyof ApiDraft, string, 'text' | 'password'];

const SKETCH_FIELDS: readonly FieldDef[] = [
  ['sketchEngineUrl', 'Sketch Engine URL', 'text'],
  ['sketchEngineKey', 'Sketch Engine API Key', 'password'],
];
const AI_FIELDS: readonly FieldDef[] = [
  ['aiUrl', 'AI API Base URL', 'text'],
  ['aiKey', 'AI API Key', 'password'],
  ['aiModel', 'AI Model', 'text'],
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

function ApiGroup(
  p: Readonly<{
    legend: string;
    fields: readonly FieldDef[];
    draft: ApiDraft;
    bind: (k: keyof ApiDraft) => (e: ChangeEvent<HTMLInputElement>) => void;
    btnLabel: string;
    disabled: boolean;
    onValidate: () => void;
    status: string | null;
    testId: string;
  }>,
): ReactElement {
  return (
    <fieldset className="settings-group col-gap">
      <legend>{p.legend}</legend>
      {p.fields.map(([k, label, type]) => (
        <label key={k}>
          {label}
          <input type={type} value={p.draft[k]} onChange={p.bind(k)} />
        </label>
      ))}
      <div className="row-gap">
        <button type="button" disabled={p.disabled} onClick={p.onValidate}>
          {p.btnLabel}
        </button>
        {p.status !== null ? (
          <span role="status" data-testid={p.testId}>
            {p.status}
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
    <form className="modal-form settings-form" onSubmit={api.onSave}>
      {api.errorText !== null ? (
        <div className="modal-alert" role="alert">
          {api.errorText}
        </div>
      ) : null}
      <ApiGroup
        legend="Sketch Engine"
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
        fields={AI_FIELDS}
        draft={api.draft}
        bind={api.bind}
        btnLabel={api.busy === 'ai' ? 'Validating...' : 'Validate AI API'}
        disabled={api.busy !== null}
        onValidate={api.onAi}
        status={api.status.ai}
        testId="ai-api-status"
      />
      <div className="modal-actions">
        <button type="submit" className="btn-primary" disabled={api.busy !== null}>
          {api.busy === 'save' ? 'Saving...' : 'Save API Settings'}
        </button>
      </div>
    </form>
  );
}
