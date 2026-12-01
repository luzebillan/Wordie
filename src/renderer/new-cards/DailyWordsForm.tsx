import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent, ReactElement } from 'react';
import type { CreateCardInput } from '../../shared/contracts/cards';
import { CardFormShell, joinQuery, useCardFormRunner } from './formHelpers';
import type { NewCardFormProps } from './formHelpers';

type Row = Readonly<{ id: number; expression: string; nuance: string }>;
type DailyDraft = Readonly<{
  promptZh: string;
  context: string;
  rows: readonly Row[];
  localPath: string;
  imageUrl: string;
  imageFilename: string | null;
}>;
type StrField = 'promptZh' | 'context' | 'localPath' | 'imageUrl';
type Validated =
  Readonly<{ ok: true; input: CreateCardInput }> | Readonly<{ ok: false; error: string }>;

const IMAGE_MODES = [
  ['upload', 'Local image path', 'localPath', 'Upload Local Image', 'Uploading...'],
  ['download', 'Remote image URL', 'imageUrl', 'Download Image', 'Downloading...'],
] as const;
const emptyDraft = (id: number): DailyDraft => ({
  promptZh: '',
  context: '',
  rows: [{ id, expression: '', nuance: '' }],
  localPath: '',
  imageUrl: '',
  imageFilename: null,
});

function validateDailyWord(d: DailyDraft): Validated {
  const cleaned = d.rows.map((r) => r.expression.trim()).filter(Boolean);
  const [first, ...rest] = cleaned;
  if (first === undefined) return { ok: false, error: 'At least one candidate is required.' };
  if (new Set(cleaned.map((s) => s.toLowerCase())).size !== cleaned.length)
    return { ok: false, error: 'Candidate expressions must be distinct.' };
  const promptZh = d.promptZh.trim();
  if (promptZh.toLowerCase() === '[image only]')
    return { ok: false, error: 'Placeholder "[Image Only]" is not allowed.' };
  if (promptZh.length === 0 && d.imageFilename === null)
    return { ok: false, error: 'Provide a Chinese prompt or attach an image.' };
  const input: CreateCardInput = {
    kind: 'daily_word',
    candidates: [first, ...rest],
    ...(promptZh.length > 0 ? { promptZh } : {}),
    ...(d.imageFilename !== null ? { imageFilename: d.imageFilename } : {}),
  };
  return { ok: true, input };
}

function useDailyWordForm(props: NewCardFormProps) {
  const nextId = useRef(2);
  const [draft, setDraft] = useState<DailyDraft>(() => emptyDraft(1));
  const { busy, error, setError, run, saveCard } = useCardFormRunner<'ai' | 'upload' | 'download'>(
    props,
  );
  useEffect(() => {
    props.onQueryChange(joinQuery([draft.promptZh, ...draft.rows.map((r) => r.expression)]));
  }, [draft.promptZh, draft.rows, props.onQueryChange]);

  const allocId = () => (nextId.current += 1) - 1;
  const patch = (p: Partial<DailyDraft>) => {
    setDraft((prev) => ({ ...prev, ...p }));
  };
  const onField = (f: StrField) => (e: ChangeEvent<HTMLInputElement>) => {
    patch({ [f]: e.target.value });
  };
  const reset = () => {
    setDraft(emptyDraft(allocId()));
    setError(null);
    props.onQueryChange('');
  };
  const runAi = () => {
    const promptZh = draft.promptZh.trim();
    if (promptZh.length === 0 || busy !== null) return;
    const context = draft.context.trim();
    const req = { promptZh, ...(context.length > 0 ? { context } : {}) };
    void run(
      'ai',
      () => props.client.invoke('generate-daily-word', req),
      (val) => {
        patch({ rows: val.candidates.map((c) => ({ id: allocId(), ...c })) });
      },
    );
  };
  const attachImage = (mode: 'upload' | 'download') => {
    const raw = (mode === 'upload' ? draft.localPath : draft.imageUrl).trim();
    if (raw.length === 0 || busy !== null) return;
    const call = () =>
      mode === 'upload'
        ? props.client.invoke('upload-local-image', { sourcePath: raw })
        : props.client.invoke('download-image', { url: raw });
    void run(mode, call, ({ imageFilename }) => {
      patch({ imageFilename, ...(mode === 'upload' ? { localPath: '' } : { imageUrl: '' }) });
    });
  };
  const submit = () => {
    if (busy !== null) return;
    const checked = validateDailyWord(draft);
    if (!checked.ok) setError(checked.error);
    else saveCard(checked.input, reset);
  };
  return { draft, busy, error, allocId, patch, onField, reset, runAi, attachImage, submit };
}

