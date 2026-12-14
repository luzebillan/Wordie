import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { loadV2Archive } from '../../src/main/boundary/fs-archive/v2-loader';
import type { V2ArchiveSnapshot, V2CardRow } from '../../src/main/boundary/fs-archive/v2-loader';
import type { V2CardTagRow, V2ReviewLogRow } from '../../src/main/boundary/fs-archive/v2-loader';
import type { Result } from '../../src/shared/contracts/result';

const V2_DDL = [
  'CREATE TABLE cards (id INTEGER PRIMARY KEY AUTOINCREMENT, type TEXT NOT NULL, front TEXT NOT NULL, back TEXT NOT NULL, style TEXT, label TEXT, imageUrl TEXT, sourceContext TEXT, useCount INTEGER DEFAULT 0, encounterCount INTEGER DEFAULT 0, manualReviewCount INTEGER DEFAULT 0, repetitions INTEGER DEFAULT 0, interval INTEGER DEFAULT 0, easeFactor REAL DEFAULT 2.5, nextReviewDate TEXT, createdAt TEXT, updatedAt TEXT, state INTEGER DEFAULT 0, lapses INTEGER DEFAULT 0, embedding TEXT);',
  'CREATE TABLE card_tags (id INTEGER PRIMARY KEY AUTOINCREMENT, cardId INTEGER NOT NULL, domain TEXT NOT NULL COLLATE NOCASE, field TEXT COLLATE NOCASE);',
  'CREATE TABLE review_logs (id INTEGER PRIMARY KEY AUTOINCREMENT, cardId INTEGER NOT NULL, isCorrect BOOLEAN NOT NULL, rating TEXT, elapsedTime REAL, isFirstTry BOOLEAN NOT NULL, previousState TEXT, reviewDate TEXT);',
  'CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);',
].join('\n');

const VALID_IMG = 'img_1700000001000_abcdef12.png';
const PNG_MAGIC = Buffer.from('89504e470d0a1a0a0000000d494844520102', 'hex');
const JPG_MAGIC = Buffer.from('ffd8ffe000104a4649460001', 'hex');
const [T_NEXT, T_REV] = ['2026-10-24T19:00:00.000Z', '2026-10-20T05:48:09.630Z'];
const [T_CRE, T_UPD] = ['2026-09-01 08:15:00', '2026-10-20 05:49:27'];
const T_PREV = '2026-10-14T19:00:00.000Z';
const CARD_A = { id: 7, type: 'Glossary', front: '光束\nlight beam', style: null };
const CARD_B = { back: '定向光流\ndirected light flow', label: 'Optics/Lasers', imageUrl: null };
const CARD_C = { useCount: 2, encounterCount: 5, manualReviewCount: 1, repetitions: 3 };
const CARD_D = { interval: 9, easeFactor: 2.65, state: 2, lapses: 1 };
const CARD_T = { nextReviewDate: T_NEXT, createdAt: T_CRE, updatedAt: T_UPD };
const WANT_CARD: V2CardRow = { ...CARD_A, ...CARD_B, ...CARD_C, ...CARD_D, ...CARD_T };
const WANT_TAG: V2CardTagRow = { cardId: 7, domain: 'Optics', field: 'Lasers' };
const PREV_SRS = { state: 0 as const, repetitions: 1, intervalDays: 4, easeFactor: 2.5, lapses: 0 };
const LOG_A = { id: 1, cardId: 7, isCorrect: true, rating: 'good', isFirstTry: true };
const PREV_ST = { ...PREV_SRS, nextReviewDate: T_PREV };
const WANT_LOG: V2ReviewLogRow = { ...LOG_A, previousState: PREV_ST, reviewDate: T_REV };
const [dirs, dbs]: [string[], Database.Database[]] = [[], []];

afterEach(() => {
  for (const db of dbs.splice(0)) if (db.open) db.close();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const mkDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'wordie-v2-loader-'));
  return (dirs.push(dir), dir);
};
const sha256File = (p: string): string =>
  createHash('sha256').update(readFileSync(p)).digest('hex');
