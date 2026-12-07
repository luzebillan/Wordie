import { ChevronDown, Plus, Trash2 } from 'lucide-react';
import type { ReactElement } from 'react';
import {
  FORM_ADD_BTN_CLS,
  FORM_INPUT_CLS,
  FORM_LABEL_CLS,
  FORM_REMOVE_BTN_CLS,
  FORM_SECTION_CLS,
  FORM_TEXTAREA_CLS,
  FormField,
} from '../new-cards/formHelpers';
import type { IndexedEntry } from './cardEditModel';

export type SelectSpec<T extends string> = readonly [readonly T[], (raw: string) => T | null];

const SELECT_CLS =
  'w-full appearance-none pl-4 pr-10 py-2.5 bg-gray-50 dark:bg-[#1f2028] border border-gray-200 dark:border-gray-700 rounded-xl text-sm font-medium text-gray-800 dark:text-gray-200 focus:bg-white dark:focus:bg-[#1f2028] focus:border-purple-500 focus:ring-2 focus:ring-purple-500/20 outline-none transition-all shadow-2xs cursor-pointer disabled:opacity-50';

export function renderEditText(
  label: string,
  value: string,
  disabled: boolean,
  onInput: (val: string) => void,
  rows?: number,
): ReactElement {
  const onChange = (e: Readonly<{ target: Readonly<{ value: string }> }>) => {
    onInput(e.target.value);
  };
  const control =
    rows !== undefined ? (
      <textarea
        rows={rows}
        className={FORM_TEXTAREA_CLS}
        value={value}
        disabled={disabled}
        onChange={onChange}
      />
    ) : (
      <input className={FORM_INPUT_CLS} value={value} disabled={disabled} onChange={onChange} />
    );
  return <FormField label={label}>{control}</FormField>;
}

export function renderEditSelect<T extends string>(
  label: string,
  value: T,
  [options, parse]: SelectSpec<T>,
  disabled: boolean,
  onSelect: (next: T) => void,
): ReactElement {
  return (
    <FormField label={label}>
      <div className="relative">
        <select
          className={SELECT_CLS}
          value={value}
          disabled={disabled}
          onChange={(e) => {
            const parsed = parse(e.target.value);
            if (parsed !== null) onSelect(parsed);
          }}
        >
          {options.map((opt) => (
            <option key={opt} value={opt}>
              {opt}
            </option>
          ))}
        </select>
        <ChevronDown
          className="w-4 h-4 text-gray-400 pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2"
          aria-hidden="true"
        />
      </div>
    </FormField>
  );
}

export function renderEditList(
  [legend, itemLabel, addLabel]: readonly [string, string, string],
  items: readonly IndexedEntry[],
  disabled: boolean,
  allocId: () => number,
  onChange: (next: readonly IndexedEntry[]) => void,
): ReactElement {
  return (
    <fieldset className="border-0 p-0 m-0 space-y-2">
      <legend className={FORM_LABEL_CLS}>{legend}</legend>
      <div className={FORM_SECTION_CLS}>
        {items.map((item, idx) => (
          <div key={item.id} className="flex items-center gap-2">
            <input
              className={FORM_INPUT_CLS}
              aria-label={`${itemLabel} ${String(idx + 1)}`}
              value={item.value}
              disabled={disabled}
              onChange={(e) => {
                onChange(
                  items.map((x) => (x.id === item.id ? { ...x, value: e.target.value } : x)),
                );
              }}
            />
            <button
              type="button"
              className={FORM_REMOVE_BTN_CLS}
              aria-label={`Remove ${itemLabel.toLowerCase()} ${String(idx + 1)}`}
              disabled={disabled || items.length <= 1}
              onClick={() => {
                onChange(items.filter((x) => x.id !== item.id));
              }}
            >
              <Trash2 className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        ))}
        <button
          type="button"
          className={FORM_ADD_BTN_CLS}
          disabled={disabled}
          onClick={() => {
            onChange([...items, { id: allocId(), value: '' }]);
          }}
        >
          <Plus className="w-3.5 h-3.5" aria-hidden="true" />
          {addLabel}
        </button>
      </div>
    </fieldset>
  );
}
