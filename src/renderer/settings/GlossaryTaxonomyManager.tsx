import { AlertTriangle, FolderTree, Plus, RotateCcw } from 'lucide-react';
import { useId, useState, type ReactElement, type SyntheticEvent } from 'react';
import { ConfirmDialog } from '../components/ConfirmDialog';
import {
  SETTINGS_ALERT_CLS,
  SETTINGS_CARD_CLS,
  SETTINGS_COMPACT_INPUT_CLS,
  SETTINGS_LABEL_CLS,
  SETTINGS_PRIMARY_BTN_CLS,
  SETTINGS_SECONDARY_BTN_CLS,
  SETTINGS_SECTION_HEADER_CLS,
} from './settingsStyles';
import { TaxonomyDomainList } from './TaxonomyDomainList';
import { TaxonomyOrphanSection } from './TaxonomyOrphanSection';
import type { TaxonomyDeleteTarget } from './taxonomyHelpers';
import { useTaxonomyManager, type TaxonomyManagerProps } from './useTaxonomyManager';

type AddFieldFormProps = Readonly<{
  domains: readonly string[];
  disabled: boolean;
  onAdd: (domain: string, field: string) => Promise<boolean>;
}>;

function TaxonomyTextInput(
  p: Readonly<{
    label: string;
    placeholder: string;
    value: string;
    disabled: boolean;
    listId?: string;
    onChange: (value: string) => void;
  }>,
): ReactElement {
  const id = useId();
  return (
    <div className="flex-1 min-w-[160px]">
      <label htmlFor={id} className={SETTINGS_LABEL_CLS}>
        {p.label}
      </label>
      <input
        id={id}
        type="text"
        list={p.listId}
        placeholder={p.placeholder}
        value={p.value}
        disabled={p.disabled}
        onChange={(event) => {
          p.onChange(event.target.value);
        }}
        className={SETTINGS_COMPACT_INPUT_CLS}
      />
    </div>
  );
}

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
    <fieldset className={SETTINGS_CARD_CLS}>
      <legend className="sr-only">Add Domain / Field</legend>
      <div className={SETTINGS_SECTION_HEADER_CLS} aria-hidden="true">
        <span className="w-2 h-2 rounded-full bg-purple-500" />
        <span>Add Domain / Field</span>
      </div>
      <form className="flex flex-wrap items-end gap-3" onSubmit={handleSubmit}>
        <TaxonomyTextInput
          label="Domain"
          placeholder="e.g. Technology"
          value={domain}
          disabled={props.disabled}
          listId={listId}
          onChange={setDomain}
        />
        <datalist id={listId}>
          {props.domains.map((existingDomain) => (
            <option key={existingDomain} value={existingDomain} />
          ))}
        </datalist>
        <TaxonomyTextInput
          label="Field"
          placeholder="e.g. Machine Learning"
          value={field}
          disabled={props.disabled}
          onChange={setField}
        />
        <button type="submit" className={SETTINGS_PRIMARY_BTN_CLS} disabled={props.disabled}>
          <Plus className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Add Field</span>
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
  if (manager.loading) {
    return (
      <p role="status" className="text-xs text-gray-500 dark:text-gray-400 py-4 text-center">
        Loading taxonomy...
      </p>
    );
  }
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
    <div className="space-y-4" data-testid="glossary-taxonomy-manager">
      <div className="flex items-center justify-between gap-3 pb-3 border-b border-gray-200/70 dark:border-gray-800">
        <div className="flex items-center gap-2">
          <FolderTree className="w-4 h-4 text-purple-600 dark:text-purple-400" aria-hidden="true" />
          <h3 className="text-sm font-bold text-gray-900 dark:text-white m-0">Glossary Taxonomy</h3>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={disabled}
            onClick={() => {
              void manager.restoreDefaults();
            }}
            className={SETTINGS_SECONDARY_BTN_CLS}
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Restore Defaults</span>
          </button>
          <button
            type="button"
            disabled={disabled}
            onClick={() => {
              void manager.refresh();
            }}
            className={SETTINGS_SECONDARY_BTN_CLS}
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{manager.loading ? 'Loading...' : 'Refresh'}</span>
          </button>
        </div>
      </div>
      {manager.errorText !== null ? (
        <div className={SETTINGS_ALERT_CLS} role="alert" data-testid="taxonomy-error">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{manager.errorText}</span>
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
