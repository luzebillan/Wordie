import { sql } from 'kysely';
import { resolveTaxonomyTag } from '../../../../domain/cards/taxonomy';
import type { TaxonomyTag } from '../../../../shared/contracts/cards';
import { err, ok, type Result } from '../../../../shared/contracts/result';
import { DEFAULT_TAXONOMY_ENTRIES } from '../../../../shared/contracts/taxonomy';
import type { DbHandle, DbTransaction } from '../connection';
import { toDbError } from '../migrations';
import { syncCardsFts } from './cards-repo';

export type TaxonomyCountItem = Readonly<TaxonomyTag & { sortOrder: number; cardCount: number }>;
export type TaxonomySortItem = Readonly<TaxonomyTag & { sortOrder: number }>;
export type OrphanedTagItem = Readonly<TaxonomyTag & { cardCount: number }>;
export type TagMigrationMapping = Readonly<{ from: TaxonomyTag; to: TaxonomyTag | null }>;

type Res<T> = Promise<Result<T>>;
type Updated = Readonly<{ updatedCards: number }>;
type UpsertInput = Readonly<TaxonomyTag & { sortOrder?: number }>;
type DeleteInput = Readonly<{ domain: string; field?: string }>;
type MigrateDom = Readonly<{ fromDomain: string; toDomain: string }>;
type MigrateFld = Readonly<{
  domain: string;
  fromField: string;
  toField: string;
  targetDomain?: string;
}>;

const CNT = sql<number>`COUNT(c.card_id)`.as('cardCount');
const reqText = (value: string, path: string): Result<string> => {
  const s = value.trim();
  const message = `${path} must not be empty`;
  return s.length > 0
    ? ok(s)
    : err({ code: 'VALIDATION_ERROR', issues: [{ path, message }], message });
};
const reqTag = (t: TaxonomyTag, pfx = ''): Result<TaxonomyTag> => {
  const d = reqText(t.domain, `${pfx}domain`);
  if (!d.ok) return d;
  const f = reqText(t.field, `${pfx}field`);
  return f.ok ? ok({ domain: d.value, field: f.value }) : f;
};

const remapTagInTx = async (
  trx: DbTransaction,
  from: TaxonomyTag,
  to: TaxonomyTag | null,
  affected: Set<number>,
): Promise<void> => {
  const { domain: fd, field: ff } = from;
  if (to !== null && fd === to.domain && ff === to.field) return;
  const srcQ = trx.selectFrom('taxonomy_fields').select('sort_order');
  const src = await srcQ.where('domain', '=', fd).where('field', '=', ff).executeTakeFirst();
  if (to !== null) {
    const tf = { domain: to.domain, field: to.field, sort_order: src?.sort_order ?? 0 };
    const ins = trx.insertInto('taxonomy_fields').values(tf);
    await ins.onConflict((o) => o.columns(['domain', 'field']).doNothing()).execute();
  }
  const ctQ = trx.selectFrom('card_tags').select('card_id');
  const rows = await ctQ.where('domain', '=', fd).where('field', '=', ff).execute();
  for (const r of rows) affected.add(r.card_id);
  if (to !== null && rows.length > 0) {
    const vals = rows.map((r) => ({ card_id: r.card_id, domain: to.domain, field: to.field }));
    const ins = trx.insertInto('card_tags').values(vals);
    await ins.onConflict((o) => o.columns(['card_id', 'domain', 'field']).doNothing()).execute();
  }
  await trx.deleteFrom('card_tags').where('domain', '=', fd).where('field', '=', ff).execute();
  const delTf = trx.deleteFrom('taxonomy_fields').where('domain', '=', fd);
  await delTf.where('field', '=', ff).execute();
};

const runMigration = (
  db: DbHandle,
  action: string,
  work: (trx: DbTransaction, affected: Set<number>) => Promise<void>,
): Res<Updated> =>
  db.runTransaction(action, async (trx) => {
    const affected = new Set<number>();
    await work(trx, affected);
    const synced = await syncCardsFts(trx, [...affected]);
    return synced.ok ? ok({ updatedCards: affected.size }) : synced;
  });