const okVal = <T>(res: Result<T>): T => {
  expect(res.ok).toBe(true);
  if (!res.ok) throw new Error(`${res.error.code}: ${res.error.message}`);
  return res.value;
};
const migrateErr = (res: Result<V2ArchiveSnapshot>): readonly [string, string] => {
  if (res.ok) return ['OK', ''];
  return [res.error.code, res.error.code === 'FS_ARCHIVE_ERROR' ? res.error.action : ''];
};
const seedV2Db = (dbPath: string, extraSql = ''): void => {
  const db = new Database(dbPath);
  dbs.push(db);
  db.exec(V2_DDL);
  const rawPrev = { state: 0, repetitions: 1, interval: 4, easeFactor: 2.5, lapses: 0 };
  const prev = JSON.stringify({ ...rawPrev, nextReviewDate: T_PREV, encounterCount: 1 });
  const cSql =
    'INSERT INTO cards (id,type,front,back,style,label,imageUrl,useCount,encounterCount,manualReviewCount,repetitions,interval,easeFactor,nextReviewDate,createdAt,updatedAt,state,lapses) VALUES (7,?,?,?,NULL,?,NULL,2,5,1,3,9,2.65,?,?,?,2,1)';
  db.prepare(cSql).run(CARD_A.type, CARD_A.front, CARD_B.back, CARD_B.label, T_NEXT, T_CRE, T_UPD);
  db.exec("INSERT INTO card_tags (cardId,domain,field) VALUES (7,'Optics','Lasers');");
  const lSql =
    "INSERT INTO review_logs (id,cardId,isCorrect,rating,elapsedTime,isFirstTry,previousState,reviewDate) VALUES (1,7,1,'good',2.093,1,?,?)";
  db.prepare(lSql).run(prev, T_REV);
  db.exec("INSERT INTO settings VALUES ('theme','light'),('aiModel','old-model');");
  if (extraSql !== '') db.exec(extraSql);
  db.close();
};

describe('loadV2Archive valid snapshot', () => {
  it('reads typed rows, maps previousState.interval, filters images, and keeps DB unchanged', async () => {
    const dir = mkDir();
    const [dbP, cfgP, imgD] = [join(dir, 'v2.db'), join(dir, 'cfg.json'), join(dir, 'images')];
    seedV2Db(dbP);
    mkdirSync(imgD);
    writeFileSync(join(imgD, VALID_IMG), PNG_MAGIC);
    writeFileSync(join(imgD, 'img_1700000002000_deadbeef.png'), Buffer.from('avif-or-corrupt'));
    writeFileSync(join(imgD, 'ignore.txt'), 'not-an-image');
    const cfg = { aiModel: 'new-model', skipSplashScreen: 'true', practiceUsageCount: '4' };
    writeFileSync(cfgP, JSON.stringify(cfg));
    const beforeHash = sha256File(dbP);
    const snap: V2ArchiveSnapshot = okVal(await loadV2Archive(dbP, cfgP));
    expect(sha256File(dbP)).toBe(beforeHash);
    const wantRows = [[WANT_CARD], [WANT_TAG], [WANT_LOG]];
    expect([snap.cards, snap.cardTags, snap.reviewLogs]).toStrictEqual(wantRows);
    expect(snap.sqliteSettings).toStrictEqual({ theme: 'light', aiModel: 'old-model' });
    expect([snap.configSettings, [...snap.existingImages]]).toStrictEqual([cfg, [VALID_IMG]]);
  });
});

