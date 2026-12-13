import { useEffect } from 'react';
import type { ChangeEvent, ReactElement } from 'react';
import type { CreateCardInput, RegisterStyle } from '../../shared/contracts/cards';
import { useNewCardDrafts, type UsefulExpressionDraft } from './draftStore';
import {
  AiAssistButton,
  CardFormShell,
  FORM_INPUT_CLS,
  FORM_TEXTAREA_CLS,
  FormField,
  joinQuery,
  SelectField,
  useCardFormRunner,
} from './formHelpers';
import type { NewCardFormProps } from './formHelpers';

const STYLES: readonly RegisterStyle[] = [
  'General',
  'Formal',
  'Informal',
  'Academic',
  'Spoken',
  'Written',
];
const toStyle = (raw: string): RegisterStyle | null => STYLES.find((s) => s === raw) ?? null;

function buildPayload(d: UsefulExpressionDraft): CreateCardInput {
  const examples = d.examplesText
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  const nuance = d.nuance.trim();
  return {
    kind: 'useful_expression',
    expression: d.expression.trim(),
    definition: d.definition.trim(),
    style: d.style,
    ...(nuance.length > 0 ? { nuance } : {}),
    ...(examples.length > 0 ? { examples } : {}),
  };
}

function useExpressionForm(props: NewCardFormProps) {
  const { drafts, setDraft: setStoreDraft, resetDraft } = useNewCardDrafts();
  const draft = drafts.useful_expression;
  const setDraft = (
    next: UsefulExpressionDraft | ((prev: UsefulExpressionDraft) => UsefulExpressionDraft),
  ) => {
    setStoreDraft('useful_expression', next);
  };
  const { busy, error, setError, run, saveCard } = useCardFormRunner('useful_expression', props);
  useEffect(() => {
    props.onQueryChange(joinQuery([draft.expression, draft.definition]));
  }, [draft.expression, draft.definition, props.onQueryChange]);
  const onText =
    (f: Exclude<keyof UsefulExpressionDraft, 'style'>) =>
    (e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      setDraft((p) => ({ ...p, [f]: e.target.value }));
    };
  const onStyle = (raw: string) => {
    const parsed = toStyle(raw);
    if (parsed !== null) setDraft((p) => ({ ...p, style: parsed }));
  };
  const reset = () => {
    resetDraft('useful_expression');
    setError(null);
  };
  const runAi = () => {
    const expression = draft.expression.trim();
    if (expression.length === 0 || busy !== null) return;
    const context = draft.context.trim();
    const req = { expression, ...(context.length > 0 ? { context } : {}) };
    void run(
      'ai',
      () => props.client.invoke('generate-expression', req),
      (v) => {
        setDraft((p) => ({
          ...p,
          definition: v.definition,
          nuance: v.nuance ?? '',
          examplesText: v.examples.join('\n'),
          style: v.style,
        }));
      },
    );
  };
  const submit = () => {
    if (busy !== null) return;
    if (draft.expression.trim().length === 0 || draft.definition.trim().length === 0)
      setError('Expression and definition are required.');
    else saveCard(buildPayload(draft), reset);
  };
  return { draft, busy, error, onText, onStyle, reset, runAi, submit };
}

type ExpressionModel = ReturnType<typeof useExpressionForm>;

function ExpressionBackFields({ f }: Readonly<{ f: ExpressionModel }>): ReactElement {
  return (
    <>
      <FormField label="Definition">
        <textarea
          rows={4}
          className={FORM_TEXTAREA_CLS}
          placeholder="AI explanation or your own definition"
          value={f.draft.definition}
          onChange={f.onText('definition')}
        />
      </FormField>
      <FormField label="Nuance (optional)">
        <input
          className={FORM_INPUT_CLS}
          placeholder="Tone, register, or usage nuance"
          value={f.draft.nuance}
          onChange={f.onText('nuance')}
        />
      </FormField>
      <FormField label="Examples (one per line)">
        <textarea
          rows={3}
          className={FORM_TEXTAREA_CLS}
          placeholder="One example sentence per line"
          value={f.draft.examplesText}
          onChange={f.onText('examplesText')}
        />
      </FormField>
    </>
  );
}

export function UsefulExpressionsForm(props: NewCardFormProps): ReactElement {
  const f = useExpressionForm(props);
  return (
    <CardFormShell
      formProps={props}
      label="Useful expression form"
      error={f.error}
      busy={f.busy}
      onSubmit={f.submit}
      onClear={f.reset}
    >
      <FormField label="Expression">
        <input
          className={FORM_INPUT_CLS}
          placeholder="Enter target word or phrase"
          value={f.draft.expression}
          onChange={f.onText('expression')}
        />
      </FormField>
      <FormField label="Context (optional)">
        <input
          className={FORM_INPUT_CLS}
          placeholder="Enter context or sentence"
          value={f.draft.context}
          onChange={f.onText('context')}
        />
      </FormField>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <AiAssistButton
          busy={f.busy === 'ai'}
          disabled={f.draft.expression.trim().length === 0 || f.busy !== null}
          idleLabel="AI Assist"
          busyLabel="Generating..."
          onClick={f.runAi}
        />
        <div className="min-w-[180px] flex-1 max-w-xs">
          <SelectField
            label="Register style"
            value={f.draft.style}
            options={STYLES.map((s) => ({ value: s, label: s }))}
            onChange={f.onStyle}
          />
        </div>
      </div>
      <ExpressionBackFields f={f} />
    </CardFormShell>
  );
}
