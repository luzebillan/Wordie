import { existsSync } from 'node:fs';
import Database from 'better-sqlite3';
import { Kysely, SqliteDialect, type Transaction } from 'kysely';
import type { DomainError } from '../../../shared/contracts/errors';
import { err, ok, type Result } from '../../../shared/contracts/result';
import {
  checkDatabaseVersion,
  inspectSqlite,
  runMigrations,
  toDbError,
  type DatabaseInspection,
} from './migrations';
import type { DatabaseSchema } from './schema';

const PRAGMAS = ['foreign_keys = ON', 'journal_mode = WAL', 'busy_timeout = 5000'] as const;

export type DbTransaction = Transaction<DatabaseSchema>;
export interface DbHandle {
  readonly sqlite: Database.Database;
  readonly kysely: Kysely<DatabaseSchema>;
  readonly runTransaction: <T>(
    action: string,
    fn: (trx: DbTransaction) => Promise<Result<T>>,
  ) => Promise<Result<T>>;
  readonly close: () => Promise<Result<void>>;
}

class RollbackError extends Error {
  constructor(readonly domainError: DomainError) {
    super(domainError.message);
  }
}

export const inspectDatabaseFile = (dbPath: string): Result<DatabaseInspection> => {
  if (!existsSync(dbPath)) return ok({ kind: 'fresh' });
  let sqlite: Database.Database | undefined;
  try {
    sqlite = new Database(dbPath, { readonly: true, fileMustExist: true });
    return inspectSqlite(sqlite);
  } catch (cause: unknown) {
    return toDbError('inspect_database', cause);
  } finally {
    if (sqlite?.open === true) sqlite.close();
  }
};

export const openDatabase = (dbPath: string): Result<DbHandle> => {
  // WAL changes the file header even if subsequent migrations refuse the database.
  const inspected = inspectDatabaseFile(dbPath);
  if (!inspected.ok) return inspected;
  const supported = checkDatabaseVersion(inspected.value);
  if (!supported.ok) return supported;
  let sqlite: Database.Database | undefined;
  try {
    sqlite = new Database(dbPath);
    for (const pragma of PRAGMAS) sqlite.pragma(pragma);
  } catch (cause: unknown) {
    if (sqlite?.open === true) sqlite.close();
    return toDbError('open_database', cause);
  }
  const migrated = runMigrations(sqlite);
  if (!migrated.ok) {
    if (sqlite.open) sqlite.close();
    return migrated;
  }
  const db = sqlite;
  const kysely = new Kysely<DatabaseSchema>({ dialect: new SqliteDialect({ database: db }) });
  const runTransaction: DbHandle['runTransaction'] = async (action, fn) => {
    try {
      return await kysely.transaction().execute(async (trx) => {
        const res = await fn(trx);
        if (!res.ok) throw new RollbackError(res.error);
        return res;
      });
    } catch (cause: unknown) {
      return cause instanceof RollbackError ? err(cause.domainError) : toDbError(action, cause);
    }
  };
  const close = async (): Promise<Result<void>> => {
    try {
      await kysely.destroy();
      // Kysely does not close an externally supplied better-sqlite3 handle on destroy().
      if (db.open) db.close();
      return ok(undefined);
    } catch (cause: unknown) {
      return toDbError('close_database', cause);
    }
  };
  return ok({ sqlite: db, kysely, runTransaction, close });
};
