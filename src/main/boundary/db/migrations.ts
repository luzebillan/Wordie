import type Database from 'better-sqlite3';
import { err, ok, type Result } from '../../../shared/contracts/result';
import { createLogger } from '../../../shared/logger';

const logger = createLogger('boundary/db');
export interface SqlMigration {
  readonly version: number;
  readonly name: string;
  readonly sql: string;
}
interface MigrationReport {
  readonly fromVersion: number;
  readonly toVersion: number;
  readonly applied: readonly string[];
}

const INIT_SQL = [
  "CREATE TABLE cards (id INTEGER PRIMARY KEY AUTOINCREMENT, language_pair TEXT NOT NULL DEFAULT 'zh-en', kind TEXT NOT NULL CHECK (kind IN ('useful_expression', 'daily_word', 'glossary', 'ready_version')), expression TEXT NOT NULL, meaning TEXT NOT NULL, payload_json TEXT NOT NULL, style TEXT CHECK (style IS NULL OR style IN ('General', 'Formal', 'Informal', 'Academic', 'Spoken', 'Written')), syntactic_category TEXT CHECK (syntactic_category IS NULL OR syntactic_category IN ('Noun Phrase', 'Verb Phrase', 'Adjective Phrase', 'Sentence')), image_filename TEXT CHECK (image_filename IS NULL OR image_filename GLOB 'img_[0-9]*_*.*'), encounter_count INTEGER NOT NULL DEFAULT 0 CHECK (encounter_count >= 0), use_count INTEGER NOT NULL DEFAULT 0 CHECK (use_count >= 0), manual_review_count INTEGER NOT NULL DEFAULT 0 CHECK (manual_review_count >= 0), state INTEGER NOT NULL DEFAULT 0 CHECK (state IN (0, 1, 2, 3)), repetitions INTEGER NOT NULL DEFAULT 0 CHECK (repetitions >= 0), interval_days INTEGER NOT NULL DEFAULT 0 CHECK (interval_days >= 0), ease_factor REAL NOT NULL DEFAULT 2.5 CHECK (ease_factor >= 1.3), lapses INTEGER NOT NULL DEFAULT 0 CHECK (lapses >= 0), next_review_date TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, embedding_blob BLOB NOT NULL CHECK (length(embedding_blob) = 1536));",
  'CREATE INDEX idx_cards_kind_state_due ON cards (kind, state, next_review_date); CREATE INDEX idx_cards_next_review ON cards (next_review_date);',
  'CREATE TABLE taxonomy_fields (domain TEXT NOT NULL, field TEXT NOT NULL, sort_order INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (domain, field));',
  'CREATE TABLE card_tags (card_id INTEGER NOT NULL REFERENCES cards(id) ON DELETE CASCADE, domain TEXT NOT NULL, field TEXT NOT NULL, PRIMARY KEY (card_id, domain, field), FOREIGN KEY (domain, field) REFERENCES taxonomy_fields(domain, field) ON UPDATE CASCADE ON DELETE CASCADE); CREATE INDEX idx_card_tags_domain_field ON card_tags (domain, field);',
  "CREATE TABLE review_logs (id INTEGER PRIMARY KEY AUTOINCREMENT, card_id INTEGER NOT NULL REFERENCES cards(id) ON DELETE CASCADE, rating TEXT NOT NULL CHECK (rating IN ('forgot', 'hard', 'good', 'easy')), is_correct INTEGER NOT NULL CHECK (is_correct IN (0, 1)), is_first_try INTEGER NOT NULL CHECK (is_first_try IN (0, 1)), reviewed_at TEXT NOT NULL, previous_state_json TEXT NOT NULL); CREATE INDEX idx_review_logs_card_date ON review_logs (card_id, reviewed_at DESC);",
  "CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL); CREATE VIRTUAL TABLE cards_fts USING fts5 (segmented_text, tokenize = 'unicode61 remove_diacritics 2');",
].join('\n');

export const MIGRATIONS: readonly SqlMigration[] = [
  { version: 1, name: '001_init.sql', sql: INIT_SQL },
];
export const LATEST_SCHEMA_VERSION = 1;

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

export const runMigrations = (sqlite: Database.Database): Result<MigrationReport> => {
  try {
    const raw: unknown = sqlite.pragma('user_version', { simple: true });
    if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 0) {
      return toDbError('migrate', 'Invalid SQLite user_version pragma value');
    }
    if (raw > LATEST_SCHEMA_VERSION) {
      return toDbError(
        'migrate',
        `Schema version ${String(raw)} exceeds ${String(LATEST_SCHEMA_VERSION)}`,
      );
    }
    const applied: string[] = [];
    let toVersion = raw;
    for (const m of MIGRATIONS) {
      if (m.version <= raw) continue;
      sqlite.transaction(() => {
        sqlite.exec(m.sql);
        sqlite.pragma(`user_version = ${String(m.version)}`);
      })();
      applied.push(m.name);
      toVersion = m.version;
    }
    return ok({ fromVersion: raw, toVersion, applied });
  } catch (cause: unknown) {
    return toDbError('migrate', cause, 'Migration failed');
  }
};
