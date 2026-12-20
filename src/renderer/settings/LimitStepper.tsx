import { Infinity as InfinityIcon } from 'lucide-react';
import { useId, useRef, useState, type ReactElement } from 'react';
import { CLOZE_PREFETCH_LOOKAHEAD } from '../../domain/srs';
import { saveSettingsPatch, type SettingsTabBaseProps } from './constants';

const STEP_BUTTON =
  'size-9 cursor-pointer hover:bg-gray-100 dark:hover:bg-gray-700 disabled:cursor-not-allowed disabled:opacity-30 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-purple-500';

type StepperProps = SettingsTabBaseProps &
  Readonly<{
    field: 'sketchExcerptCount' | 'clozeLookahead' | 'clozeConcurrency';
    label: string;
    hint: string;
    name: string;
    min: number;
    max?: number;
  }>;

function useLimit(props: StepperProps) {
  const saved = props.settings[props.field];
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lastCount = useRef(CLOZE_PREFETCH_LOOKAHEAD);
  const unlimited = saved === null;
  const value = draft ?? (unlimited ? '' : String(saved));
  const count = Number(value);
  const inRange = (n: number) =>
    Number.isSafeInteger(n) && n >= props.min && n <= (props.max ?? Number.MAX_SAFE_INTEGER);
  const valid = value !== '' && inRange(count);
  const save = async (next: number | null) => {
    setDraft(null);
    if (next === saved || saving) return;
    if (next === null && saved !== null) lastCount.current = valid ? count : saved;
    setSaving(true);
    setError(await saveSettingsPatch(props, { [props.field]: next }, props.label + ' saved.'));
    setSaving(false);
  };
  const toggle = () => save(unlimited ? lastCount.current : null);
  return {
    value,
    count,
    valid,
    saving,
    error,
    save,
    setDraft,
    setError,
    unlimited,
    toggle,
    inRange,
  };
}

function LimitInput({
  id,
  props,
  model,
}: Readonly<{
  id: string;
  props: StepperProps;
  model: ReturnType<typeof useLimit>;
}>): ReactElement {
  const { value, valid, count, unlimited, saving, save, setDraft, setError } = model;
  return (
    <input
      id={id}
      className="w-16 border-x border-gray-200 bg-transparent text-center text-sm tabular-nums dark:border-gray-700 focus:outline-none focus:ring-2 focus:ring-inset focus:ring-purple-500 [&::-webkit-inner-spin-button]:appearance-none"
      type="number"
      min={props.min}
      max={props.max}
      step={1}
      required={!unlimited}
      disabled={unlimited}
      placeholder={unlimited ? 'All' : undefined}
      readOnly={saving}
      value={value}
      aria-describedby={id + '-hint'}
      aria-invalid={!unlimited && !valid}
      onFocus={(e) => {
        e.currentTarget.select();
      }}
      onChange={(e) => {
        setDraft(e.currentTarget.value);
        setError(null);
      }}
      onBlur={() => {
        if (valid) void save(count);
        else
          setError(
            props.max === undefined
              ? 'Enter 0 or a positive whole number within the safe integer range.'
              : 'Enter a whole number from ' + String(props.min) + ' to ' + String(props.max) + '.',
          );
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') {
          e.stopPropagation();
          setDraft(null);
          setError(null);
        }
      }}
    />
  );
}

export function LimitStepper(props: StepperProps): ReactElement {
  const id = useId();
  const model = useLimit(props);
  const { count, valid, saving, error, save, unlimited, toggle, inRange } = model;
  const button = (delta: -1 | 1) => (
    <button
      type="button"
      className={STEP_BUTTON}
      aria-label={(delta === 1 ? 'Increase ' : 'Decrease ') + props.name}
      disabled={saving || !valid || !inRange(count + delta)}
      onMouseDown={(event) => {
        event.preventDefault();
      }}
      onClick={() => void save(count + delta)}
    >
      {delta === 1 ? '+' : '−'}
    </button>
  );
  return (
    <div className="flex items-center justify-between gap-4">
      <div>
        <label htmlFor={id} className="block text-sm font-medium text-gray-900 dark:text-gray-100">
          {props.label}
        </label>
        <p id={id + '-hint'} className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
          {props.hint}
        </p>
        {error !== null && (
          <p role="alert" className="mt-1 text-xs text-red-600">
            {error}
          </p>
        )}
      </div>
      <div className="flex shrink-0 overflow-hidden rounded-lg border border-gray-200 bg-white text-gray-900 dark:border-gray-700 dark:bg-[#1f2028] dark:text-gray-100">
        {button(-1)}
        <LimitInput id={id} props={props} model={model} />
        {button(1)}
        {props.field === 'clozeLookahead' && (
          <button
            type="button"
            className={`${STEP_BUTTON} flex items-center justify-center border-l border-gray-200 dark:border-gray-700 aria-pressed:bg-purple-600 aria-pressed:text-white`}
            aria-label="Prefetch all remaining exercises"
            title="Prefetch all remaining exercises"
            aria-pressed={unlimited}
            disabled={saving}
            onMouseDown={(e) => {
              e.preventDefault();
            }}
            onClick={() => void toggle()}
          >
            <InfinityIcon size={19} aria-hidden="true" />
          </button>
        )}
      </div>
    </div>
  );
}
