import { useEffect, useRef, useState } from 'react';
import type { ReactElement, ReactNode, SyntheticEvent } from 'react';
import type { CreateCardInput } from '../../shared/contracts/cards';
import type { DomainError } from '../../shared/contracts/errors';
import type { Result } from '../../shared/contracts/result';
import type { IpcClient } from '../boundary/ipc-client';
import type { ToastKind } from '../shell/types';

export type NewCardFormProps = Readonly<{
  client: IpcClient;
  onReportResult: <T>(result: Result<T>) => void;
  onNotify: (kind: ToastKind, message: string) => void;
  onRefreshStats: () => Promise<void>;
  onQueryChange: (query: string) => void;
  submitSignal: number;
  clearSignal: number;
}>;
type ShellProps = Readonly<{
  formProps: NewCardFormProps;
  label: string;
  error: string | null;
  busy: string | null;
  onSubmit: () => void;
  onClear: () => void;
  children: ReactNode;
}>;
export const formatError = (e: DomainError): string => `[${e.code}] ${e.message}`;
export const joinQuery = (parts: readonly string[]): string =>
  parts
    .map((p) => p.trim())
    .filter(Boolean)
    .join(' ');

export function useCardFormRunner<M extends string>(props: NewCardFormProps) {
  const [busy, setBusy] = useState<M | 'save' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = async <T,>(mode: M | 'save', fn: () => Promise<Result<T>>, onOk: (v: T) => void) => {
    setBusy(mode);
    setError(null);
    const res = await fn();
    props.onReportResult(res);
    setBusy(null);
    if (!res.ok) setError(formatError(res.error));
    else onOk(res.value);
  };
  const saveCard = (input: CreateCardInput, onSaved: () => void) => {
    void run(
      'save',
      () => props.client.invoke('create-card', input),
      (card) => {
        void props.onRefreshStats();
        props.onNotify('info', `Saved "${card.expression}" to your bank.`);
        onSaved();
      },
    );
  };
  return { busy, error, setError, run, saveCard };
}

export function CardFormShell(p: ShellProps): ReactElement {
  const { submitSignal: sub, clearSignal: clr } = p.formProps;
  const ref = useRef({ onSubmit: p.onSubmit, onClear: p.onClear, s: sub, c: clr });
  ref.current = { ...ref.current, onSubmit: p.onSubmit, onClear: p.onClear };
  useEffect(() => {
    if (sub !== ref.current.s) {
      ref.current.s = sub;
      ref.current.onSubmit();
    }
    if (clr !== ref.current.c) {
      ref.current.c = clr;
      ref.current.onClear();
    }
  }, [sub, clr]);
  const onSubmit = (e: SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();
    p.onSubmit();
  };
  return (
    <form className="modal-form col-gap" aria-label={p.label} onSubmit={onSubmit}>
      {p.error !== null ? (
        <div className="modal-alert" role="alert" data-testid="new-card-form-error">
          {p.error}
        </div>
      ) : null}
      {p.children}
      <div className="row-gap">
        <button type="submit" className="btn-primary" disabled={p.busy !== null}>
          {p.busy === 'save' ? 'Saving...' : 'Save Card'}
        </button>
        <button type="button" disabled={p.busy !== null} onClick={p.onClear}>
          Clear
        </button>
      </div>
    </form>
  );
}
