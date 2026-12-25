import { useId, type ChangeEvent, type ReactElement } from 'react';
import { CustomSelect } from '../components/CustomSelect';
import { SETTINGS_TOGGLE_TRACK_CLS } from './settingsStyles';

export function ToggleRow(
  p: Readonly<{
    label: string;
    description: string;
    checked: boolean;
    onChange: (e: ChangeEvent<HTMLInputElement>) => void;
    bordered?: boolean;
  }>,
): ReactElement {
  const id = useId();
  const borderCls =
    p.bordered === true ? 'pt-3 border-t border-gray-200/60 dark:border-gray-800/80' : 'py-1';
  return (
    <div className={`flex items-center justify-between gap-4 ${borderCls}`}>
      <div className="min-w-0">
        <label
          htmlFor={id}
          className="block text-sm font-medium text-gray-900 dark:text-gray-100 cursor-pointer"
        >
          {p.label}
        </label>
        <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">{p.description}</p>
      </div>
      <div className="relative inline-flex items-center shrink-0">
        <input
          id={id}
          type="checkbox"
          checked={p.checked}
          onChange={p.onChange}
          className="peer absolute inset-0 w-full h-full opacity-0 cursor-pointer z-10 m-0"
        />
        <div aria-hidden="true" className={SETTINGS_TOGGLE_TRACK_CLS} />
      </div>
    </div>
  );
}

export function SelectRow(
  p: Readonly<{
    label: string;
    description: string;
    value: string;
    options: readonly (readonly [string, string])[];
    onChange: (value: string) => void;
    bordered?: boolean;
  }>,
): ReactElement {
  const id = useId();
  const borderCls =
    p.bordered === true ? 'pt-3 border-t border-gray-200/60 dark:border-gray-800/80' : '';
  return (
    <div className={`flex items-center justify-between gap-4 ${borderCls}`}>
      <div>
        <label htmlFor={id} className="block text-sm font-medium text-gray-900 dark:text-gray-100">
          {p.label}
        </label>
        <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">{p.description}</p>
      </div>
      <CustomSelect
        id={id}
        ariaLabel={p.label}
        value={p.value}
        options={p.options.map(([value, label]) => ({ value, label }))}
        onChange={p.onChange}
        className="w-44 shrink-0"
      />
    </div>
  );
}
