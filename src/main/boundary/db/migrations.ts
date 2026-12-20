import { zhLanguagePack } from '../../../text/lang/zh';
import type Database from 'better-sqlite3';
import { err, ok, type Result } from '../../../shared/contracts/result';
import { createLogger } from '../../../shared/logger';

const logger = createLogger('boundary/db');
const DB_META_VERSION_KEY = 'data_version';
export const LATEST_DATA_VERSION = 3;

export interface SqlMigration {
  readonly version: number;
  readonly name: string;
  readonly sql: string;
}

export interface MigrationReport {
  readonly fromVersion: number;
  readonly toVersion: number;
  readonly applied: readonly string[];
}

export type DatabaseInspection =
  | Readonly<{ kind: 'fresh' }>
  | Readonly<{ kind: 'v3'; dataVersion: number }>
  | Readonly<{ kind: 'v3-unstamped' }>
  | Readonly<{ kind: 'legacy-v2' }>
  | Readonly<{ kind: 'future'; dataVersion: number }>;

const DB_META_DDL =
  'CREATE TABLE IF NOT EXISTS db_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);';
const INIT_SQL = [
  "CREATE TABLE cards (id INTEGER PRIMARY KEY AUTOINCREMENT, language_pair TEXT NOT NULL DEFAULT 'zh-en', kind TEXT NOT NULL CHECK (kind IN ('useful_expression', 'daily_word', 'glossary', 'ready_version')), expression TEXT NOT NULL, meaning TEXT NOT NULL, payload_json TEXT NOT NULL, style TEXT CHECK (style IS NULL OR style IN ('General', 'Formal', 'Informal')), syntactic_category TEXT CHECK (syntactic_category IS NULL OR syntactic_category IN ('Noun Phrase', 'Verb Phrase', 'Adjective Phrase', 'Sentence')), image_filename TEXT CHECK (image_filename IS NULL OR image_filename GLOB 'img_[0-9]*_*.*'), encounter_count INTEGER NOT NULL DEFAULT 0 CHECK (encounter_count >= 0), use_count INTEGER NOT NULL DEFAULT 0 CHECK (use_count >= 0), manual_review_count INTEGER NOT NULL DEFAULT 0 CHECK (manual_review_count >= 0), state INTEGER NOT NULL DEFAULT 0 CHECK (state IN (0, 1, 2, 3)), repetitions INTEGER NOT NULL DEFAULT 0 CHECK (repetitions >= 0), interval_days INTEGER NOT NULL DEFAULT 0 CHECK (interval_days >= 0), ease_factor REAL NOT NULL DEFAULT 2.5 CHECK (ease_factor >= 1.3), lapses INTEGER NOT NULL DEFAULT 0 CHECK (lapses >= 0), next_review_date TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, embedding_blob BLOB NOT NULL CHECK (length(embedding_blob) = 1536));",
  'CREATE INDEX idx_cards_kind_state_due ON cards (kind, state, next_review_date); CREATE INDEX idx_cards_next_review ON cards (next_review_date);',
  'CREATE TABLE taxonomy_fields (domain TEXT NOT NULL, field TEXT NOT NULL, sort_order INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (domain, field));',
  'CREATE TABLE card_tags (card_id INTEGER NOT NULL REFERENCES cards(id) ON DELETE CASCADE, domain TEXT NOT NULL, field TEXT NOT NULL, PRIMARY KEY (card_id, domain, field), FOREIGN KEY (domain, field) REFERENCES taxonomy_fields(domain, field) ON UPDATE CASCADE ON DELETE CASCADE); CREATE INDEX idx_card_tags_domain_field ON card_tags (domain, field);',
  "CREATE TABLE review_logs (id INTEGER PRIMARY KEY AUTOINCREMENT, card_id INTEGER NOT NULL REFERENCES cards(id) ON DELETE CASCADE, rating TEXT NOT NULL CHECK (rating IN ('forgot', 'hard', 'good', 'easy')), is_correct INTEGER NOT NULL CHECK (is_correct IN (0, 1)), is_first_try INTEGER NOT NULL CHECK (is_first_try IN (0, 1)), reviewed_at TEXT NOT NULL, previous_state_json TEXT NOT NULL); CREATE INDEX idx_review_logs_card_date ON review_logs (card_id, reviewed_at DESC);",
  'CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);',
  DB_META_DDL,
  "CREATE VIRTUAL TABLE cards_fts USING fts5 (segmented_text, tokenize = 'unicode61 remove_diacritics 2');",
].join('\n');

