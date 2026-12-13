import { taxonomyTagKey } from '../components/TaxonomyTagBadge';
import type { SettingsSlotProps } from '../shell/types';
import { formatSettingsError } from './constants';
import {
  nextTaxonomySortOrder,
  type TagMigrationMapping,
  type TaxonomyCountItem,
  type TaxonomyDeleteTarget,
  type TaxonomySortItem,
} from './taxonomyHelpers';

export type TaxonomyActionContext = Pick<
  SettingsSlotProps,
  'client' | 'onReportResult' | 'onNotify'
> &
  Readonly<{ isMounted: () => boolean }>;

export async function invokeUpsertTaxonomyField(
  ctx: TaxonomyActionContext,
  existingItems: readonly TaxonomyCountItem[],
  domain: string,
  field: string,
): Promise<string | null> {
  const exists = existingItems.some(
    (item) => taxonomyTagKey(item) === taxonomyTagKey({ domain, field }),
  );
  const payload = exists
    ? { domain, field }
    : { domain, field, sortOrder: nextTaxonomySortOrder(existingItems) };
  const res = await ctx.client.invoke('upsert-taxonomy-field', payload);
  if (!ctx.isMounted()) return null;
  ctx.onReportResult(res);
  if (!res.ok) return formatSettingsError(res.error);
  ctx.onNotify('info', `Saved taxonomy field "${res.value.domain} / ${res.value.field}".`);
  return null;
}

export async function invokeReorderTaxonomyFields(
  ctx: TaxonomyActionContext,
  items: readonly TaxonomySortItem[],
): Promise<string | null> {
  const res = await ctx.client.invoke('reorder-taxonomy-fields', { items });
  if (!ctx.isMounted()) return null;
  ctx.onReportResult(res);
  if (!res.ok) return formatSettingsError(res.error);
  ctx.onNotify('info', 'Taxonomy order updated.');
  return null;
}

export async function invokeDeleteTaxonomyTarget(
  ctx: TaxonomyActionContext,
  target: TaxonomyDeleteTarget,
): Promise<string | null> {
  const payload =
    target.kind === 'domain'
      ? { domain: target.domain }
      : { domain: target.domain, field: target.field };
  const res = await ctx.client.invoke('delete-taxonomy-field', payload);
  if (!ctx.isMounted()) return null;
  ctx.onReportResult(res);
  if (!res.ok) return formatSettingsError(res.error);
  const label = target.kind === 'domain' ? target.domain : `${target.domain} / ${target.field}`;
  ctx.onNotify(
    'info',
    `Deleted "${label}" (${String(res.value.deletedCount)} taxonomy entries removed).`,
  );
  return null;
}

export async function invokeMigrateGlossaryDomain(
  ctx: TaxonomyActionContext,
  fromDomain: string,
  toDomain: string,
): Promise<string | null> {
  const res = await ctx.client.invoke('migrate-glossary-domain', { fromDomain, toDomain });
  if (!ctx.isMounted()) return null;
  ctx.onReportResult(res);
  if (!res.ok) return formatSettingsError(res.error);
  ctx.onNotify(
    'info',
    `Migrated domain "${fromDomain}" to "${toDomain}" (${String(res.value.updatedCards)} cards updated).`,
  );
  return null;
}

export async function invokeMigrateGlossaryField(
  ctx: TaxonomyActionContext,
  domain: string,
  fromField: string,
  toField: string,
  targetDomain: string,
): Promise<string | null> {
  const payload =
    targetDomain === domain
      ? { domain, fromField, toField }
      : { domain, fromField, toField, targetDomain };
  const res = await ctx.client.invoke('migrate-glossary-field', payload);
  if (!ctx.isMounted()) return null;
  ctx.onReportResult(res);
  if (!res.ok) return formatSettingsError(res.error);
  ctx.onNotify(
    'info',
    `Migrated field "${domain} / ${fromField}" to "${targetDomain} / ${toField}" (${String(res.value.updatedCards)} cards updated).`,
  );
  return null;
}

export async function invokeBatchMigrateOrphans(
  ctx: TaxonomyActionContext,
  mappings: readonly TagMigrationMapping[],
): Promise<string | null> {
  const res = await ctx.client.invoke('batch-migrate-glossary-tags', { mappings });
  if (!ctx.isMounted()) return null;
  ctx.onReportResult(res);
  if (!res.ok) return formatSettingsError(res.error);
  ctx.onNotify('info', `Processed orphan tags (${String(res.value.updatedCards)} cards updated).`);
  return null;
}

export async function invokeRestoreDefaultTaxonomy(
  ctx: TaxonomyActionContext,
): Promise<string | null> {
  const res = await ctx.client.invoke('restore-default-taxonomy');
  if (!ctx.isMounted()) return null;
  ctx.onReportResult(res);
  if (!res.ok) return formatSettingsError(res.error);
  const count = res.value.addedCount;
  ctx.onNotify(
    'info',
    count > 0
      ? `Restored ${String(count)} default taxonomy fields.`
      : 'All default taxonomy fields are already present.',
  );
  return null;
}
