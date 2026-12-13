import { Eraser, Loader2, Save, Sparkles } from 'lucide-react';
import { useEffect, useId, useRef } from 'react';
import type { ReactElement, ReactNode, SyntheticEvent } from 'react';
import type { CardKind, CreateCardInput } from '../../shared/contracts/cards';
import type { DomainError } from '../../shared/contracts/errors';
import type { Result } from '../../shared/contracts/result';
import type { IpcClient } from '../boundary/ipc-client';
import { CustomSelect, type SelectOption } from '../components/CustomSelect';
import type { ToastKind } from '../shell/types';
import { useNewCardDrafts } from './draftStore';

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

export const FORM_LABEL_CLS =
  'block text-xs font-bold text-gray-500 dark:text-gray-400 uppercase tracking-wider';
export const FORM_INPUT_CLS =
  'w-full px-4 py-2.5 bg-gray-50 dark:bg-[#1f2028] border border-gray-200 dark:border-gray-700 rounded-xl text-sm text-gray-800 dark:text-gray-200 placeholder:text-gray-400 dark:placeholder:text-gray-500 focus:bg-white dark:focus:bg-[#1f2028] focus:border-purple-500 focus:ring-2 focus:ring-purple-500/20 outline-none transition-all shadow-2xs disabled:opacity-50';
export const FORM_TEXTAREA_CLS = `${FORM_INPUT_CLS} resize-none leading-relaxed`;
export const FORM_SURFACE_CLS =
  'p-4 bg-gray-50/70 dark:bg-[#1a1b23]/60 rounded-2xl border border-gray-200/80 dark:border-gray-800 shadow-2xs';
export const FORM_SECTION_CLS = `${FORM_SURFACE_CLS} space-y-3`;
export const FORM_ALERT_CLS =
  'px-3.5 py-2.5 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 text-xs font-medium text-red-600 dark:text-red-400';
export const FORM_ADD_BTN_CLS =
  'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold text-gray-600 dark:text-gray-300 bg-white dark:bg-[#1f2028] border border-dashed border-gray-300 dark:border-gray-700 hover:border-purple-400 hover:text-purple-600 dark:hover:text-purple-400 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed';
export const FORM_REMOVE_BTN_CLS =
  'inline-flex items-center justify-center p-2 rounded-xl text-gray-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed shrink-0';

const SELECT_TRIGGER_CLS =
  'w-full inline-flex items-center justify-between gap-2 px-4 py-2.5 bg-gray-50 dark:bg-[#1f2028] border border-gray-200 dark:border-gray-700 rounded-xl text-sm font-medium text-gray-800 dark:text-gray-200 hover:border-gray-300 dark:hover:border-gray-600 focus:bg-white dark:focus:bg-[#1f2028] focus:border-purple-500 focus:ring-2 focus:ring-purple-500/20 outline-none transition-all shadow-2xs cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed';
const AI_BTN_CLS =
  'inline-flex items-center gap-2 px-5 py-2.5 bg-purple-600 hover:bg-purple-700 dark:bg-purple-500 dark:hover:bg-purple-400 monochrome:bg-gray-800 monochrome:hover:bg-black dark:monochrome:bg-gray-100 dark:monochrome:hover:bg-white text-white dark:monochrome:text-gray-900 rounded-xl text-sm font-bold transition-colors disabled:opacity-50 disabled:cursor-not-allowed shadow-md cursor-pointer shrink-0';
const SAVE_BTN_CLS =
  'inline-flex items-center gap-2 px-6 py-2.5 bg-gray-800 hover:bg-gray-900 dark:bg-gray-700 dark:hover:bg-gray-600 text-white rounded-xl text-sm font-semibold transition-colors shadow-sm disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer';
const CLEAR_BTN_CLS =
  'inline-flex items-center gap-2 px-4 py-2.5 bg-gray-100 hover:bg-gray-200 dark:bg-gray-800 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-300 rounded-xl text-sm font-medium transition-colors disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer';

export const formatError = (e: DomainError): string => `[${e.code}] ${e.message}`;
export const joinQuery = (parts: readonly string[]): string =>
  parts
    .map((p) => p.trim())
    .filter(Boolean)
    .join(' ');

export function FormField(p: Readonly<{ label: string; children: ReactNode }>): ReactElement {
  return (
    <label className="block space-y-1.5">
      <span className={FORM_LABEL_CLS}>{p.label}</span>
      {p.children}
    </label>
  );
}

export function SelectField(
  p: Readonly<{
    label: string;
    value: string;
    options: readonly SelectOption[];
    placeholder?: string;
    onChange: (value: string) => void;
  }>,
): ReactElement {
  const id = useId();
  return (
    <div className="block space-y-1.5">
      <label htmlFor={id} className={FORM_LABEL_CLS}>
        {p.label}
      </label>
      <CustomSelect
        id={id}
        ariaLabel={p.label}
        value={p.value}
        options={p.options}
        {...(p.placeholder !== undefined ? { placeholder: p.placeholder } : {})}
        triggerClassName={SELECT_TRIGGER_CLS}
        onChange={p.onChange}
      />
    </div>
  );
}

export function AiAssistButton(
  p: Readonly<{
    busy: boolean;
    disabled: boolean;
    idleLabel: string;
    busyLabel: string;
    onClick: () => void;
  }>,
): ReactElement {
  return (
    <button type="button" className={AI_BTN_CLS} disabled={p.disabled} onClick={p.onClick}>
      {p.busy ? (
        <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
      ) : (
        <Sparkles className="w-4 h-4" aria-hidden="true" />
      )}
      {p.busy ? p.busyLabel : p.idleLabel}
    </button>
  );
}

export function useCardFormRunner(kind: CardKind, props: NewCardFormProps) {
  const { statusByKind, setBusy: setStoreBusy, setError: setStoreError } = useNewCardDrafts();
  const { busy, error } = statusByKind[kind];
  const setError = (msg: string | null) => {
    setStoreError(kind, msg);
  };
  const run = async <T,>(mode: string, fn: () => Promise<Result<T>>, onOk: (v: T) => void) => {
    setStoreBusy(kind, mode);
    setStoreError(kind, null);
    const res = await fn();
    props.onReportResult(res);
    setStoreBusy(kind, null);
    if (!res.ok) setStoreError(kind, formatError(res.error));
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
    <form
      className="flex flex-col gap-5 pb-6 animate-in fade-in duration-300"
      aria-label={p.label}
      onSubmit={onSubmit}
    >
      {p.error !== null ? (
        <div className={FORM_ALERT_CLS} role="alert" data-testid="new-card-form-error">
          {p.error}
        </div>
      ) : null}
      {p.children}
      <div className="flex items-center gap-3 pt-1">
        <button type="submit" className={SAVE_BTN_CLS} disabled={p.busy !== null}>
          <Save className="w-4 h-4" aria-hidden="true" />
          {p.busy === 'save' ? 'Saving...' : 'Save Card'}
        </button>
        <button
          type="button"
          className={CLEAR_BTN_CLS}
          disabled={p.busy !== null}
          onClick={p.onClear}
        >
          <Eraser className="w-4 h-4" aria-hidden="true" />
          Clear
        </button>
      </div>
    </form>
  );
}
