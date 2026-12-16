import { useId, useState, type ReactElement } from 'react';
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
    max: number;
  }>;

function useLimit(props: StepperProps) {
  const saved = props.settings[props.field];
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const value = draft ?? String(saved);
  const count = Number(value);
  const valid = Number.isInteger(count) && count >= props.min && count <= props.max;
  const save = async (next: number) => {
    setDraft(null);
    if (next === saved || saving) return;
    setSaving(true);
    setError(await saveSettingsPatch(props, { [props.field]: next }, props.label + ' saved.'));
    setSaving(false);
  };
  return { value, count, valid, saving, error, save, setDraft, setError };
}

export function LimitStepper(props: StepperProps): ReactElement {
  const id = useId();
  const { value, count, valid, saving, error, save, setDraft, setError } = useLimit(props);
  const button = (delta: -1 | 1) => (
    <button
      type="button"
      className={STEP_BUTTON}
      aria-label={(delta === 1 ? 'Increase ' : 'Decrease ') + props.name}
      disabled={saving || !valid || count + delta < props.min || count + delta > props.max}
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
        <input
          id={id}
          className="w-11 border-x border-gray-200 bg-transparent text-center text-sm tabular-nums dark:border-gray-700 focus:outline-none focus:ring-2 focus:ring-inset focus:ring-purple-500 [&::-webkit-inner-spin-button]:appearance-none"
          type="number"
          min={props.min}
          max={props.max}
          step={1}
          required
          readOnly={saving}
          value={value}
          aria-describedby={id + '-hint'}
          aria-invalid={!valid}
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
                'Enter a whole number from ' + String(props.min) + ' to ' + String(props.max) + '.',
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
        {button(1)}
      </div>
    </div>
  );
}
