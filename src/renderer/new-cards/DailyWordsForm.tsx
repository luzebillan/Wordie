import { useEffect } from 'react';
import type { ChangeEvent, ReactElement } from 'react';
import type { CreateCardInput } from '../../shared/contracts/cards';
import { CandidatesSection, ImageSection } from './DailyWordsSections';
import type { DailyStrField } from './DailyWordsSections';
import { useNewCardDrafts, type DailyDraft } from './draftStore';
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

const SUPPORTED_IMAGE_EXTS = ['.png', '.jpg', '.jpeg', '.webp'] as const;

const hasSupportedImageExt = (filePath: string): boolean => {
  const lower = filePath.toLowerCase();
  return SUPPORTED_IMAGE_EXTS.some((ext) => lower.endsWith(ext));
};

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

type DailyRunner = ReturnType<typeof useCardFormRunner>;

function useDailyWordImageActions(
  props: NewCardFormProps,
  draft: DailyDraft,
  runner: DailyRunner,
  patch: (p: Partial<DailyDraft>) => void,
) {
  const { busy, setError, run } = runner;
  const uploadPath = (sourcePath: string) => {
    void run(
      'upload',
      () => props.client.invoke('upload-local-image', { sourcePath }),
      ({ imageFilename }) => {
        patch({ imageFilename, localPath: '' });
      },
    );
  };
  const attachImage = (mode: 'upload' | 'download') => {
    const raw = (mode === 'upload' ? draft.localPath : draft.imageUrl).trim();
    if (raw.length === 0 || busy !== null) return;
    if (mode === 'upload') {
      uploadPath(raw);
      return;
    }
    void run(
      'download',
      () => props.client.invoke('download-image', { url: raw }),
      ({ imageFilename }) => {
        patch({ imageFilename, imageUrl: '' });
      },
    );
  };
  const browseLocalImage = () => {
    if (busy !== null) return;
    void props.client.invoke('pick-file', { mode: 'open-image' }).then((res) => {
      props.onReportResult(res);
      if (!res.ok) {
        setError(res.error.message);
        return;
      }
      if (res.value.filePath !== null) uploadPath(res.value.filePath);
    });
  };
  const dropLocalImage = (file: File) => {
    if (busy !== null) return;
    const resolved = props.client.getPathForFile?.(file).trim() ?? '';
    if (resolved.length === 0) {
      setError('Unable to read dropped image path. Use Browse... instead.');
      return;
    }
    if (!hasSupportedImageExt(resolved)) {
      setError('Drop a PNG, JPEG, or WebP image file.');
      return;
    }
    setError(null);
    uploadPath(resolved);
  };
  return { attachImage, browseLocalImage, dropLocalImage };
}

function useDailyWordForm(props: NewCardFormProps) {
  const { drafts, setDraft, resetDraft, allocRowId: allocId } = useNewCardDrafts();
  const draft = drafts.daily_word;
  const runner = useCardFormRunner('daily_word', props);
  const { busy, error, setError, run, saveCard } = runner;
  useEffect(() => {
    props.onQueryChange(joinQuery([draft.promptZh, ...draft.rows.map((r) => r.expression)]));
  }, [draft.promptZh, draft.rows, props.onQueryChange]);

  const patch = (p: Partial<DailyDraft>) => {
    setDraft('daily_word', (prev) => ({ ...prev, ...p }));
  };
  const onField = (f: DailyStrField) => (e: ChangeEvent<HTMLInputElement>) => {
    patch({ [f]: e.target.value });
  };
  const reset = () => {
    resetDraft('daily_word');
    setError(null);
  };
  const canGenerate = draft.promptZh.trim().length > 0 || draft.imageFilename !== null;
  const runAi = () => {
    const promptZh = draft.promptZh.trim();
    if (!canGenerate || busy !== null) return;
    const context = draft.context.trim();
    const req = {
      promptZh,
      ...(draft.imageFilename !== null ? { imageFilename: draft.imageFilename } : {}),
      ...(context.length > 0 ? { context } : {}),
    };
    void run(
      'ai',
      () => props.client.invoke('generate-daily-word', req),
      (val) => {
        const suggestions = val.candidates.map((c) => ({ id: allocId(), ...c }));
        setDraft('daily_word', (prev) => ({
          ...prev,
          suggestions,
          rows: [...suggestions.slice(0, 1), ...prev.rows.slice(1)],
        }));
      },
    );
  };
  const imageActions = useDailyWordImageActions(props, draft, runner, patch);
  const submit = () => {
    if (busy !== null) return;
    const checked = validateDailyWord(draft);
    if (!checked.ok) setError(checked.error);
    else saveCard(checked.input, reset);
  };
  const hasBack = draft.rows.some((r) => r.expression.trim().length > 0);
  const shortcutSubmit = () => {
    if (busy !== null) return;
    if (!hasBack && canGenerate) runAi();
    else submit();
  };
  return {
    draft,
    busy,
    error,
    hasBack,
    canGenerate,
    allocId,
    patch,
    onField,
    reset,
    runAi,
    submit,
    shortcutSubmit,
    ...imageActions,
  };
}

export function DailyWordsForm(props: NewCardFormProps): ReactElement {
  const f = useDailyWordForm(props);
  const hint = props.submitShortcutHint;
  return (
    <CardFormShell
      formProps={props}
      label="Daily word form"
      error={f.error}
      busy={f.busy}
      onSubmit={f.submit}
      onShortcutSubmit={f.shortcutSubmit}
      saveShortcutHint={f.hasBack ? hint : undefined}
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
      <ImageSection
        draft={f.draft}
        busy={f.busy}
        patch={f.patch}
        onField={f.onField}
        attachImage={f.attachImage}
        browseLocalImage={f.browseLocalImage}
        dropLocalImage={f.dropLocalImage}
      />
      <div>
        <AiAssistButton
          busy={f.busy === 'ai'}
          disabled={!f.canGenerate || f.busy !== null}
          idleLabel="Back Side"
          busyLabel="Generating..."
          shortcutHint={!f.hasBack ? hint : undefined}
          onClick={f.runAi}
        />
      </div>
      {f.draft.imageFilename !== null ? (
        <p className="text-xs text-gray-500">
          Back Side sends the attached image to your configured AI model.
        </p>
      ) : null}
      <CandidatesSection draft={f.draft} busy={f.busy} allocId={f.allocId} patch={f.patch} />
    </CardFormShell>
  );
}
