import { z } from 'zod';
import type { TaxonomyTag } from '../../shared/contracts/cards';
import { err, ok, type Result } from '../../shared/contracts/result';
import type { DbHandle } from '../boundary/db/connection';
import * as Repo from '../boundary/db/repos/taxonomy-repo';

type Res<T> = Promise<Result<T>>;
type Upd = Readonly<{ updatedCards: number }>;
type UpsertIn = Readonly<TaxonomyTag & { sortOrder?: number }>;
type DelIn = Readonly<{ domain: string; field?: string }>;
type ReorderIn = Readonly<{ items: readonly Repo.TaxonomySortItem[] }>;
type MigDomIn = Readonly<{ fromDomain: string; toDomain: string }>;
type MigFldIn = Readonly<{
  domain: string;
  fromField: string;
  toField: string;
  targetDomain?: string;
}>;
type BatchIn = Readonly<{ mappings: readonly Repo.TagMigrationMapping[] }>;

const s = z.string().trim().min(1);
const ord = z.number().int().min(0);
const tag = z.object({ domain: s, field: s }).strict();
const upsertSch = z.object({ domain: s, field: s, sortOrder: ord.optional() }).strict();
const deleteSch = z.object({ domain: s, field: s.optional() }).strict();
const reorderSch = z
  .object({ items: z.array(z.object({ domain: s, field: s, sortOrder: ord }).strict()) })
  .strict();
const migDomSch = z.object({ fromDomain: s, toDomain: s }).strict();
const migFldSch = z
  .object({ domain: s, fromField: s, toField: s, targetDomain: s.optional() })
  .strict();
const batchSch = z
  .object({ mappings: z.array(z.object({ from: tag, to: tag.nullable() }).strict()) })
  .strict();

function parse<T>(schema: z.ZodType<T>, input: unknown): Result<T> {
  const r = schema.safeParse(input);
  if (r.success) return ok(r.data);
  const issues = r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
  return err({ code: 'VALIDATION_ERROR', message: 'Invalid taxonomy input', issues });
}
export const getTaxonomyCounts = (db: DbHandle): Res<readonly Repo.TaxonomyCountItem[]> =>
  Repo.listTaxonomyCounts(db);
export async function upsertTaxonomyField(db: DbHandle, input: UpsertIn): Res<TaxonomyTag> {
  const p = parse(upsertSch, input);
  if (!p.ok) return p;
  const { domain, field, sortOrder } = p.value;
  return Repo.upsertTaxonomyField(db, {
    domain,
    field,
    ...(sortOrder !== undefined ? { sortOrder } : {}),
  });
}
export async function deleteTaxonomyField(
  db: DbHandle,
  input: DelIn,
): Res<Readonly<{ deletedCount: number }>> {
  const p = parse(deleteSch, input);
  if (!p.ok) return p;
  const { domain, field } = p.value;
  return Repo.deleteTaxonomyField(db, { domain, ...(field !== undefined ? { field } : {}) });
}
export async function reorderTaxonomyFields(
  db: DbHandle,
  input: ReorderIn,
): Res<Readonly<{ updatedCount: number }>> {
  const p = parse(reorderSch, input);
  return p.ok ? Repo.reorderTaxonomyFields(db, p.value.items) : p;
}
export async function migrateGlossaryDomain(db: DbHandle, input: MigDomIn): Res<Upd> {
  const p = parse(migDomSch, input);
  return p.ok ? Repo.migrateGlossaryDomain(db, p.value) : p;
}
export async function migrateGlossaryField(db: DbHandle, input: MigFldIn): Res<Upd> {
  const p = parse(migFldSch, input);
  if (!p.ok) return p;
  const { domain, fromField, toField, targetDomain } = p.value;
  return Repo.migrateGlossaryField(db, {
    domain,
    fromField,
    toField,
    ...(targetDomain !== undefined ? { targetDomain } : {}),
  });
}
export const getOrphanedGlossaryTags = (db: DbHandle): Res<readonly Repo.OrphanedTagItem[]> =>
  Repo.getOrphanedGlossaryTags(db);
export async function batchMigrateGlossaryTags(db: DbHandle, input: BatchIn): Res<Upd> {
  const p = parse(batchSch, input);
  return p.ok ? Repo.batchMigrateGlossaryTags(db, p.value.mappings) : p;
}
export const seedDefaultTaxonomyIfNeeded = (
  db: DbHandle,
): Res<Readonly<{ seeded: boolean; addedCount: number }>> => Repo.seedDefaultTaxonomyIfNeeded(db);
export const restoreDefaultTaxonomy = (db: DbHandle): Res<Readonly<{ addedCount: number }>> =>
  Repo.restoreDefaultTaxonomy(db);