export const listTaxonomyCounts = async (db: DbHandle): Res<readonly TaxonomyCountItem[]> => {
  try {
    const base = db.kysely
      .selectFrom('taxonomy_fields as t')
      .leftJoin('card_tags as c', (j) =>
        j.onRef('c.domain', '=', 't.domain').onRef('c.field', '=', 't.field'),
      );
    const rows = await base
      .select(['t.domain as domain', 't.field as field', 't.sort_order as sortOrder', CNT])
      .groupBy(['t.domain', 't.field', 't.sort_order'])
      .orderBy('t.sort_order')
      .orderBy('t.domain')
      .orderBy('t.field')
      .execute();
    return ok(rows);
  } catch (cause: unknown) {
    return toDbError('list_taxonomy_counts', cause);
  }
};
export const upsertTaxonomyField = async (db: DbHandle, input: UpsertInput): Res<TaxonomyTag> => {
  const tag = reqTag(input);
  if (!tag.ok) return tag;
  return db.runTransaction('upsert_taxonomy_field', async (trx) => {
    const existing = await trx.selectFrom('taxonomy_fields').select(['domain', 'field']).execute();
    const resolved = resolveTaxonomyTag(existing, tag.value);
    if (!resolved.ok) return resolved;
    const { domain, field } = resolved.value;
    // Settings assigns a new sort position to spellings it doesn't recognize.
    const reused = domain !== tag.value.domain || field !== tag.value.field;
    const { sortOrder } = input;
    const row = { domain, field, sort_order: sortOrder ?? 0 };
    const ins = trx.insertInto('taxonomy_fields').values(row);
    const q =
      sortOrder === undefined || reused
        ? ins.onConflict((o) => o.columns(['domain', 'field']).doNothing())
        : ins.onConflict((o) =>
            o.columns(['domain', 'field']).doUpdateSet({ sort_order: sortOrder }),
          );
    await q.execute();
    return ok({ domain, field });
  });
};
export const deleteTaxonomyField = async (
  db: DbHandle,
  input: DeleteInput,
): Res<Readonly<{ deletedCount: number }>> => {
  const dom = reqText(input.domain, 'domain');
  if (!dom.ok) return dom;
  const fld = input.field === undefined ? ok(undefined) : reqText(input.field, 'field');
  if (!fld.ok) return fld;
  return db.runTransaction('delete_taxonomy_field', async (trx) => {
    let tagQ = trx.selectFrom('card_tags').select('card_id').where('domain', '=', dom.value);
    let delQ = trx.deleteFrom('taxonomy_fields').where('domain', '=', dom.value);
    if (fld.value !== undefined) {
      tagQ = tagQ.where('field', '=', fld.value);
      delQ = delQ.where('field', '=', fld.value);
    }
    const affected = (await tagQ.execute()).map((r) => r.card_id);
    const delRes = await delQ.executeTakeFirst();
    const synced = await syncCardsFts(trx, affected);
    return synced.ok ? ok({ deletedCount: Number(delRes.numDeletedRows) }) : synced;
  });
};
export const reorderTaxonomyFields = async (
  db: DbHandle,
  items: readonly TaxonomySortItem[],
): Res<Readonly<{ updatedCount: number }>> => {
  if (items.length === 0) return ok({ updatedCount: 0 });
  return db.runTransaction('reorder_taxonomy_fields', async (trx) => {
    let updatedCount = 0;
    for (const { domain, field, sortOrder } of items) {
      const u = trx.updateTable('taxonomy_fields').set({ sort_order: sortOrder });
      const r = await u.where('domain', '=', domain).where('field', '=', field).executeTakeFirst();
      updatedCount += Number(r.numUpdatedRows);
    }
    return ok({ updatedCount });
  });
};
export const migrateGlossaryDomain = async (db: DbHandle, input: MigrateDom): Res<Updated> => {
  const from = reqText(input.fromDomain, 'fromDomain');
  if (!from.ok) return from;
  const to = reqText(input.toDomain, 'toDomain');
  if (!to.ok) return to;
  if (from.value === to.value) return ok({ updatedCards: 0 });
  return runMigration(db, 'migrate_glossary_domain', async (trx, affected) => {
    const tfQ = trx.selectFrom('taxonomy_fields').select('field');
    const ctQ = trx.selectFrom('card_tags').select('field').distinct();
    const tf = await tfQ.where('domain', '=', from.value).execute();
    const ct = await ctQ.where('domain', '=', from.value).execute();
    for (const field of new Set([...tf.map((r) => r.field), ...ct.map((r) => r.field)])) {
      await remapTagInTx(trx, { domain: from.value, field }, { domain: to.value, field }, affected);
    }
  });
};
export const migrateGlossaryField = async (db: DbHandle, input: MigrateFld): Res<Updated> => {
  const from = reqTag({ domain: input.domain, field: input.fromField });
  if (!from.ok) return from;
  const to = reqTag({ domain: input.targetDomain ?? input.domain, field: input.toField });
  if (!to.ok) return to;
  return runMigration(db, 'migrate_glossary_field', (trx, affected) =>
    remapTagInTx(trx, from.value, to.value, affected),
  );
};
export const getOrphanedGlossaryTags = async (db: DbHandle): Res<readonly OrphanedTagItem[]> => {
  try {
    const base = db.kysely
      .selectFrom('card_tags as c')
      .leftJoin('taxonomy_fields as t', (j) =>
        j.onRef('t.domain', '=', 'c.domain').onRef('t.field', '=', 'c.field'),
      );
    const rows = await base
      .select(['c.domain as domain', 'c.field as field', CNT])
      .where('t.domain', 'is', null)
      .groupBy(['c.domain', 'c.field'])
      .orderBy('c.domain')
      .orderBy('c.field')
      .execute();
    return ok(rows);
  } catch (cause: unknown) {
    return toDbError('get_orphaned_glossary_tags', cause);
  }
};
export const batchMigrateGlossaryTags = async (
  db: DbHandle,
  mappings: readonly TagMigrationMapping[],
): Res<Updated> => {
  if (mappings.length === 0) return ok({ updatedCards: 0 });
  const normalized: TagMigrationMapping[] = [];
  for (const m of mappings) {
    const from = reqTag(m.from, 'from.');
    if (!from.ok) return from;
    const to = m.to === null ? ok(null) : reqTag(m.to, 'to.');
    if (!to.ok) return to;
    normalized.push({ from: from.value, to: to.value });
  }
  return runMigration(db, 'batch_migrate_glossary_tags', async (trx, affected) => {
    for (const m of normalized) await remapTagInTx(trx, m.from, m.to, affected);
  });
};