export const MIGRATIONS: readonly SqlMigration[] = [
  { version: LATEST_DATA_VERSION, name: '003_init.sql', sql: INIT_SQL },
];

const VERSION_INT_RE = /^[1-9]\d*$/;

export const toDbError = (
  action: string,
  cause: unknown,
  fallback = 'Database operation failed',
): Result<never> => {
  const code =
    typeof cause === 'object' && cause !== null && 'code' in cause && typeof cause.code === 'string'
      ? cause.code
      : '';
  const extra = code.length > 0 ? { sqliteCode: code } : {};
  const raw = cause instanceof Error ? cause.message : typeof cause === 'string' ? cause : '';
  const message = raw.trim().length > 0 ? raw : fallback;
  logger.error('SQLite boundary error', { action, ...extra, message });
  return err({ code: 'DB_ERROR', action, ...extra, message });
};

const tableExists = (sqlite: Database.Database, name: string): boolean => {
  const row = sqlite
    .prepare<[string], { name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?",
    )
    .get(name);
  return row !== undefined;
};

const hasColumn = (sqlite: Database.Database, table: string, col: string): boolean => {
  const rows = sqlite.prepare<[], { name: string }>(`PRAGMA table_info(${table})`).all();
  return rows.some((r) => r.name === col);
};

export const readDataVersion = (sqlite: Database.Database): Result<number | null> => {
  try {
    if (!tableExists(sqlite, 'db_meta')) return ok(null);
    const row = sqlite
      .prepare<[string], { value: string }>('SELECT value FROM db_meta WHERE key = ?')
      .get(DB_META_VERSION_KEY);
    if (row === undefined) return ok(null);
    if (!VERSION_INT_RE.test(row.value)) {
      return toDbError('migrate', `Invalid db_meta data_version value: ${row.value}`);
    }
    return ok(Number(row.value));
  } catch (cause: unknown) {
    return toDbError('migrate', cause, 'Failed to read db_meta data_version');
  }
};

const writeDataVersion = (sqlite: Database.Database, version: number): void => {
  sqlite.exec(DB_META_DDL);
  sqlite
    .prepare('INSERT OR REPLACE INTO db_meta (key, value) VALUES (?, ?)')
    .run(DB_META_VERSION_KEY, String(version));
};

export const inspectSqlite = (sqlite: Database.Database): Result<DatabaseInspection> => {
  const verRes = readDataVersion(sqlite);
  if (!verRes.ok) return verRes;
  if (verRes.value !== null) {
    if (verRes.value > LATEST_DATA_VERSION) {
      return ok({ kind: 'future', dataVersion: verRes.value });
    }
    if (verRes.value < LATEST_DATA_VERSION) {
      return toDbError(
        'migrate',
        `Unsupported database data_version ${String(verRes.value)} (minimum is ${String(LATEST_DATA_VERSION)})`,
      );
    }
    return ok({ kind: 'v3', dataVersion: verRes.value });
  }
  try {
    if (!tableExists(sqlite, 'cards')) return ok({ kind: 'fresh' });
    return hasColumn(sqlite, 'cards', 'payload_json')
      ? ok({ kind: 'v3-unstamped' })
      : ok({ kind: 'legacy-v2' });
  } catch (cause: unknown) {
    return toDbError('migrate', cause, 'Failed to inspect SQLite schema');
  }
};

const applyPendingMigrations = (
  sqlite: Database.Database,
  fromVersion: number,
): MigrationReport => {
  const applied: string[] = [];
  let toVersion = fromVersion;
  for (const m of MIGRATIONS) {
    if (m.version <= fromVersion) continue;
    sqlite.transaction(() => {
      sqlite.exec(m.sql);
      writeDataVersion(sqlite, m.version);
    })();
    applied.push(m.name);
    toVersion = m.version;
  }
  return { fromVersion, toVersion, applied };
};

const LEGACY_STYLE_MAP: Readonly<Record<string, 'Formal' | 'Informal'>> = {
  Academic: 'Formal',
  Written: 'Formal',
  Spoken: 'Informal',
};

