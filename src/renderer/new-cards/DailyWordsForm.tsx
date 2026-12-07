import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent, ReactElement } from 'react';
import type { CreateCardInput } from '../../shared/contracts/cards';
import { CandidatesSection, ImageSection } from './DailyWordsSections';
import type { DailyDraft, DailyStrField } from './DailyWordsSections';
import {
  AiAssistButton,
  CardFormShell,
  FORM_INPUT_CLS,
  FORM_SURFACE_CLS,
  FormField,
  joinQuery,
  useCardFormRunner,
} from './formHelpers';
import type { NewCardFormProps } from './formHelpers';

type Validated =
  Readonly<{ ok: true; input: CreateCardInput }> | Readonly<{ ok: false; error: string }>;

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
  const onField = (f: DailyStrField) => (e: ChangeEvent<HTMLInputElement>) => {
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
      <div className={`${FORM_SURFACE_CLS} grid grid-cols-1 sm:grid-cols-2 gap-4`}>
        <FormField label="Chinese concept prompt">
          <input
            className={FORM_INPUT_CLS}
            placeholder="Enter Chinese word or concept"
            value={f.draft.promptZh}
            onChange={f.onField('promptZh')}
          />
        </FormField>
        <FormField label="Context (optional)">
          <input
            className={FORM_INPUT_CLS}
            placeholder="Usage context"
            value={f.draft.context}
            onChange={f.onField('context')}
          />
        </FormField>
      </div>
      <div>
        <AiAssistButton
          busy={f.busy === 'ai'}
          disabled={f.draft.promptZh.trim().length === 0 || f.busy !== null}
          idleLabel="AI Assist"
          busyLabel="Generating..."
          onClick={f.runAi}
        />
      </div>
      <CandidatesSection draft={f.draft} busy={f.busy} allocId={f.allocId} patch={f.patch} />
      <ImageSection
        draft={f.draft}
        busy={f.busy}
        patch={f.patch}
        onField={f.onField}
        attachImage={f.attachImage}
      />
    </CardFormShell>
  );
}
