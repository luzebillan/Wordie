import { useId, useState, type ReactElement, type SyntheticEvent } from 'react';
import {
  SETTINGS_COMPACT_INPUT_CLS,
  SETTINGS_LABEL_CLS,
  SETTINGS_PRIMARY_BTN_CLS,
  SETTINGS_SECONDARY_BTN_CLS,
} from './settingsStyles';
import type { TaxonomyCountItem } from './taxonomyHelpers';

export type DomainMigrateHandler = (fromDomain: string, toDomain: string) => Promise<boolean>;
export type FieldMigrateHandler = (
  domain: string,
  fromField: string,
  toField: string,
  targetDomain: string,
) => Promise<boolean>;

const MIGRATE_FORM_CLS =
  'flex flex-wrap items-end gap-2.5 p-3 rounded-xl bg-purple-50/60 dark:bg-purple-950/20 border border-purple-200/70 dark:border-purple-800/50';

type DomainInputProps = Readonly<{
  label: string;
  value: string;
  domains: readonly string[];
  disabled: boolean;
  onChange: (next: string) => void;
}>;

function DomainDatalistInput(props: DomainInputProps): ReactElement {
  const listId = useId();
  const inputId = useId();
  return (
    <div className="flex-1 min-w-[150px]">
      <label htmlFor={inputId} className={SETTINGS_LABEL_CLS}>
        {props.label}
      </label>
      <input
        id={inputId}
        type="text"
        list={listId}
        value={props.value}
        disabled={props.disabled}
        onChange={(event) => {
          props.onChange(event.target.value);
        }}
        className={SETTINGS_COMPACT_INPUT_CLS}
      />
      <datalist id={listId}>
        {props.domains.map((domain) => (
          <option key={domain} value={domain} />
        ))}
      </datalist>
    </div>
  );
}

type DomainMigrateFormProps = Readonly<{
  fromDomain: string;
  domains: readonly string[];
  disabled: boolean;
  onSubmit: DomainMigrateHandler;
  onCancel: () => void;
}>;

export function DomainMigrateForm(props: DomainMigrateFormProps): ReactElement {
  const [targetDomain, setTargetDomain] = useState(props.fromDomain);

  const handleSubmit = (event: SyntheticEvent<HTMLFormElement>): void => {
    event.preventDefault();
    void props.onSubmit(props.fromDomain, targetDomain).then((succeeded) => {
      if (succeeded) props.onCancel();
    });
  };

  return (
    <form className={MIGRATE_FORM_CLS} onSubmit={handleSubmit}>
      <DomainDatalistInput
        label={`Target domain for ${props.fromDomain}`}
        value={targetDomain}
        domains={props.domains}
        disabled={props.disabled}
        onChange={setTargetDomain}
      />
      <button type="submit" className={SETTINGS_PRIMARY_BTN_CLS} disabled={props.disabled}>
        Apply Domain Migration
      </button>
      <button
        type="button"
        className={SETTINGS_SECONDARY_BTN_CLS}
        disabled={props.disabled}
        onClick={props.onCancel}
      >
        Cancel
      </button>
    </form>
  );
}

type FieldMigrateFormProps = Readonly<{
  item: TaxonomyCountItem;
  domains: readonly string[];
  disabled: boolean;
  onSubmit: FieldMigrateHandler;
  onCancel: () => void;
}>;

export function FieldMigrateForm(props: FieldMigrateFormProps): ReactElement {
  const [targetDomain, setTargetDomain] = useState(props.item.domain);
  const [targetField, setTargetField] = useState(props.item.field);
  const fieldId = useId();

  const handleSubmit = (event: SyntheticEvent<HTMLFormElement>): void => {
    event.preventDefault();
    void props
      .onSubmit(props.item.domain, props.item.field, targetField, targetDomain)
      .then((succeeded) => {
        if (succeeded) props.onCancel();
      });
  };

  return (
    <form className={MIGRATE_FORM_CLS} onSubmit={handleSubmit}>
      <DomainDatalistInput
        label="Target domain"
        value={targetDomain}
        domains={props.domains}
        disabled={props.disabled}
        onChange={setTargetDomain}
      />
      <div className="flex-1 min-w-[150px]">
        <label htmlFor={fieldId} className={SETTINGS_LABEL_CLS}>
          Target field
        </label>
        <input
          id={fieldId}
          type="text"
          value={targetField}
          disabled={props.disabled}
          onChange={(event) => {
            setTargetField(event.target.value);
          }}
          className={SETTINGS_COMPACT_INPUT_CLS}
        />
      </div>
      <button type="submit" className={SETTINGS_PRIMARY_BTN_CLS} disabled={props.disabled}>
        Apply Field Migration
      </button>
      <button
        type="button"
        className={SETTINGS_SECONDARY_BTN_CLS}
        disabled={props.disabled}
        onClick={props.onCancel}
      >
        Cancel
      </button>
    </form>
  );
}
