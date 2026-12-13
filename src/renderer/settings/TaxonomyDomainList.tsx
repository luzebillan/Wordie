import { useState, type ReactElement } from 'react';
import { TaxonomyTagBadge, taxonomyTagKey } from '../components/TaxonomyTagBadge';
import { SETTINGS_CARD_CLS } from './settingsStyles';
import type { DomainGroup, TaxonomyCountItem, TaxonomyDeleteTarget } from './taxonomyHelpers';
import {
  DomainMigrateForm,
  FieldMigrateForm,
  type DomainMigrateHandler,
  type FieldMigrateHandler,
} from './TaxonomyMigrateForms';
import { RowActionButtons } from './TaxonomyRowControls';

type FieldRowProps = Readonly<{
  item: TaxonomyCountItem;
  fieldIndex: number;
  fieldCount: number;
  domains: readonly string[];
  disabled: boolean;
  isMigrating: boolean;
  onMoveField: (domain: string, fieldIndex: number, delta: -1 | 1) => void;
  onToggleMigrate: (key: string | null) => void;
  onMigrateField: FieldMigrateHandler;
  onRequestDelete: (target: TaxonomyDeleteTarget) => void;
}>;

function FieldRow(props: FieldRowProps): ReactElement {
  const { item, fieldIndex, fieldCount, disabled, isMigrating } = props;
  const tagKey = taxonomyTagKey(item);

  return (
    <li className="p-2.5 rounded-xl bg-white dark:bg-[#1f2028] border border-gray-200/80 dark:border-gray-800 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <TaxonomyTagBadge tag={{ domain: item.domain, field: item.field }} count={item.cardCount} />
        <RowActionButtons
          scopeLabel={`field ${item.domain} / ${item.field}`}
          migrateButtonText="Migrate"
          deleteButtonText="Delete"
          disableUp={fieldIndex === 0}
          disableDown={fieldIndex === fieldCount - 1}
          disabled={disabled}
          onMoveUp={() => {
            props.onMoveField(item.domain, fieldIndex, -1);
          }}
          onMoveDown={() => {
            props.onMoveField(item.domain, fieldIndex, 1);
          }}
          onToggleMigrate={() => {
            props.onToggleMigrate(isMigrating ? null : tagKey);
          }}
          onRequestDelete={() => {
            props.onRequestDelete({
              kind: 'field',
              domain: item.domain,
              field: item.field,
              cardCount: item.cardCount,
            });
          }}
        />
      </div>
      {isMigrating ? (
        <FieldMigrateForm
          item={item}
          domains={props.domains}
          disabled={disabled}
          onSubmit={props.onMigrateField}
          onCancel={() => {
            props.onToggleMigrate(null);
          }}
        />
      ) : null}
    </li>
  );
}

type DomainSectionProps = Readonly<{
  group: DomainGroup;
  domainIndex: number;
  domainCount: number;
  domains: readonly string[];
  disabled: boolean;
  migratingDomain: string | null;
  migratingFieldKey: string | null;
  onMoveDomain: (domainIndex: number, delta: -1 | 1) => void;
  onMoveField: (domain: string, fieldIndex: number, delta: -1 | 1) => void;
  onSelectMigratingDomain: (domain: string | null) => void;
  onSelectMigratingField: (key: string | null) => void;
  onMigrateDomain: DomainMigrateHandler;
  onMigrateField: FieldMigrateHandler;
  onRequestDelete: (target: TaxonomyDeleteTarget) => void;
}>;

type DomainHeaderProps = Readonly<{
  group: DomainGroup;
  domainIndex: number;
  domainCount: number;
  disabled: boolean;
  isMigratingDomain: boolean;
  onMoveDomain: (domainIndex: number, delta: -1 | 1) => void;
  onSelectMigratingDomain: (domain: string | null) => void;
  onRequestDelete: (target: TaxonomyDeleteTarget) => void;
}>;