type DailyModel = ReturnType<typeof useDailyWordForm>;

function CandidatesSection({ f }: Readonly<{ f: DailyModel }>): ReactElement {
  const { draft, busy, patch, allocId } = f;
  const setRow = (id: number) => (e: ChangeEvent<HTMLInputElement>) => {
    patch({
      rows: draft.rows.map((r) => (r.id === id ? { ...r, expression: e.target.value } : r)),
    });
  };
  const delRow = (id: number) => () => {
    patch({ rows: draft.rows.filter((r) => r.id !== id) });
  };
  const addRow = () => {
    patch({ rows: [...draft.rows, { id: allocId(), expression: '', nuance: '' }] });
  };
  return (
    <fieldset className="col-gap">
      <legend>English candidates</legend>
      {draft.rows.map((row, i) => (
        <div key={row.id}>
          <div className="row-gap">
            <input
              aria-label={`Candidate ${String(i + 1)}`}
              value={row.expression}
              onChange={setRow(row.id)}
            />
            <button
              type="button"
              aria-label={`Remove candidate ${String(i + 1)}`}
              disabled={busy !== null || draft.rows.length <= 1}
              onClick={delRow(row.id)}
            >
              Remove
            </button>
          </div>
          {row.nuance.length > 0 ? <small>{row.nuance}</small> : null}
        </div>
      ))}
      <button type="button" disabled={busy !== null} onClick={addRow}>
        Add Candidate
      </button>
    </fieldset>
  );
}

function ImageSection({ f }: Readonly<{ f: DailyModel }>): ReactElement {
  const { draft, busy, patch, onField, attachImage } = f;
  const clearImg = () => {
    patch({ imageFilename: null });
  };
  return (
    <fieldset className="col-gap">
      <legend>Visual image (optional)</legend>
      {IMAGE_MODES.map(([mode, label, field, idleText, busyText]) => (
        <div key={mode} className="row-gap">
          <input aria-label={label} value={draft[field]} onChange={onField(field)} />
          <button
            type="button"
            disabled={draft[field].trim().length === 0 || busy !== null}
            onClick={() => {
              attachImage(mode);
            }}
          >
            {busy === mode ? busyText : idleText}
          </button>
        </div>
      ))}
      {draft.imageFilename !== null ? (
        <div className="row-between" data-testid="daily-word-image">
          <span>
            Attached image: <strong>{draft.imageFilename}</strong>
          </span>
          <button type="button" disabled={busy !== null} onClick={clearImg}>
            Clear Image
          </button>
        </div>
      ) : null}
    </fieldset>
  );
}

export function DailyWordsForm(props: NewCardFormProps): ReactElement {
  const f = useDailyWordForm(props);
  return (
    <CardFormShell
      formProps={props}
      label="Daily word form"
      error={f.error}
      busy={f.busy}
      onSubmit={f.submit}
      onClear={f.reset}
    >
      <label>
        Chinese concept prompt
        <input value={f.draft.promptZh} onChange={f.onField('promptZh')} />
      </label>
      <label>
        Context (optional)
        <input value={f.draft.context} onChange={f.onField('context')} />
      </label>
      <button
        type="button"
        disabled={f.draft.promptZh.trim().length === 0 || f.busy !== null}
        onClick={f.runAi}
      >
        {f.busy === 'ai' ? 'Generating...' : 'AI Assist'}
      </button>
      <CandidatesSection f={f} />
      <ImageSection f={f} />
    </CardFormShell>
  );
}