const TAXONOMY_SEEDED_KEY = 'taxonomy_seeded';

const insertDefaultTaxonomyInTx = async (trx: DbTransaction): Promise<number> => {
  const before = await trx
    .selectFrom('taxonomy_fields')
    .select(sql<number>`COUNT(*)`.as('count'))
    .executeTakeFirstOrThrow();
  await trx
    .insertInto('taxonomy_fields')
    .values(
      DEFAULT_TAXONOMY_ENTRIES.map(({ domain, field, sortOrder }) => ({
        domain,
        field,
        sort_order: sortOrder,
      })),
    )
    .onConflict((o) => o.columns(['domain', 'field']).doNothing())
    .execute();
  await trx
    .insertInto('db_meta')
    .values({ key: TAXONOMY_SEEDED_KEY, value: '1' })
    .onConflict((o) => o.column('key').doUpdateSet({ value: '1' }))
    .execute();
  const after = await trx
    .selectFrom('taxonomy_fields')
    .select(sql<number>`COUNT(*)`.as('count'))
    .executeTakeFirstOrThrow();
  return after.count - before.count;
};

export const seedDefaultTaxonomyIfNeeded = async (
  db: DbHandle,
): Res<Readonly<{ seeded: boolean; addedCount: number }>> =>
  db.runTransaction<Readonly<{ seeded: boolean; addedCount: number }>>(
    'seed_default_taxonomy',
    async (trx) => {
      const marker = await trx
        .selectFrom('db_meta')
        .select('value')
        .where('key', '=', TAXONOMY_SEEDED_KEY)
        .executeTakeFirst();
      if (marker?.value === '1') return ok({ seeded: false, addedCount: 0 });
      const addedCount = await insertDefaultTaxonomyInTx(trx);
      return ok({ seeded: true, addedCount });
    },
  );

export const restoreDefaultTaxonomy = async (db: DbHandle): Res<Readonly<{ addedCount: number }>> =>
  db.runTransaction('restore_default_taxonomy', async (trx) => {
    const addedCount = await insertDefaultTaxonomyInTx(trx);
    return ok({ addedCount });
  });
