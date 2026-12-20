import { mkdtempSync, rmSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import Database from 'better-sqlite3';
import type { Kysely } from 'kysely';
import { afterEach, describe, expect, it } from 'vitest';
import * as Cards from '../../src/domain/cards';
import * as Conn from '../../src/main/boundary/db/connection';
import {
  fingerprint,
  recentClozeHistory,
  rememberSentences,
} from '../../src/main/boundary/db/repos/cloze-history-repo';
import * as Mappers from '../../src/main/boundary/db/mappers';
import * as Mig from '../../src/main/boundary/db/migrations';
import type { CardRow, DatabaseSchema, ReviewLogRow } from '../../src/main/boundary/db/schema';
import type { CardEntity, SrsState, TaxonomyTag } from '../../src/shared/contracts/cards';
import type { DomainError } from '../../src/shared/contracts/errors';
import type { ReviewRating } from '../../src/shared/contracts/ipc';
import { err, ok, type Result } from '../../src/shared/contracts/result';

type Ky = Kysely<DatabaseSchema>;
const NOW = '2026-11-23T08:00:00.000Z';
const NEXT = '2026-11-30T03:00:00.000Z';
const [IMG, IMG2] = ['img_1700000000000_0123abcd.png', 'img_1700000000000_deadbeef.png'];
const EMB = Buffer.alloc(1536);
const TAG: TaxonomyTag = { domain: 'DomA', field: 'Fld1' };
const RATINGS: readonly ReviewRating[] = ['forgot', 'hard', 'good', 'easy'];
const NOOP = { fromVersion: 3, toVersion: 3, applied: [] };
const D0 = Cards.createNewCardDefaults(NOW);
const S2: SrsState = 2;
const SNAP_BASE = { state: S2, repetitions: 3, intervalDays: 7, easeFactor: 2.35, lapses: 1 };
const SNAP: Mappers.PreviousSrsState = { ...SNAP_BASE, nextReviewDate: NEXT };
const USEFUL = { kind: 'useful_expression', expression: 'a', definition: 'b', style: 'General' };
const [handles, rawDbs, tempDirs]: [Conn.DbHandle[], Database.Database[], string[]] = [[], [], []];

afterEach(async () => {
  for (const h of handles.splice(0)) if (h.sqlite.open) await h.close();
  for (const db of rawDbs.splice(0)) if (db.open) db.close();
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const tempFile = (name = 'wordie.sqlite'): string => {
  const dir = mkdtempSync(join(tmpdir(), 'wordie-db-'));
  return (tempDirs.push(dir), join(dir, name));
};
const memDb = (): Database.Database => {
  const s = new Database(':memory:');
  return (rawDbs.push(s), s);
};
const expectOk = <T>(res: Result<T>): T => {
  expect(res.ok).toBe(true);
  if (!res.ok) throw new Error(`Expected ok, got ${res.error.code}: ${res.error.message}`);
  return res.value;
};
const expectDbErr = (res: Result<unknown>, action: string) => {
  expect(res.ok).toBe(false);
  if (res.ok || res.error.code !== 'DB_ERROR') throw new Error('Expected DB_ERROR');
  expect([res.error.action, res.error.message.trim().length > 0]).toEqual([action, true]);
  return res.error;
};
const allDbErr = <T>(xs: readonly T[], fn: (x: T) => Result<unknown>, act: string): boolean =>
  xs.every((x) => expectDbErr(fn(x), act).action === act);
const openTracked = (dbPath: string): Conn.DbHandle => {
  const h = expectOk(Conn.openDatabase(dbPath));
  return (handles.push(h), h);
};
const draftOf = (input: unknown): Cards.NormalizedCardDraft =>
  expectOk(Cards.validateCreateCardInput(input));
const C0 = { encounter_count: D0.encounterCount, use_count: D0.useCount, state: D0.state };
const C1 = { manual_review_count: D0.manualReviewCount, repetitions: D0.repetitions };
const C2 = { interval_days: D0.intervalDays, ease_factor: D0.easeFactor, lapses: D0.lapses };
const { nextReviewDate: nrd, createdAt: ca, updatedAt: ua } = D0;
const BASE_COLS = { ...C0, ...C1, ...C2, next_review_date: nrd, created_at: ca, updated_at: ua };
const cardInsert = (draft: Cards.NormalizedCardDraft, blob: Buffer = EMB) => ({
  ...BASE_COLS,
  language_pair: draft.languagePair,
  kind: draft.kind,
  expression: draft.expression,
  meaning: draft.meaning,
  payload_json: Mappers.serializeCardPayload(draft),
  style: draft.kind === 'useful_expression' ? draft.style : null,
  syntactic_category: draft.kind === 'ready_version' ? draft.syntacticCategory : null,
  image_filename: draft.kind === 'daily_word' ? (draft.imageFilename ?? null) : null,
  embedding_blob: blob,
});
const insertCard = (
  ky: Ky,
  draft: Cards.NormalizedCardDraft,
  blob: Buffer = EMB,
): Promise<CardRow> =>
  ky.insertInto('cards').values(cardInsert(draft, blob)).returningAll().executeTakeFirstOrThrow();
const putSet = (ky: Ky, key: string, value: string) =>
  ky.insertInto('settings').values({ key, value }).execute();
const seedTag = async (ky: Ky, card_id: number) => {
  await ky
    .insertInto('taxonomy_fields')
    .values({ ...TAG, sort_order: 0 })
    .execute();
  await ky
    .insertInto('card_tags')
    .values({ card_id, ...TAG })
    .execute();
};
const insertLog = (ky: Ky, card_id: number, rating: string, is_correct = 1, is_first_try = 1) => {
  const previous_state_json = Mappers.serializePreviousState(SNAP);
  const v = { card_id, rating, is_correct, is_first_try, reviewed_at: NOW, previous_state_json };
  return ky.insertInto('review_logs').values(v).returningAll().executeTakeFirstOrThrow();
};

describe('openDatabase and connection lifecycle', () => {
  it('persists bounded fingerprints across restarts and removes them with the card', async () => {
    const path = tempFile();
    const db = openTracked(path);
    const { id } = await insertCard(db.kysely, draftOf(USEFUL));
    const examples = Array.from({ length: 31 }, (_, i) => 'Example ' + String(i));
    expectOk(await rememberSentences(db, id, 'corpus', examples));
    expectOk(await rememberSentences(db, id, 'exercise', examples));
    expectOk(await rememberSentences(db, id, 'exercise', [' EXAMPLE   21!']));
    expectOk(await db.close());
    const reopened = openTracked(path);
    const history = expectOk(await recentClozeHistory(reopened, id));
    expect(history.corpus).toEqual(examples.slice(-30).map(fingerprint));
    expect(history.exercise).toEqual([...examples.slice(-9), 'Example 21'].map(fingerprint));
    expect(history.exercise.every((hash) => /^[a-f0-9]{64}$/u.test(hash))).toBe(true);
    await reopened.kysely.deleteFrom('cards').where('id', '=', id).execute();
    expect(expectOk(await recentClozeHistory(reopened, id))).toEqual({ corpus: [], exercise: [] });
  });
  it('sets WAL, foreign_keys, db_meta data_version=3, schema objects, and drops elapsed_seconds', () => {
    const filePath = tempFile();
    expect(expectOk(Conn.inspectDatabaseFile(filePath))).toStrictEqual({ kind: 'fresh' });
    const db = openTracked(filePath);
    const p = (k: string) => db.sqlite.pragma(k, { simple: true });
    const mode = String(p('journal_mode')).toLowerCase();
    expect([expectOk(Mig.readDataVersion(db.sqlite)), p('foreign_keys'), mode]).toEqual([
      3,
      1,
      'wal',
    ]);
    const rowsOf = (s: string) => db.sqlite.prepare<[], { name: string }>(s).all();
    const q = (s: string) => rowsOf(s).map((r) => r.name);
    const hasAll = (got: string[], names: string) => names.split(' ').every((n) => got.includes(n));
    const tbl = q("SELECT name FROM sqlite_master WHERE type = 'table'");
    const wantT =
      'cards taxonomy_fields card_tags review_logs settings db_meta cards_fts cloze_history';
    expect(hasAll(tbl, wantT)).toBe(true);
    const idx = q("SELECT name FROM sqlite_master WHERE type = 'index'");
    const i1 = 'idx_cards_kind_state_due idx_cards_next_review';
    const i2 = 'idx_card_tags_domain_field idx_review_logs_card_date idx_review_logs_day';
    expect(hasAll(idx, `${i1} ${i2}`)).toBe(true);
    const cols = q('PRAGMA table_info(review_logs)');
    const wantC = 'id card_id rating is_correct is_first_try reviewed_at previous_state_json';
    expect(cols).not.toContain('elapsed_seconds');
    expect(cols).toEqual(wantC.split(' '));
  });

  it('re-opens an existing file idempotently, closes cleanly, and rejects invalid paths', async () => {
    const filePath = tempFile();
    const first = openTracked(filePath);
    first.sqlite.exec('DROP INDEX idx_review_logs_day');
    first.sqlite.exec('DROP TABLE cloze_history');
    expect(await first.close()).toStrictEqual(ok(undefined));
    expect(first.sqlite.open).toBe(false);
    expect(expectOk(Conn.inspectDatabaseFile(filePath))).toStrictEqual({
      kind: 'v3',
      dataVersion: 3,
    });
    const second = openTracked(filePath);
    expect(second.sqlite.prepare('SELECT count(*) AS n FROM cloze_history').get()).toEqual({
      n: 0,
    });
    expect(
      second.sqlite.prepare("SELECT 1 FROM sqlite_master WHERE name='idx_review_logs_day'").get(),
    ).toBeDefined();
    expect(expectOk(Mig.runMigrations(second.sqlite))).toStrictEqual(NOOP);
    const badPath = join(tempFile('missing'), 'nested', 'wordie.sqlite');
    expect(expectDbErr(Conn.openDatabase(badPath), 'open_database').action).toBe('open_database');
  });
});

describe('runMigrations and data_version detection', () => {
  it('refuses an on-disk v2 database before WAL or any schema changes', () => {
    const path = tempFile();
    const legacy = new Database(path);
    legacy.exec(
      "CREATE TABLE cards (id INTEGER PRIMARY KEY, type TEXT, front TEXT, back TEXT); INSERT INTO cards VALUES(1,'Glossary','term','definition')",
    );
    legacy.close();
    const bytes = readFileSync(path);
    expect(expectOk(Conn.inspectDatabaseFile(path))).toEqual({ kind: 'legacy-v2' });
    expect(expectDbErr(Conn.openDatabase(path), 'migrate').message).toContain('Legacy v2');
    expect(readFileSync(path).equals(bytes)).toBe(true);
    expect(readdirSync(dirname(path))).toEqual(['wordie.sqlite']);
  });
  it('applies 003_init.sql, stamps v3 preview DBs, detects legacy v2, and refuses future data_version', () => {
    const first: Mig.SqlMigration | undefined = Mig.MIGRATIONS[0];
    expect([Mig.LATEST_DATA_VERSION, first?.version, first?.name]).toEqual([3, 3, '003_init.sql']);
    const sqlite = memDb();
    const init = { fromVersion: 0, toVersion: 3, applied: ['003_init.sql'] };
    expect(expectOk(Mig.runMigrations(sqlite))).toStrictEqual(init);
    expect(expectOk(Mig.readDataVersion(sqlite))).toBe(3);
    expect(expectOk(Mig.runMigrations(sqlite))).toStrictEqual(NOOP);
    sqlite.exec('DROP TABLE db_meta');
    expect(expectOk(Mig.inspectSqlite(sqlite))).toStrictEqual({ kind: 'v3-unstamped' });
    const stamped = expectOk(Mig.runMigrations(sqlite)).applied;
    const gotStamp = [stamped, expectOk(Mig.readDataVersion(sqlite))];
    expect(gotStamp).toStrictEqual([['stamp_data_version_3'], 3]);
    const future = memDb();
    future.exec('CREATE TABLE db_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
    future.exec("INSERT INTO db_meta VALUES ('data_version','99')");
    expect(expectOk(Mig.inspectSqlite(future))).toStrictEqual({ kind: 'future', dataVersion: 99 });
    expect(expectDbErr(Mig.runMigrations(future), 'migrate').message).toContain('99');
    const legacy = memDb();
    legacy.exec('CREATE TABLE cards (id INTEGER PRIMARY KEY, type TEXT, front TEXT, back TEXT)');
    expect(expectOk(Mig.inspectSqlite(legacy))).toStrictEqual({ kind: 'legacy-v2' });
    expect(expectDbErr(Mig.runMigrations(legacy), 'migrate').message).toContain('Legacy v2');
  });
});
describe('SQLite schema constraints, cascades, and FTS5', () => {
  it('accepts valid inserts across all six tables and rejects CHECK violations', async () => {
    const ky: Ky = openTracked(':memory:').kysely;
    const base = cardInsert(draftOf(USEFUL));
    const card = await ky.insertInto('cards').values(base).returningAll().executeTakeFirstOrThrow();
    await seedTag(ky, card.id);
    for (const r of RATINGS) await insertLog(ky, card.id, r, r === 'forgot' ? 0 : 1, 1);
    await putSet(ky, 'theme', '"dark"');
    await ky.insertInto('cards_fts').values({ rowid: card.id, segmented_text: 'cue' }).execute();
    for (const patch of [{ kind: 'flashcard' }, { state: 4 }, { ease_factor: 1.2 }]) {
      const row = { ...base, ...patch };
      await expect(ky.insertInto('cards').values(row).execute()).rejects.toThrow();
    }
    await expect(insertCard(ky, draftOf(USEFUL), Buffer.alloc(100))).rejects.toThrow();
    await expect(insertLog(ky, card.id, 'again', 0, 1)).rejects.toThrow();
  });

  it('enforces FK integrity, cascades, and FTS5 diacritic/CJK unigram matching', async () => {
    const db = openTracked(':memory:');
    const ky = db.kysely;
    const card = await insertCard(ky, draftOf(USEFUL));
    await seedTag(ky, card.id);
    await insertLog(ky, card.id, 'good', 1, 1);
    const badTag = { card_id: card.id, domain: TAG.domain, field: 'Missing' };
    await expect(ky.insertInto('card_tags').values(badTag).execute()).rejects.toThrow();
    db.sqlite.exec("UPDATE taxonomy_fields SET field='Fld2' WHERE domain='DomA' AND field='Fld1'");
    const renamed = await ky.selectFrom('card_tags').selectAll().execute();
    expect(renamed).toEqual([{ card_id: card.id, domain: TAG.domain, field: 'Fld2' }]);
    await ky.deleteFrom('cards').where('id', '=', card.id).execute();
    expect(await ky.selectFrom('card_tags').selectAll().execute()).toEqual([]);
    expect(await ky.selectFrom('review_logs').selectAll().execute()).toEqual([]);
    await ky.insertInto('cards_fts').values({ rowid: 1, segmented_text: 'café résumé' }).execute();
    await ky.insertInto('cards_fts').values({ rowid: 2, segmented_text: '人 工 智 能' }).execute();
    const mq = 'SELECT rowid FROM cards_fts WHERE cards_fts MATCH ?';
    const st = db.sqlite.prepare<[string], { rowid: number }>(mq);
    const ids = (q: string) => st.all(q).map((r) => r.rowid);
    expect([ids('cafe'), ids('智')]).toEqual([[1], [2]]);
  });
});

describe('runTransaction atomicity', () => {
  it('commits on ok and rolls back on err(DomainError) or SQLite constraint throw', async () => {
    const db = openTracked(':memory:');
    const saved = await db.runTransaction('save_both', async (trx: Conn.DbTransaction) => {
      const card = await insertCard(trx, draftOf(USEFUL));
      return (await putSet(trx, 'k0', '"ok"'), ok(card.id));
    });
    expect(await db.kysely.selectFrom('cards').select('id').execute()).toEqual([
      { id: expectOk(saved) },
    ]);
    const conflict: DomainError = { code: 'CONFLICT_ERROR', reason: 'dup', message: 'Duplicate' };
    const domRes = await db.runTransaction('conflict_tx', async (trx: Conn.DbTransaction) => {
      return (await putSet(trx, 'k1', '"v1"'), err(conflict));
    });
    expect(domRes).toStrictEqual(err(conflict));
    const throwRes = await db.runTransaction('bad_blob_tx', async (trx: Conn.DbTransaction) => {
      await putSet(trx, 'k2', '"v2"');
      return (await insertCard(trx, draftOf(USEFUL), Buffer.alloc(100)), ok(undefined));
    });
    expect(expectDbErr(throwRes, 'bad_blob_tx').sqliteCode).toMatch(/^SQLITE_CONSTRAINT/);
    expect(await db.kysely.selectFrom('settings').select('key').execute()).toEqual([{ key: 'k0' }]);
  });
});

describe('card row mappers', () => {
  it('round-trips all four card kinds with exact optional keys and rejects corrupt rows', async () => {
    const ky = openTracked(':memory:').kysely;
    const g = { kind: 'glossary', termCn: '术', termEn: 't', defCn: '义', defEn: 'g', tags: [TAG] };
    const rvBase = { kind: 'ready_version', sourceZh: '短语', translationsEn: ['a', 'b'] };
    const drafts = [
      draftOf({ ...USEFUL, nuance: 'warm', style: 'Formal' }),
      draftOf(USEFUL),
      draftOf({ kind: 'daily_word', promptZh: '概念', candidates: ['cup', 'mug'] }),
      draftOf({ kind: 'daily_word', imageFilename: IMG, candidates: ['spoon'] }),
      draftOf(g),
      draftOf({ ...rvBase, syntacticCategory: 'Sentence' }),
    ];
    const rows: CardRow[] = [];
    for (const draft of drafts) {
      const row = await insertCard(ky, draft);
      rows.push(row);
      const tags = draft.kind === 'glossary' ? [TAG] : undefined;
      const entity: CardEntity = expectOk(Mappers.mapCardRowToEntity(row, tags));
      expect(entity).toStrictEqual({ id: row.id, ...D0, ...draft });
      if (draft.kind === 'glossary') {
        const untagged = expectOk(Mappers.mapCardRowToEntity(row));
        expect(untagged).toStrictEqual({ id: row.id, ...D0, ...draft, tags: [] });
      }
    }
    const [u, d] = [rows[1], rows[3]];
    if (u === undefined || d === undefined) throw new Error('Missing rows');
    const bad: readonly CardRow[] = [
      { ...u, payload_json: '{bad' },
      { ...u, kind: 'glossary' },
      { ...d, image_filename: IMG2 },
      { ...d, image_filename: 'x.png' },
      { ...u, state: 4 },
    ];
    expect(allDbErr(bad, Mappers.mapCardRowToEntity, 'map_card_row')).toBe(true);
  });
});

describe('review log row mappers', () => {
  it('round-trips PreviousSrsState and rejects corrupt snapshots or invalid ratings', async () => {
    const ky = openTracked(':memory:').kysely;
    const card = await insertCard(ky, draftOf(USEFUL));
    const fRow = await insertLog(ky, card.id, 'forgot', 0, 1);
    const gRow = await insertLog(ky, card.id, 'good', 1, 0);
    const base = { cardId: card.id, reviewedAt: NOW, previousState: SNAP };
    const mapL = (r: ReviewLogRow) => expectOk(Mappers.mapReviewLogRow(r));
    const mapped: readonly Mappers.ReviewLogRecord[] = [mapL(fRow), mapL(gRow)];
    expect(mapped).toStrictEqual([
      { ...base, id: fRow.id, rating: 'forgot', isCorrect: false, isFirstTry: true },
      { ...base, id: gRow.id, rating: 'good', isCorrect: true, isFirstTry: false },
    ]);
    const bad: readonly ReviewLogRow[] = [
      { ...fRow, previous_state_json: '{broken' },
      { ...fRow, previous_state_json: JSON.stringify({ ...SNAP, state: 9 }) },
      { ...fRow, rating: 'again' },
    ];
    expect(allDbErr(bad, Mappers.mapReviewLogRow, 'map_review_log_row')).toBe(true);
  });
});
