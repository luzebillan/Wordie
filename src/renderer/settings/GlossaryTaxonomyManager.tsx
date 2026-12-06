import { useId, useState, type ReactElement, type SyntheticEvent } from 'react';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { TaxonomyDomainList } from './TaxonomyDomainList';
import { TaxonomyOrphanSection } from './TaxonomyOrphanSection';
import type { TaxonomyDeleteTarget } from './taxonomyHelpers';
import { useTaxonomyManager, type TaxonomyManagerProps } from './useTaxonomyManager';

type AddFieldFormProps = Readonly<{
  domains: readonly string[];
  disabled: boolean;
  onAdd: (domain: string, field: string) => Promise<boolean>;
}>;

function AddTaxonomyFieldForm(props: AddFieldFormProps): ReactElement {
  const [domain, setDomain] = useState('');
  const [field, setField] = useState('');
  const listId = useId();

  const handleSubmit = (event: SyntheticEvent<HTMLFormElement>): void => {
    event.preventDefault();
    void props.onAdd(domain, field).then((succeeded) => {
      if (succeeded) {
        setDomain('');
        setField('');
      }
    });
  };

  return (
    <fieldset className="settings-group col-gap">
      <legend>Add Domain / Field</legend>
      <form className="settings-inline-form row-gap" onSubmit={handleSubmit}>
        <label className="settings-grow">
          Domain
          <input
            type="text"
            list={listId}
            placeholder="e.g. Technology"
            value={domain}
            disabled={props.disabled}
            onChange={(event) => {
              setDomain(event.target.value);
            }}
          />
        </label>
        <datalist id={listId}>
          {props.domains.map((existingDomain) => (
            <option key={existingDomain} value={existingDomain} />
          ))}
        </datalist>
        <label className="settings-grow">
          Field
          <input
            type="text"
            placeholder="e.g. Machine Learning"
            value={field}
            disabled={props.disabled}
            onChange={(event) => {
              setField(event.target.value);
            }}
          />
        </label>
        <button type="submit" className="btn-primary" disabled={props.disabled}>
          Add Field
        </button>
      </form>
    </fieldset>
  );
}

function describeDeleteTarget(target: TaxonomyDeleteTarget): Readonly<{
  title: string;
  description: string;
}> {
  if (target.kind === 'domain') {
    return {
      title: `Delete domain "${target.domain}"?`,
      description: `Remove domain "${target.domain}" and all its taxonomy fields (${String(target.cardCount)} card tag references will become orphaned until remapped).`,
    };
  }
  return {
    title: `Delete field "${target.domain} / ${target.field}"?`,
    description: `Remove "${target.domain} / ${target.field}" from taxonomy (${String(target.cardCount)} card tag references will become orphaned until remapped).`,
  };
}

function TaxonomyContent({
  manager,
  disabled,
}: Readonly<{ manager: ReturnType<typeof useTaxonomyManager>; disabled: boolean }>): ReactElement {
  if (manager.loading) return <p role="status">Loading taxonomy...</p>;
  return (
    <>
      <TaxonomyDomainList
        groups={manager.groups}
        disabled={disabled}
        onMoveDomain={manager.moveDomain}
        onMoveField={manager.moveField}
        onMigrateDomain={manager.migrateDomain}
        onMigrateField={manager.migrateField}
        onRequestDelete={manager.setDeleteTarget}
      />
      <TaxonomyOrphanSection
        orphans={manager.orphans}
        availableItems={manager.items}
        disabled={disabled}
        onValidationError={manager.setErrorText}
        onApplyMappings={manager.applyOrphanMappings}
      />
    </>
  );
}

export function GlossaryTaxonomyManager(props: TaxonomyManagerProps): ReactElement {
  const manager = useTaxonomyManager(props);
  const domains = manager.groups.map((group) => group.domain);
  const disabled = manager.busy || manager.loading;
  const deleteCopy =
    manager.deleteTarget !== null ? describeDeleteTarget(manager.deleteTarget) : null;

  return (
    <div className="col-gap" data-testid="glossary-taxonomy-manager">
      <div className="row-between">
        <h3>Glossary Taxonomy</h3>
        <button
          type="button"
          disabled={disabled}
          onClick={() => {
            void manager.refresh();
          }}
        >
          {manager.loading ? 'Loading...' : 'Refresh'}
        </button>
      </div>
      {manager.errorText !== null ? (
        <div className="modal-alert" role="alert" data-testid="taxonomy-error">
          {manager.errorText}
        </div>
      ) : null}
      <AddTaxonomyFieldForm domains={domains} disabled={disabled} onAdd={manager.addField} />
      <TaxonomyContent manager={manager} disabled={disabled} />
      {deleteCopy !== null ? (
        <ConfirmDialog
          title={deleteCopy.title}
          description={deleteCopy.description}
          confirmLabel="Delete"
          busy={manager.busy}
          onConfirm={manager.confirmDelete}
          onCancel={() => {
            manager.setDeleteTarget(null);
          }}
        />
      ) : null}
    </div>
  );
}
