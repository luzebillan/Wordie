import { useState, type ReactElement } from 'react';
import { TaxonomyTagBadge, taxonomyTagKey } from '../components/TaxonomyTagBadge';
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
  const label = `field ${item.domain} / ${item.field}`;

  return (
    <li className="settings-taxonomy-field col-gap">
      <div className="row-between">
        <TaxonomyTagBadge tag={{ domain: item.domain, field: item.field }} count={item.cardCount} />
        <RowActionButtons
          scopeLabel={label}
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

function DomainSectionHeader(
  props: Readonly<{
    group: DomainGroup;
    domainIndex: number;
    domainCount: number;
    disabled: boolean;
    isMigratingDomain: boolean;
    onMoveDomain: (domainIndex: number, delta: -1 | 1) => void;
    onSelectMigratingDomain: (domain: string | null) => void;
    onRequestDelete: (target: TaxonomyDeleteTarget) => void;
  }>,
): ReactElement {
  const { group, domainIndex, domainCount, disabled, isMigratingDomain } = props;
  return (
    <div className="row-between">
      <strong>
        {group.domain} ({String(group.totalCards)} cards)
      </strong>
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
      className="settings-group col-gap"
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
      <ul className="settings-taxonomy-list col-gap">
        {group.fields.map((fieldItem, fieldIndex) => {
          const key = taxonomyTagKey(fieldItem);
          return (
            <FieldRow
              key={key}
              item={fieldItem}
              fieldIndex={fieldIndex}
              fieldCount={group.fields.length}
              domains={props.domains}
              disabled={disabled}
              isMigrating={props.migratingFieldKey === key}
              onMoveField={props.onMoveField}
              onToggleMigrate={props.onSelectMigratingField}
              onMigrateField={props.onMigrateField}
              onRequestDelete={props.onRequestDelete}
            />
          );
        })}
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
    return <p data-testid="taxonomy-empty">No taxonomy domains or fields defined yet.</p>;
  }

  return (
    <div className="col-gap" data-testid="taxonomy-domain-list">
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
