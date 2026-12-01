import {
  useEffect,
  useState,
  type ChangeEvent,
  type ReactElement,
  type SyntheticEvent,
} from 'react';
import type { CreateCardInput, RegisterStyle } from '../../shared/contracts/cards';
import type { Result } from '../../shared/contracts/result';
import type { IpcClient } from '../boundary/ipc-client';
import type { ToastKind } from '../shell/types';

const REGISTER_STYLES: readonly RegisterStyle[] = [
  'General',
  'Formal',
  'Informal',
  'Academic',
  'Spoken',
  'Written',
];
type FormValues = Readonly<{
  expression: string;
  context: string;
  definition: string;
  nuance: string;
  examplesText: string;
  style: RegisterStyle;
}>;
const INITIAL_VALUES: FormValues = {
  expression: '',
  context: '',
  definition: '',
  nuance: '',
  examplesText: '',
  style: 'General',
};
type NewCardModalProps = Readonly<{
  client: IpcClient;
  onClose: () => void;
  onReportResult: <T>(result: Result<T>) => void;
  onNotify: (kind: ToastKind, message: string) => void;
  onRefreshStats: () => Promise<void>;
}>;

const parseRegisterStyle = (value: string): RegisterStyle | null =>
  REGISTER_STYLES.find((style) => style === value) ?? null;

function buildUsefulExpressionInput(values: FormValues): CreateCardInput {
  const examples = values.examplesText
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  const trimmedNuance = values.nuance.trim();
  return {
    kind: 'useful_expression',
    expression: values.expression.trim(),
    definition: values.definition.trim(),
    style: values.style,
    ...(trimmedNuance.length > 0 ? { nuance: trimmedNuance } : {}),
    ...(examples.length > 0 ? { examples } : {}),
  };
}

async function requestAiFill(props: NewCardModalProps, values: FormValues) {
  const trimmedContext = values.context.trim();
  const res = await props.client.invoke('generate-expression', {
    expression: values.expression.trim(),
    ...(trimmedContext.length > 0 ? { context: trimmedContext } : {}),
  });
  props.onReportResult(res);
  return res;
}

async function saveUsefulExpression(
  props: NewCardModalProps,
  values: FormValues,
): Promise<string | null> {
  const res = await props.client.invoke('create-card', buildUsefulExpressionInput(values));
  props.onReportResult(res);
  if (!res.ok) return `[${res.error.code}] ${res.error.message}`;
  await props.onRefreshStats();
  props.onNotify('info', `Saved "${res.value.expression}" to your bank.`);
  props.onClose();
  return null;
}

function useNewCardForm(props: NewCardModalProps) {
  const [values, setValues] = useState<FormValues>(INITIAL_VALUES);
  const [busy, setBusy] = useState<'ai' | 'save' | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const handleTextChange =
    (field: Exclude<keyof FormValues, 'style'>) =>
    (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>): void => {
      setValues((prev) => ({ ...prev, [field]: event.target.value }));
    };

  const handleStyleChange = (event: ChangeEvent<HTMLSelectElement>): void => {
    const nextStyle = parseRegisterStyle(event.target.value);
    if (nextStyle !== null) setValues((prev) => ({ ...prev, style: nextStyle }));
  };

  const handleAiFill = async (): Promise<void> => {
    if (values.expression.trim().length === 0 || busy !== null) return;
    setBusy('ai');
    setFormError(null);
    const res = await requestAiFill(props, values);
    setBusy(null);
    if (!res.ok) {
      setFormError(`[${res.error.code}] ${res.error.message}`);
      return;
    }
    setValues((prev) => ({
      ...prev,
      definition: res.value.definition,
      nuance: res.value.nuance ?? '',
      examplesText: res.value.examples.join('\n'),
      style: res.value.style,
    }));
  };

  const handleSubmit = async (event: SyntheticEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (busy !== null) return;
    if (values.expression.trim().length === 0 || values.definition.trim().length === 0) {
      setFormError('Expression and definition are required.');
      return;
    }
    setBusy('save');
    setFormError(null);
    const errorText = await saveUsefulExpression(props, values);
    setBusy(null);
    if (errorText !== null) setFormError(errorText);
  };

  return {
    values,
    busy,
    formError,
    handleTextChange,
    handleStyleChange,
    handleAiFill,
    handleSubmit,
  };
}

type NewCardFormState = ReturnType<typeof useNewCardForm>;

function NewCardForm({ form }: Readonly<{ form: NewCardFormState }>): ReactElement {
  const { values, busy, handleTextChange, handleStyleChange } = form;
  return (
    <form
      className="modal-form"
      onSubmit={(event) => {
        void form.handleSubmit(event);
      }}
    >
      <label>
        Expression
        <input value={values.expression} onChange={handleTextChange('expression')} />
      </label>
      <label>
        Context (optional)
        <input value={values.context} onChange={handleTextChange('context')} />
      </label>
      <button
        type="button"
        disabled={values.expression.trim().length === 0 || busy !== null}
        onClick={() => {
          void form.handleAiFill();
        }}
      >
        {busy === 'ai' ? 'Generating...' : 'AI Fill'}
      </button>
      <label>
        Register style
        <select value={values.style} onChange={handleStyleChange}>
          {REGISTER_STYLES.map((item) => (
            <option key={item} value={item}>
              {item}
            </option>
          ))}
        </select>
      </label>
      <label>
        Definition
        <textarea rows={2} value={values.definition} onChange={handleTextChange('definition')} />
      </label>
      <label>
        Nuance (optional)
        <input value={values.nuance} onChange={handleTextChange('nuance')} />
      </label>
      <label>
        Examples (one per line)
        <textarea
          rows={2}
          value={values.examplesText}
          onChange={handleTextChange('examplesText')}
        />
      </label>
      <button type="submit" className="btn-primary" disabled={busy !== null}>
        {busy === 'save' ? 'Saving...' : 'Save Card'}
      </button>
    </form>
  );
}

export function NewCardModal(props: NewCardModalProps): ReactElement {
  const form = useNewCardForm(props);
  const { onClose } = props;

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      // Do not bail on defaultPrevented: useAppShell also handles Escape.
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [onClose]);

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="New expression card"
    >
      <div className="modal-card col-gap">
        <header className="modal-header row-between">
          <h2>New Useful Expression</h2>
          <button type="button" onClick={onClose}>
            Close
          </button>
        </header>
        {form.formError !== null ? (
          <div className="modal-alert" role="alert">
            {form.formError}
          </div>
        ) : null}
        <NewCardForm form={form} />
      </div>
    </div>
  );
}
