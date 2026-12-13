import { AlertTriangle, Check } from 'lucide-react';
import { useState, type ReactElement, type SyntheticEvent } from 'react';
import { TaxonomyTagBadge, taxonomyTagKey } from '../components/TaxonomyTagBadge';
import {
  SETTINGS_CARD_CLS,
  SETTINGS_COMPACT_INPUT_CLS,
  SETTINGS_PRIMARY_BTN_CLS,
  SETTINGS_SECTION_HEADER_CLS,
  SETTINGS_SELECT_CLS,
} from './settingsStyles';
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

const ORPHAN_WARN_CARD_CLS =
  'p-4 rounded-xl bg-amber-50/70 dark:bg-amber-950/25 border border-amber-200/80 dark:border-amber-800/60 space-y-3 m-0';

type OrphanRowProps = Readonly<{
  orphan: OrphanedTagItem;
  draft: OrphanActionDraft;
  availableItems: readonly TaxonomyCountItem[];
  disabled: boolean;
  onChange: (next: OrphanActionDraft) => void;
}>;

function OrphanCustomInputs(
  p: Readonly<{
    label: string;
    draft: OrphanActionDraft;
    disabled: boolean;
    onChange: (next: OrphanActionDraft) => void;
  }>,
): ReactElement {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
      <input
        type="text"
        aria-label={`Custom domain for ${p.label}`}
        placeholder="Target domain"
        value={p.draft.customDomain}
        disabled={p.disabled}
        onChange={(event) => {
          p.onChange({ ...p.draft, customDomain: event.target.value });
        }}
        className={SETTINGS_COMPACT_INPUT_CLS}
      />
      <input
        type="text"
        aria-label={`Custom field for ${p.label}`}
        placeholder="Target field"
        value={p.draft.customField}
        disabled={p.disabled}
        onChange={(event) => {
          p.onChange({ ...p.draft, customField: event.target.value });
        }}
        className={SETTINGS_COMPACT_INPUT_CLS}
      />
    </div>
  );
}

function OrphanRow(props: OrphanRowProps): ReactElement {
  const { orphan, draft, availableItems, disabled, onChange } = props;
  const label = `${orphan.domain} / ${orphan.field}`;

  return (
    <li className="p-2.5 rounded-xl bg-white dark:bg-[#1f2028] border border-amber-200/70 dark:border-amber-800/50 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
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
          className={SETTINGS_SELECT_CLS}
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
        <OrphanCustomInputs label={label} draft={draft} disabled={disabled} onChange={onChange} />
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

function OrphanListForm(
  p: Readonly<{
    orphans: readonly OrphanedTagItem[];
    availableItems: readonly TaxonomyCountItem[];
    drafts: Readonly<Record<string, OrphanActionDraft>>;
    disabled: boolean;
    onUpdateDraft: (key: string, next: OrphanActionDraft) => void;
    onSubmit: (event: SyntheticEvent<HTMLFormElement>) => void;
  }>,
): ReactElement {
  return (
    <form className="space-y-3" onSubmit={p.onSubmit}>
      <p className="text-xs text-amber-900 dark:text-amber-200">
        These tags are referenced by glossary cards but are missing from the taxonomy list. Remap
        them to a valid tag or remove them from affected cards.
      </p>
      <ul className="space-y-2 list-none m-0 p-0">
        {p.orphans.map((orphan) => {
          const key = taxonomyTagKey(orphan);
          return (
            <OrphanRow
              key={key}
              orphan={orphan}
              draft={p.drafts[key] ?? EMPTY_ORPHAN_DRAFT}
              availableItems={p.availableItems}
              disabled={p.disabled}
              onChange={(next) => {
                p.onUpdateDraft(key, next);
              }}
            />
          );
        })}
      </ul>
      <div className="flex justify-end pt-1">
        <button type="submit" className={SETTINGS_PRIMARY_BTN_CLS} disabled={p.disabled}>
          <Check className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Apply Orphan Changes</span>
        </button>
      </div>
    </form>
  );
}

export function TaxonomyOrphanSection(props: TaxonomyOrphanSectionProps): ReactElement {
  const [drafts, setDrafts] = useState<Readonly<Record<string, OrphanActionDraft>>>({});
  const hasOrphans = props.orphans.length > 0;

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
    <fieldset
      className={hasOrphans ? ORPHAN_WARN_CARD_CLS : SETTINGS_CARD_CLS}
      data-testid="taxonomy-orphans-section"
    >
      <legend className="sr-only">Orphaned Glossary Tags ({String(props.orphans.length)})</legend>
      <div className={SETTINGS_SECTION_HEADER_CLS} aria-hidden="true">
        {hasOrphans ? (
          <AlertTriangle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
        ) : (
          <span className="w-2 h-2 rounded-full bg-emerald-500" />
        )}
        <span>Orphaned Glossary Tags ({String(props.orphans.length)})</span>
      </div>
      {!hasOrphans ? (
        <p
          data-testid="taxonomy-orphans-empty"
          className="text-xs text-gray-500 dark:text-gray-400"
        >
          No orphaned glossary tags found.
        </p>
      ) : (
        <OrphanListForm
          orphans={props.orphans}
          availableItems={props.availableItems}
          drafts={drafts}
          disabled={props.disabled}
          onUpdateDraft={updateDraft}
          onSubmit={handleSubmit}
        />
      )}
    </fieldset>
  );
}
