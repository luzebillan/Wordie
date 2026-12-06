import type { TaxonomyTag } from '../../shared/contracts/cards';
import type { IpcChannelMap } from '../../shared/contracts/ipc';
import { taxonomyTagKey } from '../components/TaxonomyTagBadge';

export type TaxonomyCountItem = IpcChannelMap['get-taxonomy-counts']['res'][number];
export type OrphanedTagItem = IpcChannelMap['get-orphaned-glossary-tags']['res'][number];
export type TaxonomySortItem = IpcChannelMap['reorder-taxonomy-fields']['req']['items'][number];
export type TagMigrationMapping =
  IpcChannelMap['batch-migrate-glossary-tags']['req']['mappings'][number];

export type DomainGroup = Readonly<{
  domain: string;
  totalCards: number;
  fields: readonly TaxonomyCountItem[];
}>;

export type TaxonomyDeleteTarget =
  | Readonly<{ kind: 'domain'; domain: string; cardCount: number }>
  | Readonly<{ kind: 'field'; domain: string; field: string; cardCount: number }>;

export type OrphanActionDraft = Readonly<{
  selection: string;
  customDomain: string;
  customField: string;
}>;

export const ORPHAN_REMOVE_VALUE = '__remove__';
export const ORPHAN_CUSTOM_VALUE = '__custom__';

export const EMPTY_ORPHAN_DRAFT: OrphanActionDraft = {
  selection: '',
  customDomain: '',
  customField: '',
};

export function groupTaxonomyByDomain(items: readonly TaxonomyCountItem[]): readonly DomainGroup[] {
  const byDomain = new Map<string, TaxonomyCountItem[]>();
  for (const item of items) {
    const existing = byDomain.get(item.domain);
    if (existing === undefined) {
      byDomain.set(item.domain, [item]);
    } else {
      existing.push(item);
    }
  }
  const groups: DomainGroup[] = [];
  for (const [domain, fields] of byDomain) {
    const totalCards = fields.reduce((sum, fieldItem) => sum + fieldItem.cardCount, 0);
    groups.push({ domain, totalCards, fields });
  }
  return groups;
}

export function nextTaxonomySortOrder(items: readonly TaxonomyCountItem[]): number {
  let maxOrder = -1;
  for (const item of items) {
    if (item.sortOrder > maxOrder) maxOrder = item.sortOrder;
  }
  return maxOrder + 1;
}

function flattenGroupsToSortItems(groups: readonly DomainGroup[]): readonly TaxonomySortItem[] {
  const result: TaxonomySortItem[] = [];
  let sortOrder = 0;
  for (const group of groups) {
    for (const fieldItem of group.fields) {
      result.push({ domain: fieldItem.domain, field: fieldItem.field, sortOrder });
      sortOrder += 1;
    }
  }
  return result;
}

export function buildReorderedDomainItems(
  groups: readonly DomainGroup[],
  domainIndex: number,
  delta: -1 | 1,
): readonly TaxonomySortItem[] | null {
  const targetIndex = domainIndex + delta;
  const current = groups[domainIndex];
  const neighbor = groups[targetIndex];
  if (current === undefined || neighbor === undefined) return null;
  const reordered = [...groups];
  reordered[domainIndex] = neighbor;
  reordered[targetIndex] = current;
  return flattenGroupsToSortItems(reordered);
}

export function buildReorderedFieldItems(
  groups: readonly DomainGroup[],
  domain: string,
  fieldIndex: number,
  delta: -1 | 1,
): readonly TaxonomySortItem[] | null {
  const targetIndex = fieldIndex + delta;
  const updatedGroups: DomainGroup[] = [];
  let swapped = false;
  for (const group of groups) {
    if (group.domain !== domain) {
      updatedGroups.push(group);
      continue;
    }
    const current = group.fields[fieldIndex];
    const neighbor = group.fields[targetIndex];
    if (current === undefined || neighbor === undefined) return null;
    const nextFields = [...group.fields];
    nextFields[fieldIndex] = neighbor;
    nextFields[targetIndex] = current;
    updatedGroups.push({ ...group, fields: nextFields });
    swapped = true;
  }
  return swapped ? flattenGroupsToSortItems(updatedGroups) : null;
}

type BuildMappingsResult =
  | Readonly<{ ok: true; mappings: readonly TagMigrationMapping[] }>
  | Readonly<{ ok: false; error: string }>;

function resolveOrphanTarget(
  draft: OrphanActionDraft,
  orphan: OrphanedTagItem,
  tagByKey: ReadonlyMap<string, TaxonomyTag>,
): Readonly<{ ok: true; to: TaxonomyTag | null }> | Readonly<{ ok: false; error: string }> {
  if (draft.selection === ORPHAN_REMOVE_VALUE) return { ok: true, to: null };
  if (draft.selection === ORPHAN_CUSTOM_VALUE) {
    const customDomain = draft.customDomain.trim();
    const customField = draft.customField.trim();
    if (customDomain.length === 0 || customField.length === 0) {
      return {
        ok: false,
        error: `Custom target domain and field are required for "${orphan.domain} / ${orphan.field}".`,
      };
    }
    return { ok: true, to: { domain: customDomain, field: customField } };
  }
  const existingTarget = tagByKey.get(draft.selection);
  if (existingTarget === undefined) {
    return {
      ok: false,
      error: `Selected target tag is invalid for "${orphan.domain} / ${orphan.field}".`,
    };
  }
  return { ok: true, to: existingTarget };
}

export function buildOrphanMappings(
  orphans: readonly OrphanedTagItem[],
  drafts: Readonly<Record<string, OrphanActionDraft>>,
  availableItems: readonly TaxonomyCountItem[],
): BuildMappingsResult {
  const tagByKey = new Map<string, TaxonomyTag>();
  for (const item of availableItems) {
    const tag: TaxonomyTag = { domain: item.domain, field: item.field };
    tagByKey.set(taxonomyTagKey(tag), tag);
  }
  const mappings: TagMigrationMapping[] = [];
  for (const orphan of orphans) {
    const key = taxonomyTagKey(orphan);
    const draft = drafts[key];
    if (draft === undefined || draft.selection.length === 0) continue;
    const resolved = resolveOrphanTarget(draft, orphan, tagByKey);
    if (!resolved.ok) return resolved;
    mappings.push({
      from: { domain: orphan.domain, field: orphan.field },
      to: resolved.to,
    });
  }
  if (mappings.length === 0) {
    return { ok: false, error: 'Choose at least one remap target or removal action to apply.' };
  }
  return { ok: true, mappings };
}
