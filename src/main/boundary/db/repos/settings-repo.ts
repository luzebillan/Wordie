import { ok, type Result } from '../../../../shared/contracts/result';
import type { DbHandle } from '../connection';
import { toDbError } from '../migrations';

type Res<T> = Promise<Result<T>>;
type Entries = Readonly<Record<string, unknown>>;
const parseJson = (raw: string): unknown => JSON.parse(raw);

export const getSetting = async (db: DbHandle, key: string): Res<unknown> => {
  try {
    const q = db.kysely.selectFrom('settings').select('value');
    const row = await q.where('key', '=', key).executeTakeFirst();
    return ok(row === undefined ? undefined : parseJson(row.value));
  } catch (cause: unknown) {
    return toDbError('get_setting', cause);
  }
};
export const getAllSettings = async (db: DbHandle): Res<Entries> => {
  try {
    const q = db.kysely.selectFrom('settings').select(['key', 'value']);
    const out: Record<string, unknown> = {};
    for (const { key, value } of await q.orderBy('key').execute()) out[key] = parseJson(value);
    return ok(out);
  } catch (cause: unknown) {
    return toDbError('get_all_settings', cause);
  }
};
export const setSettings = async (db: DbHandle, entries: Entries): Res<void> => {
  const pairs = Object.entries(entries).filter(([, v]) => v !== undefined);
  if (pairs.length === 0) return ok(undefined);
  return db.runTransaction('set_settings', async (trx) => {
    for (const [key, raw] of pairs) {
      const value = JSON.stringify(raw);
      const ins = trx.insertInto('settings').values({ key, value });
      await ins.onConflict((o) => o.column('key').doUpdateSet({ value })).execute();
    }
    return ok(undefined);
  });
};
export const deleteSetting = async (db: DbHandle, key: string): Res<boolean> => {
  try {
    const res = await db.kysely.deleteFrom('settings').where('key', '=', key).executeTakeFirst();
    return ok(Number(res.numDeletedRows) > 0);
  } catch (cause: unknown) {
    return toDbError('delete_setting', cause);
  }
};
