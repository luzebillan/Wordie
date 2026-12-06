import { useState, type ReactElement, type SyntheticEvent } from 'react';
import { TaxonomyTagBadge, taxonomyTagKey } from '../components/TaxonomyTagBadge';
import {
  buildOrphanMappings,
  EMPTY_ORPHAN_DRAFT,
  ORPHAN_CUSTOM_VALUE,
  ORPHAN_REMOVE_VALUE,
  type OrphanActionDraft,
  type OrphanedTagItem,
  type TagMigrationMapping,
  type TaxonomyCountItem,
} from './taxonomyHelpers';

type OrphanRowProps = Readonly<{
  orphan: OrphanedTagItem;
  draft: OrphanActionDraft;
  availableItems: readonly TaxonomyCountItem[];
  disabled: boolean;
  onChange: (next: OrphanActionDraft) => void;
}>;

function OrphanRow(props: OrphanRowProps): ReactElement {
  const { orphan, draft, availableItems, disabled, onChange } = props;
  const label = `${orphan.domain} / ${orphan.field}`;

  return (
    <li className="settings-taxonomy-field col-gap">
      <div className="row-between">
        <TaxonomyTagBadge
          tag={{ domain: orphan.domain, field: orphan.field }}
          count={orphan.cardCount}
        />
        <select
          aria-label={`Action for orphan ${label}`}
          value={draft.selection}
          disabled={disabled}
          onChange={(event) => {
            onChange({ ...draft, selection: event.target.value });
          }}
        >
          <option value="">Keep (skip)</option>
          <option value={ORPHAN_REMOVE_VALUE}>Remove tag from cards</option>
          {availableItems.map((item) => {
            const key = taxonomyTagKey(item);
            return (
              <option key={key} value={key}>
                Remap to {item.domain} / {item.field}
              </option>
            );
          })}
          <option value={ORPHAN_CUSTOM_VALUE}>Remap to custom tag...</option>
        </select>
      </div>
      {draft.selection === ORPHAN_CUSTOM_VALUE ? (
        <div className="row-gap">
          <input
            type="text"
            aria-label={`Custom domain for ${label}`}
            placeholder="Target domain"
            value={draft.customDomain}
            disabled={disabled}
            onChange={(event) => {
              onChange({ ...draft, customDomain: event.target.value });
            }}
          />
          <input
            type="text"
            aria-label={`Custom field for ${label}`}
            placeholder="Target field"
            value={draft.customField}
            disabled={disabled}
            onChange={(event) => {
              onChange({ ...draft, customField: event.target.value });
            }}
          />
        </div>
      ) : null}
    </li>
  );
}

type TaxonomyOrphanSectionProps = Readonly<{
  orphans: readonly OrphanedTagItem[];
  availableItems: readonly TaxonomyCountItem[];
  disabled: boolean;
  onValidationError: (message: string) => void;
  onApplyMappings: (mappings: readonly TagMigrationMapping[]) => Promise<boolean>;
}>;

export function TaxonomyOrphanSection(props: TaxonomyOrphanSectionProps): ReactElement {
  const [drafts, setDrafts] = useState<Readonly<Record<string, OrphanActionDraft>>>({});

  const updateDraft = (key: string, next: OrphanActionDraft): void => {
    setDrafts((previous) => ({ ...previous, [key]: next }));
  };

  const handleSubmit = (event: SyntheticEvent<HTMLFormElement>): void => {
    event.preventDefault();
    const built = buildOrphanMappings(props.orphans, drafts, props.availableItems);
    if (!built.ok) {
      props.onValidationError(built.error);
      return;
    }
    void props.onApplyMappings(built.mappings).then((succeeded) => {
      if (succeeded) setDrafts({});
    });
  };

  return (
    <fieldset className="settings-group col-gap" data-testid="taxonomy-orphans-section">
      <legend>Orphaned Glossary Tags ({String(props.orphans.length)})</legend>
      {props.orphans.length === 0 ? (
        <p data-testid="taxonomy-orphans-empty">No orphaned glossary tags found.</p>
      ) : (
        <form className="col-gap" onSubmit={handleSubmit}>
          <p>
            These tags are referenced by glossary cards but are missing from the taxonomy list.
            Remap them to a valid tag or remove them from affected cards.
          </p>
          <ul className="settings-taxonomy-list col-gap">
            {props.orphans.map((orphan) => {
              const key = taxonomyTagKey(orphan);
              const draft = drafts[key] ?? EMPTY_ORPHAN_DRAFT;
              return (
                <OrphanRow
                  key={key}
                  orphan={orphan}
                  draft={draft}
                  availableItems={props.availableItems}
                  disabled={props.disabled}
                  onChange={(next) => {
                    updateDraft(key, next);
                  }}
                />
              );
            })}
          </ul>
          <div className="modal-actions">
            <button type="submit" className="btn-primary" disabled={props.disabled}>
              Apply Orphan Changes
            </button>
          </div>
        </form>
      )}
    </fieldset>
  );
}
