import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import type { Kysely } from 'kysely';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createNewCardDefaults,
  validateCreateCardInput,
  type NormalizedCardDraft,
} from '../../src/domain/cards';
import {
  openDatabase,
  type DbHandle,
  type DbTransaction,
} from '../../src/main/boundary/db/connection';
import {
  mapCardRowToEntity,
  mapReviewLogRow,
  serializeCardPayload,
  serializePreviousState,
  type PreviousSrsState,
  type ReviewLogRecord,
} from '../../src/main/boundary/db/mappers';
import {
  LATEST_SCHEMA_VERSION,
  MIGRATIONS,
  runMigrations,
  type SqlMigration,
} from '../../src/main/boundary/db/migrations';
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
const NOOP = { fromVersion: 1, toVersion: 1, applied: [] };
const D0 = createNewCardDefaults(NOW);
const S2: SrsState = 2;
const SNAP_BASE = { state: S2, repetitions: 3, intervalDays: 7, easeFactor: 2.35, lapses: 1 };
const SNAP: PreviousSrsState = { ...SNAP_BASE, nextReviewDate: NEXT };
const USEFUL = { kind: 'useful_expression', expression: 'a', definition: 'b', style: 'General' };
const [handles, rawDbs, tempDirs]: [DbHandle[], Database.Database[], string[]] = [[], [], []];