function DomainSectionHeader(props: DomainHeaderProps): ReactElement {
  const { group, domainIndex, domainCount, disabled, isMigratingDomain } = props;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-gray-200/60 dark:border-gray-800/80">
      <div className="flex items-center gap-2 min-w-0">
        <strong className="text-sm font-bold text-gray-900 dark:text-white truncate">
          {group.domain}
        </strong>
        <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-purple-100 dark:bg-purple-900/40 text-purple-700 dark:text-purple-300 shrink-0">
          {String(group.totalCards)} cards
        </span>
      </div>
      <RowActionButtons
        scopeLabel={`domain ${group.domain}`}
        migrateButtonText="Migrate Domain"
        deleteButtonText="Delete Domain"
        disableUp={domainIndex === 0}
        disableDown={domainIndex === domainCount - 1}
        disabled={disabled}
        onMoveUp={() => {
          props.onMoveDomain(domainIndex, -1);
        }}
        onMoveDown={() => {
          props.onMoveDomain(domainIndex, 1);
        }}
        onToggleMigrate={() => {
          props.onSelectMigratingDomain(isMigratingDomain ? null : group.domain);
        }}
        onRequestDelete={() => {
          props.onRequestDelete({
            kind: 'domain',
            domain: group.domain,
            cardCount: group.totalCards,
          });
        }}
      />
    </div>
  );
}

function DomainSection(props: DomainSectionProps): ReactElement {
  const { group, domainIndex, domainCount, disabled } = props;
  const isMigratingDomain = props.migratingDomain === group.domain;
  return (
    <section
      className={SETTINGS_CARD_CLS}
      aria-label={`Domain ${group.domain}`}
      data-testid={`taxonomy-domain-${group.domain}`}
    >
      <DomainSectionHeader
        group={group}
        domainIndex={domainIndex}
        domainCount={domainCount}
        disabled={disabled}
        isMigratingDomain={isMigratingDomain}
        onMoveDomain={props.onMoveDomain}
        onSelectMigratingDomain={props.onSelectMigratingDomain}
        onRequestDelete={props.onRequestDelete}
      />
      {isMigratingDomain ? (
        <DomainMigrateForm
          fromDomain={group.domain}
          domains={props.domains}
          disabled={disabled}
          onSubmit={props.onMigrateDomain}
          onCancel={() => {
            props.onSelectMigratingDomain(null);
          }}
        />
      ) : null}
      <ul className="space-y-2 list-none m-0 p-0">
        {group.fields.map((fieldItem, fieldIndex) => (
          <FieldRow
            key={taxonomyTagKey(fieldItem)}
            item={fieldItem}
            fieldIndex={fieldIndex}
            fieldCount={group.fields.length}
            domains={props.domains}
            disabled={disabled}
            isMigrating={props.migratingFieldKey === taxonomyTagKey(fieldItem)}
            onMoveField={props.onMoveField}
            onToggleMigrate={props.onSelectMigratingField}
            onMigrateField={props.onMigrateField}
            onRequestDelete={props.onRequestDelete}
          />
        ))}
      </ul>
    </section>
  );
}

type TaxonomyDomainListProps = Readonly<{
  groups: readonly DomainGroup[];
  disabled: boolean;
  onMoveDomain: (domainIndex: number, delta: -1 | 1) => void;
  onMoveField: (domain: string, fieldIndex: number, delta: -1 | 1) => void;
  onMigrateDomain: DomainMigrateHandler;
  onMigrateField: FieldMigrateHandler;
  onRequestDelete: (target: TaxonomyDeleteTarget) => void;
}>;

export function TaxonomyDomainList(props: TaxonomyDomainListProps): ReactElement {
  const [migratingDomain, setMigratingDomain] = useState<string | null>(null);
  const [migratingFieldKey, setMigratingFieldKey] = useState<string | null>(null);
  const domains = props.groups.map((group) => group.domain);

  if (props.groups.length === 0) {
    return (
      <p
        data-testid="taxonomy-empty"
        className="text-xs text-gray-500 dark:text-gray-400 text-center py-6 rounded-xl border border-dashed border-gray-200 dark:border-gray-800"
      >
        No taxonomy domains or fields defined yet.
      </p>
    );
  }

  return (
    <div className="space-y-3" data-testid="taxonomy-domain-list">
      {props.groups.map((group, domainIndex) => (
        <DomainSection
          key={group.domain}
          group={group}
          domainIndex={domainIndex}
          domainCount={props.groups.length}
          domains={domains}
          disabled={props.disabled}
          migratingDomain={migratingDomain}
          migratingFieldKey={migratingFieldKey}
          onMoveDomain={props.onMoveDomain}
          onMoveField={props.onMoveField}
          onSelectMigratingDomain={(next) => {
            setMigratingDomain(next);
            if (next !== null) setMigratingFieldKey(null);
          }}
          onSelectMigratingField={(next) => {
            setMigratingFieldKey(next);
            if (next !== null) setMigratingDomain(null);
          }}
          onMigrateDomain={props.onMigrateDomain}
          onMigrateField={props.onMigrateField}
          onRequestDelete={props.onRequestDelete}
        />
      ))}
    </div>
  );
}
