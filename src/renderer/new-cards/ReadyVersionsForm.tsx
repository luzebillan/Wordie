import { Plus, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent, ReactElement } from 'react';
import type { CreateCardInput, SyntacticCategory } from '../../shared/contracts/cards';
import {
  AiAssistButton,
  CardFormShell,
  FORM_ADD_BTN_CLS,
  FORM_INPUT_CLS,
  FORM_LABEL_CLS,
  FORM_REMOVE_BTN_CLS,
  FORM_SECTION_CLS,
  FORM_TEXTAREA_CLS,
  FormField,
  joinQuery,
  SelectField,
  useCardFormRunner,
} from './formHelpers';
import type { NewCardFormProps } from './formHelpers';

const CATEGORIES: readonly SyntacticCategory[] = [
  'Noun Phrase',
  'Verb Phrase',
  'Adjective Phrase',
  'Sentence',
];
type TranslationRow = Readonly<{ id: number; text: string }>;
type ReadyDraft = Readonly<{
  sourceZh: string;
  rows: readonly TranslationRow[];
  syntacticCategory: SyntacticCategory | '';
}>;
type Validated =
  Readonly<{ ok: true; input: CreateCardInput }> | Readonly<{ ok: false; error: string }>;

const toCategory = (raw: string): SyntacticCategory | '' => CATEGORIES.find((c) => c === raw) ?? '';
const emptyDraft = (id: number): ReadyDraft => ({
  sourceZh: '',
  rows: [{ id, text: '' }],
  syntacticCategory: '',
});

function validateReadyVersion(d: ReadyDraft): Validated {
  const sourceZh = d.sourceZh.trim();
  if (sourceZh.length === 0) return { ok: false, error: 'Chinese source text is required.' };
  const cleaned = d.rows.map((r) => r.text.trim()).filter(Boolean);
  const [first, ...rest] = cleaned;
  if (first === undefined) {
    return { ok: false, error: 'At least one English translation is required.' };
  }
  if (new Set(cleaned.map((s) => s.toLowerCase())).size !== cleaned.length) {
    return { ok: false, error: 'English translations must be distinct.' };
  }
  if (d.syntacticCategory === '') {
    return { ok: false, error: 'Syntactic category is required.' };
  }
  return {
    ok: true,
    input: {
      kind: 'ready_version',
      sourceZh,
      translationsEn: [first, ...rest],
      syntacticCategory: d.syntacticCategory,
    },
  };
}

function useReadyVersionForm(props: NewCardFormProps) {
  const nextId = useRef(2);
  const [draft, setDraft] = useState<ReadyDraft>(() => emptyDraft(1));
  const { busy, error, setError, run, saveCard } = useCardFormRunner<'ai'>(props);

  useEffect(() => {
    props.onQueryChange(joinQuery([draft.sourceZh, ...draft.rows.map((r) => r.text)]));
  }, [draft.sourceZh, draft.rows, props.onQueryChange]);

  const allocId = () => (nextId.current += 1) - 1;
  const patch = (p: Partial<ReadyDraft>) => {
    setDraft((prev) => ({ ...prev, ...p }));
  };
  const reset = () => {
    setDraft(emptyDraft(allocId()));
    setError(null);
    props.onQueryChange('');
  };
  const firstEn = draft.rows.map((r) => r.text.trim()).find((s) => s.length > 0) ?? '';
  const aiText = draft.sourceZh.trim().length > 0 ? draft.sourceZh.trim() : firstEn;
  const runAi = () => {
    if (aiText.length === 0 || busy !== null) return;
    void run(
      'ai',
      () => props.client.invoke('generate-ready-version', { text: aiText }),
      (v) => {
        setDraft({
          sourceZh: v.sourceZh,
          rows: v.translationsEn.map((text) => ({ id: allocId(), text })),
          syntacticCategory: v.syntacticCategory,
        });
      },
    );
  };
  const submit = () => {
    if (busy !== null) return;
    const checked = validateReadyVersion(draft);
    if (!checked.ok) setError(checked.error);
    else saveCard(checked.input, reset);
  };
  return { draft, busy, error, aiText, allocId, patch, reset, runAi, submit };
}

type ReadyModel = ReturnType<typeof useReadyVersionForm>;

function TranslationsList({ f }: Readonly<{ f: ReadyModel }>): ReactElement {
  const { draft, busy, patch, allocId } = f;
  const setText = (id: number) => (e: ChangeEvent<HTMLInputElement>) => {
    patch({ rows: draft.rows.map((r) => (r.id === id ? { ...r, text: e.target.value } : r)) });
  };
  const removeRow = (id: number) => () => {
    patch({ rows: draft.rows.filter((r) => r.id !== id) });
  };
  const addRow = () => {
    patch({ rows: [...draft.rows, { id: allocId(), text: '' }] });
  };
  return (
    <fieldset className="border-0 p-0 m-0 space-y-2">
      <legend className={FORM_LABEL_CLS}>English translations</legend>
      <div className={FORM_SECTION_CLS}>
        {draft.rows.map((row, idx) => (
          <div key={row.id} className="flex items-center gap-2">
            <span className="text-xs font-bold px-2 py-0.5 rounded-md bg-purple-100 dark:bg-purple-900/40 text-purple-700 dark:text-purple-300 shrink-0">
              {idx + 1}
            </span>
            <input
              className={FORM_INPUT_CLS}
              aria-label={`Translation ${String(idx + 1)}`}
              placeholder="Enter English translation"
              value={row.text}
              onChange={setText(row.id)}
            />
            <button
              type="button"
              className={FORM_REMOVE_BTN_CLS}
              aria-label={`Remove translation ${String(idx + 1)}`}
              disabled={busy !== null || draft.rows.length <= 1}
              onClick={removeRow(row.id)}
            >
              <Trash2 className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        ))}
        <button
          type="button"
          className={FORM_ADD_BTN_CLS}
          disabled={busy !== null}
          onClick={addRow}
        >
          <Plus className="w-3.5 h-3.5" aria-hidden="true" />
          Add Translation
        </button>
      </div>
    </fieldset>
  );
}

export function ReadyVersionsForm(props: NewCardFormProps): ReactElement {
  const f = useReadyVersionForm(props);
  return (
    <CardFormShell
      formProps={props}
      label="Ready version form"
      error={f.error}
      busy={f.busy}
      onSubmit={f.submit}
      onClear={f.reset}
    >
      <SelectField
        label="Syntactic category"
        value={f.draft.syntacticCategory}
        onChange={(e) => {
          f.patch({ syntacticCategory: toCategory(e.target.value) });
        }}
      >
        <option value="">Select category...</option>
        {CATEGORIES.map((category) => (
          <option key={category} value={category}>
            {category}
          </option>
        ))}
      </SelectField>
      <FormField label="Chinese source">
        <textarea
          rows={2}
          className={FORM_TEXTAREA_CLS}
          placeholder="Enter Chinese phrase or sentence"
          value={f.draft.sourceZh}
          onChange={(e) => {
            f.patch({ sourceZh: e.target.value });
          }}
        />
      </FormField>
      <div>
        <AiAssistButton
          busy={f.busy === 'ai'}
          disabled={f.aiText.length === 0 || f.busy !== null}
          idleLabel="AI Pair Draft"
          busyLabel="Drafting..."
          onClick={f.runAi}
        />
      </div>
      <TranslationsList f={f} />
    </CardFormShell>
  );
}