describe('loadV2Archive optional config and errors', () => {
  it('omits configSettings cleanly when configJsonPath is omitted', async () => {
    const dbP = join(mkDir(), 'wordie.sqlite');
    seedV2Db(dbP);
    const snap = okVal(await loadV2Archive(dbP));
    const wantSet = { theme: 'light', aiModel: 'old-model' };
    expect([snap.configSettings, snap.existingImages.size]).toStrictEqual([{}, 0]);
    expect([snap.cards, snap.sqliteSettings]).toStrictEqual([[WANT_CARD], wantSet]);
  });

  it('returns FS_ARCHIVE_ERROR(v2_migrate) on missing/corrupt DB, bad config, or corrupt log', async () => {
    const dir = mkDir();
    const [okDb, badDb, badCfg] = [join(dir, 'ok.db'), join(dir, 'bad.db'), join(dir, 'bad.json')];
    const [log1, log2] = [join(dir, 'log1.db'), join(dir, 'log2.db')];
    seedV2Db(okDb);
    writeFileSync(badDb, 'not-a-sqlite-file');
    writeFileSync(badCfg, '{invalid-json');
    seedV2Db(log1, "UPDATE review_logs SET previousState = '{corrupt' WHERE id = 1;");
    seedV2Db(log2, "UPDATE review_logs SET previousState = '{}' WHERE id = 1;");
    const got = [
      migrateErr(await loadV2Archive(join(dir, 'missing.sqlite'))),
      migrateErr(await loadV2Archive(badDb)),
      migrateErr(await loadV2Archive(okDb, join(dir, 'missing.json'))),
      migrateErr(await loadV2Archive(okDb, badCfg)),
      migrateErr(await loadV2Archive(log1)),
      migrateErr(await loadV2Archive(log2)),
    ];
    expect(got).toStrictEqual(Array.from({ length: 6 }, () => ['FS_ARCHIVE_ERROR', 'v2_migrate']));
  });

  it('loads released v2.3.2 schema without card_tags or settings tables and nullable fields', async () => {
    const dbP = join(mkDir(), 'v2-released.sqlite');
    const db = new Database(dbP);
    dbs.push(db);
    db.exec(
      [
        'CREATE TABLE cards (id INTEGER PRIMARY KEY AUTOINCREMENT, type TEXT NOT NULL, front TEXT NOT NULL, back TEXT NOT NULL, style TEXT, label TEXT, imageUrl TEXT, sourceContext TEXT, useCount INTEGER DEFAULT 0, encounterCount INTEGER DEFAULT 0, manualReviewCount INTEGER DEFAULT 0, repetitions INTEGER DEFAULT 0, interval INTEGER DEFAULT 0, easeFactor REAL DEFAULT 2.5, nextReviewDate TEXT, createdAt TEXT, updatedAt TEXT, state INTEGER DEFAULT 0, lapses INTEGER DEFAULT 0, embedding TEXT);',
        'CREATE TABLE review_logs (id INTEGER PRIMARY KEY AUTOINCREMENT, cardId INTEGER NOT NULL, isCorrect BOOLEAN NOT NULL, rating TEXT, elapsedTime REAL, isFirstTry BOOLEAN NOT NULL, previousState TEXT, reviewDate TEXT);',
      ].join('\n'),
    );
    db.prepare(
      'INSERT INTO cards (id,type,front,back,style,label,nextReviewDate,createdAt,updatedAt) VALUES (7,?,?,?,?,?,NULL,?,?)',
    ).run(
      'Glossary',
      CARD_A.front,
      CARD_B.back,
      null,
      'Optics/Lasers, Physics\\Waves，DomainOnly',
      T_CRE,
      T_UPD,
    );
    const nullNextPrev = JSON.stringify({
      state: 0,
      repetitions: 0,
      interval: 0,
      easeFactor: 2.5,
      lapses: 0,
      nextReviewDate: null,
    });
    const insLog = db.prepare(
      'INSERT INTO review_logs (id,cardId,isCorrect,rating,isFirstTry,previousState,reviewDate) VALUES (?,?,?,?,?,?,?)',
    );
    insLog.run(1, 7, 1, null, 1, nullNextPrev, T_REV);
    insLog.run(2, 7, 0, null, 1, null, T_REV);
    db.close();

    const snap = okVal(await loadV2Archive(dbP));
    expect(snap.sqliteSettings).toStrictEqual({});
    expect(snap.cards[0]?.nextReviewDate).toBeNull();
    expect(snap.cardTags).toStrictEqual([
      { cardId: 7, domain: 'Optics', field: 'Lasers' },
      { cardId: 7, domain: 'Physics', field: 'Waves' },
    ]);
    expect(snap.reviewLogs[0]?.previousState).toStrictEqual({
      state: 0,
      repetitions: 0,
      intervalDays: 0,
      easeFactor: 2.5,
      lapses: 0,
      nextReviewDate: T_REV,
    });
    expect(snap.reviewLogs[0]?.rating).toBeNull();
    expect(snap.reviewLogs[1]?.previousState).toBeNull();
  });

  it('remaps v2 .png filenames containing valid JPEG bytes and ignores corrupt/AVIF files', async () => {
    const dir = mkDir();
    const [dbP, imgD] = [join(dir, 'v2.db'), join(dir, 'images')];
    seedV2Db(dbP);
    mkdirSync(imgD);
    const misnamedJpg = 'img_1700000003000_11223344.png';
    const corruptPng = 'img_1700000004000_55667788.png';
    writeFileSync(join(imgD, misnamedJpg), JPG_MAGIC);
    writeFileSync(join(imgD, corruptPng), Buffer.from('0000001c6674797061766966', 'hex'));
    const snap = okVal(await loadV2Archive(dbP));
    expect([...snap.existingImages]).toStrictEqual([misnamedJpg]);
    expect(snap.resolvedImages?.get(misnamedJpg)).toBe('img_1700000003000_11223344.jpg');
  });
});