afterEach(async () => {
  for (const h of handles.splice(0)) if (h.sqlite.open) await h.close();
  for (const db of rawDbs.splice(0)) if (db.open) db.close();
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const tempFile = (name = 'wordie.sqlite'): string => {
  const dir = mkdtempSync(join(tmpdir(), 'wordie-db-'));
  tempDirs.push(dir);
  return join(dir, name);
};
const memDb = (): Database.Database => {
  const s = new Database(':memory:');
  rawDbs.push(s);
  return s;
};
const expectOk = <T>(res: Result<T>): T => {
  expect(res.ok).toBe(true);
  if (!res.ok) throw new Error(`Expected ok, got ${res.error.code}: ${res.error.message}`);
  return res.value;
};
const expectDbErr = (res: Result<unknown>, action: string) => {
  expect(res.ok).toBe(false);
  if (res.ok || res.error.code !== 'DB_ERROR') throw new Error('Expected DB_ERROR');
  expect(res.error.action).toBe(action);
  expect(res.error.message.trim().length).toBeGreaterThan(0);
  return res.error;
};
const allDbErr = <T>(xs: readonly T[], fn: (x: T) => Result<unknown>, act: string): boolean =>
  xs.every((x) => expectDbErr(fn(x), act).action === act);
const openTracked = (dbPath: string): DbHandle => {
  const h = expectOk(openDatabase(dbPath));
  handles.push(h);
  return h;
};
const draftOf = (input: unknown): NormalizedCardDraft => expectOk(validateCreateCardInput(input));
const C0 = { encounter_count: D0.encounterCount, use_count: D0.useCount, state: D0.state };
const C1 = { manual_review_count: D0.manualReviewCount, repetitions: D0.repetitions };
const C2 = { interval_days: D0.intervalDays, ease_factor: D0.easeFactor, lapses: D0.lapses };
const { nextReviewDate: nrd, createdAt: ca, updatedAt: ua } = D0;
const BASE_COLS = { ...C0, ...C1, ...C2, next_review_date: nrd, created_at: ca, updated_at: ua };
const cardInsert = (draft: NormalizedCardDraft, blob: Buffer = EMB) => ({
  ...BASE_COLS,
  language_pair: draft.languagePair,
  kind: draft.kind,
  expression: draft.expression,
  meaning: draft.meaning,
  payload_json: serializeCardPayload(draft),
  style: draft.kind === 'useful_expression' ? draft.style : null,
  syntactic_category: draft.kind === 'ready_version' ? draft.syntacticCategory : null,
  image_filename: draft.kind === 'daily_word' ? (draft.imageFilename ?? null) : null,
  embedding_blob: blob,
});
const insertCard = (ky: Ky, draft: NormalizedCardDraft, blob: Buffer = EMB): Promise<CardRow> =>
  ky.insertInto('cards').values(cardInsert(draft, blob)).returningAll().executeTakeFirstOrThrow();
const putSet = (ky: Ky, key: string, value: string) =>
  ky.insertInto('settings').values({ key, value }).execute();
const seedTag = async (ky: Ky, card_id: number) => {
  const tax = { ...TAG, sort_order: 0 };
  const tag = { card_id, ...TAG };
  await ky.insertInto('taxonomy_fields').values(tax).execute();
  await ky.insertInto('card_tags').values(tag).execute();
};
const insertLog = (ky: Ky, card_id: number, rating: string, is_correct = 1, is_first_try = 1) => {
  const previous_state_json = serializePreviousState(SNAP);
  const v = { card_id, rating, is_correct, is_first_try, reviewed_at: NOW, previous_state_json };
  return ky.insertInto('review_logs').values(v).returningAll().executeTakeFirstOrThrow();
};

describe('openDatabase and connection lifecycle', () => {
  it('sets WAL, foreign_keys, user_version=1, schema objects, and drops elapsed_seconds', () => {
    const db = openTracked(tempFile());
    const p = (k: string) => db.sqlite.pragma(k, { simple: true });
    const mode = String(p('journal_mode')).toLowerCase();
    expect([p('user_version'), p('foreign_keys'), mode]).toEqual([1, 1, 'wal']);
    const rowsOf = (s: string) => db.sqlite.prepare<[], { name: string }>(s).all();
    const q = (s: string) => rowsOf(s).map((r) => r.name);
    const hasAll = (got: string[], names: string) => names.split(' ').every((n) => got.includes(n));
    const tbl = q("SELECT name FROM sqlite_master WHERE type = 'table'");
    const wantT = 'cards taxonomy_fields card_tags review_logs settings cards_fts';
    expect(hasAll(tbl, wantT)).toBe(true);
    const idx = q("SELECT name FROM sqlite_master WHERE type = 'index'");
    const i1 = 'idx_cards_kind_state_due idx_cards_next_review';
    const i2 = 'idx_card_tags_domain_field idx_review_logs_card_date';
    expect(hasAll(idx, `${i1} ${i2}`)).toBe(true);
    const cols = q('PRAGMA table_info(review_logs)');
    const wantC = 'id card_id rating is_correct is_first_try reviewed_at previous_state_json';
    expect(cols).not.toContain('elapsed_seconds');
    expect(cols).toEqual(wantC.split(' '));
  });

  it('re-opens an existing file idempotently, closes cleanly, and rejects invalid paths', async () => {
    const filePath = tempFile();
    const first = openTracked(filePath);
    expect(await first.close()).toStrictEqual(ok(undefined));
    expect(first.sqlite.open).toBe(false);
    const second = openTracked(filePath);
    expect(expectOk(runMigrations(second.sqlite))).toStrictEqual(NOOP);
    const badPath = join(tempFile('missing'), 'nested', 'wordie.sqlite');
    expect(expectDbErr(openDatabase(badPath), 'open_database').action).toBe('open_database');
  });
});

describe('runMigrations', () => {
  it('exposes 001_init.sql, migrates idempotently, and refuses future user_version', () => {
    const first: SqlMigration | undefined = MIGRATIONS[0];
    expect([LATEST_SCHEMA_VERSION, first?.version, first?.name]).toEqual([1, 1, '001_init.sql']);
    expect((first?.sql.trim().length ?? 0) > 0).toBe(true);
    const sqlite = memDb();
    const res = expectOk(runMigrations(sqlite));
    expect(res).toStrictEqual({ fromVersion: 0, toVersion: 1, applied: ['001_init.sql'] });
    expect(sqlite.pragma('user_version', { simple: true })).toBe(1);
    expect(expectOk(runMigrations(sqlite))).toStrictEqual(NOOP);
    const future = memDb();
    future.pragma('user_version = 99');
    expect(expectDbErr(runMigrations(future), 'migrate').action).toBe('migrate');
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
    const saved = await db.runTransaction('save_both', async (trx: DbTransaction) => {
      const card = await insertCard(trx, draftOf(USEFUL));
      await putSet(trx, 'k0', '"ok"');
      return ok(card.id);
    });
    const savedId = expectOk(saved);
    expect(await db.kysely.selectFrom('cards').select('id').execute()).toEqual([{ id: savedId }]);
    const conflict: DomainError = { code: 'CONFLICT_ERROR', reason: 'dup', message: 'Duplicate' };
    const domRes = await db.runTransaction('conflict_tx', async (trx: DbTransaction) => {
      await putSet(trx, 'k1', '"v1"');
      return err(conflict);
    });
    expect(domRes).toStrictEqual(err(conflict));
    const throwRes = await db.runTransaction('bad_blob_tx', async (trx: DbTransaction) => {
      await putSet(trx, 'k2', '"v2"');
      await insertCard(trx, draftOf(USEFUL), Buffer.alloc(100));
      return ok(undefined);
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
      draftOf({ ...USEFUL, nuance: 'warm', examples: ['A.'], style: 'Formal' }),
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
      const entity: CardEntity = expectOk(mapCardRowToEntity(row, tags));
      expect(entity).toStrictEqual({ id: row.id, ...D0, ...draft });
      if (draft.kind === 'glossary') {
        const untagged = expectOk(mapCardRowToEntity(row));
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
    expect(allDbErr(bad, mapCardRowToEntity, 'map_card_row')).toBe(true);
  });
});

describe('review log row mappers', () => {
  it('round-trips PreviousSrsState and rejects corrupt snapshots or invalid ratings', async () => {
    const ky = openTracked(':memory:').kysely;
    const card = await insertCard(ky, draftOf(USEFUL));
    const fRow = await insertLog(ky, card.id, 'forgot', 0, 1);
    const gRow = await insertLog(ky, card.id, 'good', 1, 0);
    const base = { cardId: card.id, reviewedAt: NOW, previousState: SNAP };
    const mapL = (r: ReviewLogRow) => expectOk(mapReviewLogRow(r));
    const mapped: readonly ReviewLogRecord[] = [mapL(fRow), mapL(gRow)];
    expect(mapped).toStrictEqual([
      { ...base, id: fRow.id, rating: 'forgot', isCorrect: false, isFirstTry: true },
      { ...base, id: gRow.id, rating: 'good', isCorrect: true, isFirstTry: false },
    ]);
    const bad: readonly ReviewLogRow[] = [
      { ...fRow, previous_state_json: '{broken' },
      { ...fRow, previous_state_json: JSON.stringify({ ...SNAP, state: 9 }) },
      { ...fRow, rating: 'again' },
    ];
    expect(allDbErr(bad, mapReviewLogRow, 'map_review_log_row')).toBe(true);
  });
});
