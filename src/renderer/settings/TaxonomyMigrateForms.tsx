import { useId, useState, type ReactElement, type SyntheticEvent } from 'react';
import type { TaxonomyCountItem } from './taxonomyHelpers';

export type DomainMigrateHandler = (fromDomain: string, toDomain: string) => Promise<boolean>;
export type FieldMigrateHandler = (
  domain: string,
  fromField: string,
  toField: string,
  targetDomain: string,
) => Promise<boolean>;

type DomainInputProps = Readonly<{
  label: string;
  value: string;
  domains: readonly string[];
  disabled: boolean;
  onChange: (next: string) => void;
}>;

function DomainDatalistInput(props: DomainInputProps): ReactElement {
  const listId = useId();
  return (
    <>
      <label className="settings-grow">
        {props.label}
        <input
          type="text"
          list={listId}
          value={props.value}
          disabled={props.disabled}
          onChange={(event) => {
            props.onChange(event.target.value);
          }}
        />
      </label>
      <datalist id={listId}>
        {props.domains.map((domain) => (
          <option key={domain} value={domain} />
        ))}
      </datalist>
    </>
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
    <form className="settings-inline-form row-gap" onSubmit={handleSubmit}>
      <DomainDatalistInput
        label={`Target domain for ${props.fromDomain}`}
        value={targetDomain}
        domains={props.domains}
        disabled={props.disabled}
        onChange={setTargetDomain}
      />
      <button type="submit" className="btn-primary" disabled={props.disabled}>
        Apply Domain Migration
      </button>
      <button type="button" disabled={props.disabled} onClick={props.onCancel}>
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

  const handleSubmit = (event: SyntheticEvent<HTMLFormElement>): void => {
    event.preventDefault();
    void props
      .onSubmit(props.item.domain, props.item.field, targetField, targetDomain)
      .then((succeeded) => {
        if (succeeded) props.onCancel();
      });
  };

  return (
    <form className="settings-inline-form row-gap" onSubmit={handleSubmit}>
      <DomainDatalistInput
        label="Target domain"
        value={targetDomain}
        domains={props.domains}
        disabled={props.disabled}
        onChange={setTargetDomain}
      />
      <label className="settings-grow">
        Target field
        <input
          type="text"
          value={targetField}
          disabled={props.disabled}
          onChange={(event) => {
            setTargetField(event.target.value);
          }}
        />
      </label>
      <button type="submit" className="btn-primary" disabled={props.disabled}>
        Apply Field Migration
      </button>
      <button type="button" disabled={props.disabled} onClick={props.onCancel}>
        Cancel
      </button>
    </form>
  );
}
