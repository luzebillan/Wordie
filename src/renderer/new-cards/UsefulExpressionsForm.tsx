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
  PillRadioGroup,
  useCardFormRunner,
} from './formHelpers';
import type { NewCardFormProps } from './formHelpers';

const STYLES: readonly RegisterStyle[] = ['General', 'Formal', 'Informal'];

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
  const onStyle = (style: RegisterStyle) => {
    setDraft((p) => ({ ...p, style }));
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
  const hasBack = draft.definition.trim().length > 0;
  const shortcutSubmit = () => {
    if (busy !== null) return;
    if (!hasBack && draft.expression.trim().length > 0) runAi();
    else submit();
  };
  return { draft, busy, error, hasBack, onText, onStyle, reset, runAi, submit, shortcutSubmit };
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
  const hint = props.submitShortcutHint;
  return (
    <CardFormShell
      formProps={props}
      label="Useful expression form"
      error={f.error}
      busy={f.busy}
      onSubmit={f.submit}
      onShortcutSubmit={f.shortcutSubmit}
      saveShortcutHint={f.hasBack ? hint : undefined}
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
      <PillRadioGroup
        label="Register style"
        value={f.draft.style}
        options={STYLES}
        disabled={f.busy !== null}
        onChange={f.onStyle}
      />
      <div>
        <AiAssistButton
          busy={f.busy === 'ai'}
          disabled={f.draft.expression.trim().length === 0 || f.busy !== null}
          idleLabel="Back Side"
          busyLabel="Generating..."
          shortcutHint={!f.hasBack ? hint : undefined}
          onClick={f.runAi}
        />
      </div>
      <ExpressionBackFields f={f} />
    </CardFormShell>
  );
}
