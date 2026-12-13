import { useState, type ChangeEvent, type SyntheticEvent } from 'react';
import type { CreateCardInput, RegisterStyle } from '../../shared/contracts/cards';
import type { Result } from '../../shared/contracts/result';
import type { IpcClient } from '../boundary/ipc-client';
import type { ToastKind } from '../shell/types';
import { parseRegisterStyle } from './cardEditModel';

export type NewCardFormValues = Readonly<{
  expression: string;
  context: string;
  definition: string;
  nuance: string;
  examplesText: string;
  style: RegisterStyle;
}>;
export type NewCardModalProps = Readonly<{
  client: IpcClient;
  onClose: () => void;
  onReportResult: <T>(result: Result<T>) => void;
  onNotify: (kind: ToastKind, message: string) => void;
  onRefreshStats: () => Promise<void>;
}>;

const INITIAL: NewCardFormValues = {
  expression: '',
  context: '',
  definition: '',
  nuance: '',
  examplesText: '',
  style: 'General',
};

function buildInput(v: NewCardFormValues): CreateCardInput {
  const examples = v.examplesText
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  const nuance = v.nuance.trim();
  return {
    kind: 'useful_expression',
    expression: v.expression.trim(),
    definition: v.definition.trim(),
    style: v.style,
    ...(nuance.length > 0 ? { nuance } : {}),
    ...(examples.length > 0 ? { examples } : {}),
  };
}

async function runAiFill(props: NewCardModalProps, v: NewCardFormValues) {
  const ctx = v.context.trim();
  const res = await props.client.invoke('generate-expression', {
    expression: v.expression.trim(),
    ...(ctx.length > 0 ? { context: ctx } : {}),
  });
  props.onReportResult(res);
  return res;
}

async function saveCard(props: NewCardModalProps, v: NewCardFormValues): Promise<string | null> {
  const res = await props.client.invoke('create-card', buildInput(v));
  props.onReportResult(res);
  if (!res.ok) return `[${res.error.code}] ${res.error.message}`;
  await props.onRefreshStats();
  props.onNotify('info', `Saved "${res.value.expression}" to your bank.`);
  props.onClose();
  return null;
}

export function useNewCardModalForm(props: NewCardModalProps) {
  const [values, setValues] = useState<NewCardFormValues>(INITIAL);
  const [busy, setBusy] = useState<'ai' | 'save' | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const onText =
    (field: Exclude<keyof NewCardFormValues, 'style'>) =>
    (e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>): void => {
      setValues((prev) => ({ ...prev, [field]: e.target.value }));
    };
  const onStyle = (raw: string): void => {
    const next = parseRegisterStyle(raw);
    if (next !== null) setValues((prev) => ({ ...prev, style: next }));
  };
  const onAiFill = async (): Promise<void> => {
    if (values.expression.trim().length === 0 || busy !== null) return;
    setBusy('ai');
    setFormError(null);
    const res = await runAiFill(props, values);
    setBusy(null);
    if (!res.ok) setFormError(`[${res.error.code}] ${res.error.message}`);
    else
      setValues((p) => ({
        ...p,
        definition: res.value.definition,
        nuance: res.value.nuance ?? '',
        examplesText: res.value.examples.join('\n'),
        style: res.value.style,
      }));
  };
  const onSubmit = async (e: SyntheticEvent<HTMLFormElement>): Promise<void> => {
    e.preventDefault();
    if (busy !== null) return;
    if (values.expression.trim().length === 0 || values.definition.trim().length === 0) {
      setFormError('Expression and definition are required.');
      return;
    }
    setBusy('save');
    setFormError(null);
    const errText = await saveCard(props, values);
    setBusy(null);
    if (errText !== null) setFormError(errText);
  };
  const isDirty =
    values.expression !== INITIAL.expression ||
    values.context !== INITIAL.context ||
    values.definition !== INITIAL.definition ||
    values.nuance !== INITIAL.nuance ||
    values.examplesText !== INITIAL.examplesText ||
    values.style !== INITIAL.style;

  return { values, busy, formError, isDirty, onText, onStyle, onAiFill, onSubmit };
}