function retireExamples(sqlite: Database.Database): void {
  const key = 'retired_useful_examples';
  if (sqlite.prepare('SELECT 1 FROM db_meta WHERE key=?').get(key) !== undefined) return;
  sqlite.transaction(() => {
    const rows = sqlite
      .prepare<[], { id: number; expression: string; meaning: string; nuance: string | null }>(
        "SELECT id,expression,meaning,json_extract(payload_json,'$.nuance') AS nuance FROM cards WHERE kind='useful_expression' AND json_type(payload_json,'$.examples') IS NOT NULL",
      )
      .all();
    const strip = sqlite.prepare(
      "UPDATE cards SET payload_json=json_remove(payload_json,'$.examples') WHERE id=?",
    );
    const reindex = sqlite.prepare(
      'INSERT OR REPLACE INTO cards_fts(rowid,segmented_text) VALUES (?,?)',
    );
    for (const row of rows) {
      strip.run(row.id);
      const content = [row.expression, row.meaning, row.nuance].join(' ');
      reindex.run(row.id, zhLanguagePack.ftsTokens(content).join(' '));
    }
    sqlite.prepare('INSERT INTO db_meta(key,value) VALUES (?,?)').run(key, '1');
  })();
}
const ensureReviewStorage = (sqlite: Database.Database): void => {
  sqlite.exec(
    'CREATE INDEX IF NOT EXISTS idx_review_logs_day ON review_logs(reviewed_at,card_id,rating)',
  );
  sqlite.exec(`CREATE TABLE IF NOT EXISTS cloze_history (
    id INTEGER PRIMARY KEY,
    card_id INTEGER NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('corpus','exercise')),
    fingerprint TEXT NOT NULL CHECK (length(fingerprint) = 64),
    UNIQUE(card_id, kind, fingerprint)
  )`);
};
const normalizeLegacyRegisterStyles = (sqlite: Database.Database): void => {
  const rows = sqlite
    .prepare<[], { id: number; style: string; payload_json: string }>(
      "SELECT id, style, payload_json FROM cards WHERE style IN ('Academic', 'Spoken', 'Written')",
    )
    .all();
  if (rows.length === 0) return;
  const update = sqlite.prepare('UPDATE cards SET style = ?, payload_json = ? WHERE id = ?');
  sqlite.transaction(() => {
    for (const row of rows) {
      const nextStyle = LEGACY_STYLE_MAP[row.style] ?? 'General';
      let nextPayload = row.payload_json;
      try {
        const parsed: unknown = JSON.parse(row.payload_json);
        if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
          nextPayload = JSON.stringify({ ...parsed, style: nextStyle });
        }
      } catch (cause: unknown) {
        logger.warn(
          'Failed to parse legacy card payload_json during register style normalization',
          {
            cardId: row.id,
            message: cause instanceof Error ? cause.message : String(cause),
          },
        );
      }
      update.run(nextStyle, nextPayload, row.id);
    }
  })();
};

export function checkDatabaseVersion(info: DatabaseInspection): Result<void> {
  if (info.kind === 'future') {
    const msg = `Database data_version ${String(info.dataVersion)} exceeds supported version ${String(LATEST_DATA_VERSION)}. Please update Wordie.`;
    return toDbError('migrate', msg);
  }
  if (info.kind === 'legacy-v2') {
    return toDbError(
      'migrate',
      'Legacy v2 database detected. This version of Wordie cannot open it. Keep the original file and use a v3 database.',
    );
  }
  return ok(undefined);
}

export const runMigrations = (sqlite: Database.Database): Result<MigrationReport> => {
  const inspected = inspectSqlite(sqlite);
  if (!inspected.ok) return inspected;
  const info = inspected.value;
  const supported = checkDatabaseVersion(info);
  if (!supported.ok) return supported;
  try {
    if (info.kind === 'v3-unstamped') {
      sqlite.transaction(() => {
        writeDataVersion(sqlite, LATEST_DATA_VERSION);
      })();
      ensureReviewStorage(sqlite);
      retireExamples(sqlite);
      normalizeLegacyRegisterStyles(sqlite);
      return ok({
        fromVersion: LATEST_DATA_VERSION,
        toVersion: LATEST_DATA_VERSION,
        applied: ['stamp_data_version_3'],
      });
    }
    const startVer = info.kind === 'v3' ? info.dataVersion : 0;
    const report = applyPendingMigrations(sqlite, startVer);
    ensureReviewStorage(sqlite);
    retireExamples(sqlite);
    if (info.kind === 'v3') normalizeLegacyRegisterStyles(sqlite);
    return ok(report);
  } catch (cause: unknown) {
    return toDbError('migrate', cause, 'Migration failed');
  }
};
