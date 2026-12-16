import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase, type DbHandle } from '../../src/main/boundary/db/connection';
import { readDataVersion } from '../../src/main/boundary/db/migrations';
import * as C from '../../src/main/boundary/db/repos/cards-repo';
import * as R from '../../src/main/boundary/db/repos/review-logs-repo';
import * as S from '../../src/main/boundary/db/repos/settings-repo';
import * as T from '../../src/main/boundary/db/repos/taxonomy-repo';
import * as M from '../../src/main/services/migration-service';
import type { EmbedBatchFn, MigrateV2Options } from '../../src/main/services/migration-service';
import { getSettings } from '../../src/main/services/settings-service';
import { upgradeV2UserDataDir } from '../../src/main/startup-upgrade';
import type { CardKind } from '../../src/shared/contracts/cards';
import { err, ok, type Result } from '../../src/shared/contracts/result';
import type { V2ImportReport } from '../../src/shared/contracts/settings';

const V2_DDL = `CREATE TABLE cards (id INTEGER PRIMARY KEY AUTOINCREMENT, type TEXT NOT NULL, front TEXT NOT NULL, back TEXT NOT NULL, style TEXT, label TEXT, imageUrl TEXT, sourceContext TEXT, useCount INTEGER DEFAULT 0, encounterCount INTEGER DEFAULT 1, manualReviewCount INTEGER DEFAULT 0, repetitions INTEGER DEFAULT 1, interval INTEGER DEFAULT 1, easeFactor REAL DEFAULT 2.5, nextReviewDate TEXT DEFAULT '2026-10-25T19:00:00.000Z', createdAt TEXT DEFAULT '2026-09-01 08:15:00', updatedAt TEXT DEFAULT '2026-10-15 10:38:07', state INTEGER DEFAULT 0, lapses INTEGER DEFAULT 0, embedding TEXT);
CREATE TABLE card_tags (id INTEGER PRIMARY KEY AUTOINCREMENT, cardId INTEGER NOT NULL, domain TEXT NOT NULL COLLATE NOCASE, field TEXT COLLATE NOCASE);
CREATE TABLE review_logs (id INTEGER PRIMARY KEY AUTOINCREMENT, cardId INTEGER NOT NULL, isCorrect BOOLEAN NOT NULL, rating TEXT, elapsedTime REAL, isFirstTry BOOLEAN NOT NULL, previousState TEXT, reviewDate TEXT);
CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);`;

const PRESENT_IMG = 'img_1700000001003_12345678.png';
const PNG_BYTES = Buffer.from('89504e470d0a1a0a0000000d494844520102', 'hex');
const V2_SEED_SQL = `INSERT INTO cards (id,type,front,back,style,label,imageUrl) VALUES (10,'Useful Expressions','lantern glow','Soft amber lamp light.','Formal',NULL,NULL),(11,'Daily Words','[Image Only]','ceramic ladle',NULL,NULL,'img_1700000001001_deadbeef.png'),(20,'Useful Expressions','velvet hush','Quiet across'||char(10)||'  the whole hall.','General',NULL,NULL),(30,'Daily Words','打开开关','put on / turn on',NULL,NULL,'img_1700000001002_cafebabe.webp'),(31,'Daily Words','木质书架','oak bookcase',NULL,NULL,'img_1700000001003_12345678.png'),(32,'Daily Words','teapot','茶壶',NULL,NULL,NULL),(40,'Glossary','光子谐振'||char(10)||'photon resonance','光波共振'||char(10)||'Light wave resonance.',NULL,'Optics/Lasers, Physics/Waves',NULL),(41,'Glossary','磁通密度'||char(10)||'magnetic flux density','磁力线密度'||char(10)||'Magnetic field density.',NULL,NULL,NULL),(50,'Ready Versions','清晨微风','morning breeze',NULL,'Noun Phrase',NULL);
UPDATE cards SET useCount=3,encounterCount=5,manualReviewCount=2,repetitions=4,interval=12,easeFactor=2.65,state=2,lapses=1 WHERE id=10;
INSERT INTO card_tags (cardId,domain,field) VALUES (40,'Optics','Lasers'),(40,'Physics','Waves');
INSERT INTO settings VALUES ('theme','light'),('aiModel','old-model'),('semanticMatchDistance','1.4'),('aiKey','sk-secret'),('semantic_model_version','minilm_v1');`;

const ARCHIVE_DIR = 'C:\\Users\\luzeb\\Documents\\wordie-archive-2026-10-27\\appdata-wordie';
const ARCHIVE_SQLITE = join(ARCHIVE_DIR, 'wordie.sqlite');
const ARCHIVE_CONFIG = join(ARCHIVE_DIR, 'config.json');
const [handles, dirs, dbs]: [DbHandle[], string[], Database.Database[]] = [[], [], []];

afterEach(async () => {
  for (const h of handles.splice(0)) if (h.sqlite.open) await h.close();
  for (const db of dbs.splice(0)) if (db.open) db.close();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const okVal = <TVal>(res: Result<TVal>): TVal => {
  expect(res.ok).toBe(true);
  if (!res.ok) throw new Error(`${res.error.code}: ${res.error.message}`);
  return res.value;
};
const errCode = (res: Result<unknown>): string => (res.ok ? 'OK' : res.error.code);
const openMem = (): DbHandle => {
  const h = okVal(openDatabase(':memory:'));
  return (handles.push(h), h);
};
const mkDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'wordie-mig-svc-'));
  return (dirs.push(dir), dir);
};
const sha256File = (p: string) => createHash('sha256').update(readFileSync(p)).digest('hex');
const makeVec = (seed: number) => {
  const vec = new Float32Array(384);
  return ((vec[0] = seed), vec);
};
const prevJson = (state: number, repetitions: number, interval: number, encounterCount: number) => {
  const b = { state, repetitions, interval, easeFactor: 2.5, lapses: 0 };
  return JSON.stringify({ ...b, nextReviewDate: '2026-10-14T19:00:00.000Z', encounterCount });
};

const seedSyntheticArchive = (): { sqlitePath: string; configJsonPath: string } => {
  const dir = mkDir();
  const [sqlitePath, configJsonPath] = [join(dir, 'wordie.sqlite'), join(dir, 'config.json')];
  mkdirSync(join(dir, 'images'));
  writeFileSync(join(dir, 'images', PRESENT_IMG), PNG_BYTES);
  const db = new Database(sqlitePath);
  dbs.push(db);
  db.exec(`${V2_DDL}\n${V2_SEED_SQL}`);
  const lSql =
    'INSERT INTO review_logs (id,cardId,isCorrect,rating,elapsedTime,isFirstTry,previousState,reviewDate) VALUES (?,?,?,?,?,?,?,?)';
  const lIns = db.prepare(lSql);
  lIns.run(1, 10, 0, 'again', 1.9, 1, prevJson(2, 3, 8, 4), '2026-10-20T05:48:09.630Z');
  lIns.run(2, 30, 1, 'easy', 1.1, 1, prevJson(0, 1, 1, 1), '2026-10-20T05:49:27.232Z');
  lIns.run(3, 11, 1, 'good', 2.2, 1, prevJson(0, 1, 1, 1), '2026-10-20T05:49:30.478Z');
  db.close();
  const cfgA = { aiModel: 'gemini-3.8-flash', skipSplashScreen: 'true' };
  const cfg = { ...cfgA, practiceUsageCount: '4', sketchEngineKey: 'se' };
  writeFileSync(configJsonPath, JSON.stringify(cfg));
  return { sqlitePath, configJsonPath };
};

const assertSyntheticCards = async (db: DbHandle): Promise<void> => {
  const byId = async (id: number) => okVal(await C.getCardById(db, id));
  expect(okVal(await C.listCards(db)).map((c) => c.id)).toStrictEqual([10, 20, 30, 31, 40, 41, 50]);
  const u10 = { kind: 'useful_expression', style: 'Formal', useCount: 3, encounterCount: 5 };
  const s10 = { manualReviewCount: 2, repetitions: 4, intervalDays: 12, easeFactor: 2.65 };
  const t10 = { state: 2, lapses: 1, createdAt: '2026-09-01T08:15:00.000Z' };
  const w10 = { ...u10, ...s10, ...t10, updatedAt: '2026-10-15T10:38:07.000Z' };
  expect(await byId(10)).toMatchObject(w10);
  expect(await byId(20)).toMatchObject({ definition: 'Quiet across the whole hall.' });
  const c30 = await byId(30);
  const w30 = { kind: 'daily_word', promptZh: '打开开关', candidates: ['put on / turn on'] };
  expect(c30).toMatchObject(w30);
  expect('imageFilename' in c30 ? c30.imageFilename : undefined).toBeUndefined();
  expect(await byId(31)).toMatchObject({ kind: 'daily_word', imageFilename: PRESENT_IMG });
  const g40 = { kind: 'glossary', termCn: '光子谐振', termEn: 'photon resonance' };
  const t1 = { domain: 'Optics', field: 'Lasers' };
  const t2 = { domain: 'Physics', field: 'Waves' };
  expect(await byId(40)).toMatchObject({ ...g40, tags: [t1, t2] });
  expect(await byId(41)).toMatchObject({ kind: 'glossary', tags: [] });
  const r50 = { kind: 'ready_version', sourceZh: '清晨微风', translationsEn: ['morning breeze'] };
  expect(await byId(50)).toMatchObject({ ...r50, syntacticCategory: 'Noun Phrase' });
};

const assertSyntheticExtras = async (db: DbHandle): Promise<void> => {
  const eRows = okVal(await C.listCardEmbeddings(db));
  const ids = [10, 20, 30, 31, 40, 41, 50];
  const gotEmb = eRows.map((e) => [e.id, e.embedding.length, e.embedding[0]]);
  expect(gotEmb).toStrictEqual(ids.map((id, i) => [id, 384, i + 1]));
  const q = async (query: string) => okVal(await C.searchCardsFts(db, { query })).map((c) => c.id);
  const fts = [await q('光子'), await q('清晨'), await q('lantern'), await q('bookcase')];
  expect(fts).toStrictEqual([[40], [50], [10], [31]]);
  const tc1 = { domain: 'Optics', field: 'Lasers', sortOrder: 0, cardCount: 1 };
  const tc2 = { domain: 'Physics', field: 'Waves', sortOrder: 0, cardCount: 1 };
  expect(okVal(await T.listTaxonomyCounts(db))).toStrictEqual([tc1, tc2]);
  const logs = okVal(await R.listReviewLogs(db));
  const gotL = logs.map((l) => [
    l.id,
    l.cardId,
    l.rating,
    l.isCorrect,
    l.previousState.intervalDays,
  ]);
  const [l1, l2] = [
    [2, 30, 'easy', true, 1],
    [1, 10, 'forgot', false, 8],
  ];
  expect(gotL).toStrictEqual([l1, l2]);
  const setA = { aiModel: 'gemini-3.8-flash', practiceUsageCount: 4, semanticMatchDistance: 1.4 };
  const setB = {
    aiKey: 'sk-secret',
    sketchEngineKey: 'se',
    skipSplashScreen: true,
    theme: 'light',
  };
  expect(okVal(await S.getAllSettings(db))).toStrictEqual({ ...setA, ...setB });
};

describe('migration-service pure helpers', () => {
  it('normalizes timestamps and merges settings with coercion, precedence, and omissions', () => {
    expect(M.normalizeV2Timestamp('2026-10-15 10:38:07')).toBe('2026-10-15T10:38:07.000Z');
    expect(M.normalizeV2Timestamp('2026-10-20T05:48:09.630Z')).toBe('2026-10-20T05:48:09.630Z');
    const dropA = { easyThreshold: '3', goodThreshold: '7' };
    const dropB = { srsReward: '1.2', srsPenalty: '0.8', semantic_model_version: 'minilm_v1' };
    const keys = { aiKey: 'sk', sketchEngineKey: 'se' };
    const sqlA = { theme: 'light', aiUrl: 'https://bboluo.com/v1', aiModel: '[L]gemini-3.5-flash' };
    const skUrl = 'https://api.sketchengine.eu/bonito/run.cgi';
    const sqlB = { sketchEngineUrl: skUrl, sketchEngineValidUntil: '2026-09-18' };
    const sqlC = { semanticMatchDistance: '1.4', rewriteDivider: '18' };
    const cfgA = { aiModel: '[L]gemini-3.8-flash', sketchEngineValidUntil: '2026-09-20' };
    const cfgB = { themeColor: 'monochrome', skipSplashScreen: 'true' };
    const cfgC = { autoDownloadUpdates: 'false', practiceUsageCount: '4' };
    const got = M.mergeV2Settings(
      { ...sqlA, ...sqlB, ...sqlC, ...keys, ...dropA, ...dropB },
      { ...cfgA, ...cfgB, ...cfgC, ...keys, ...dropA },
    );
    const wA = { theme: 'light', themeColor: 'monochrome', aiUrl: sqlA.aiUrl, ...keys };
    const wB = { aiModel: cfgA.aiModel, sketchEngineUrl: skUrl };
    const wC = { sketchEngineValidUntil: '2026-09-20', semanticMatchDistance: 1.4 };
    const wD = { skipSplashScreen: true, autoDownloadUpdates: false };
    expect(got).toStrictEqual({ ...wA, ...wB, ...wC, ...wD, practiceUsageCount: 4 });
    const natA = { skipSplashScreen: false, autoDownloadUpdates: true, practiceUsageCount: 7 };
    const natB = { semanticMatchDistance: 1.2, rewriteDivider: 25 };
    expect(M.mergeV2Settings({}, { ...natA, ...natB })).toStrictEqual({
      ...natA,
      semanticMatchDistance: 1.2,
    });
  });
});

describe('importV2Archive synthetic end-to-end', () => {
  it('migrates all card kinds, anomalies, C3 embeddings, FTS5, tags, logs, and settings', async () => {
    const db = openMem();
    const { sqlitePath, configJsonPath } = seedSyntheticArchive();
    const captured: string[] = [];
    const embedBatch: EmbedBatchFn = (texts) => {
      captured.push(...texts);
      return Promise.resolve(ok(texts.map((_, i) => makeVec(i + 1))));
    };
    const opts: MigrateV2Options = { sqlitePath, configJsonPath, embedBatch };
    const report: V2ImportReport = okVal(await M.importV2Archive(db, opts));
    const rA = { sourceCardCount: 9, importedCardCount: 7, normalizedNewlineCardIds: [20] };
    const rB = { untaggedGlossaryIds: [41], clearedImageRefs: [11, 30], importedTagCount: 2 };
    const rC = { importedReviewLogCount: 2, skippedReviewLogIds: [3] };
    const s1 = { id: 11, reason: 'image_only_missing_asset' };
    const s2 = { id: 32, reason: 'reversed_language_fields' };
    expect(report).toStrictEqual({ ...rA, ...rB, ...rC, skippedCards: [s1, s2] });
    expect(captured).toStrictEqual([
      'lantern glow \u2014 Soft amber lamp light.',
      'velvet hush \u2014 Quiet across the whole hall.',
      'put on / turn on \u2014 打开开关',
      'oak bookcase \u2014 木质书架',
      'photon resonance \u2014 Light wave resonance.',
      'magnetic flux density \u2014 Magnetic field density.',
      'morning breeze \u2014 清晨微风',
    ]);
    await assertSyntheticCards(db);
    await assertSyntheticExtras(db);
  });
});

describe('importV2Archive failure rollback', () => {
  it('rolls back on embedBatch error, wrong count/dim, or loader error without mutating DB', async () => {
    const db = openMem();
    okVal(await S.setSettings(db, { theme: 'dark' }));
    const { sqlitePath, configJsonPath } = seedSyntheticArchive();
    const eObj = { code: 'EMBEDDER_ERROR' as const, modelId: 'm1', cause: 'oom', message: 'fail' };
    const fail: EmbedBatchFn = () => Promise.resolve(err(eObj));
    const short: EmbedBatchFn = () => Promise.resolve(ok([]));
    const badDim: EmbedBatchFn = (t) => Promise.resolve(ok(t.map(() => new Float32Array(128))));
    const run = async (embedBatch: EmbedBatchFn, path = sqlitePath) =>
      errCode(await M.importV2Archive(db, { sqlitePath: path, configJsonPath, embedBatch }));
    const miss = join(mkDir(), 'x.db');
    const got = [await run(fail), await run(short), await run(badDim), await run(short, miss)];
    const want = ['EMBEDDER_ERROR', 'EMBEDDER_ERROR', 'EMBEDDER_ERROR', 'FS_ARCHIVE_ERROR'];
    expect(got).toStrictEqual(want);
    const [cs, ts] = [okVal(await C.listCards(db)), okVal(await T.listTaxonomyCounts(db))];
    expect([cs, ts, okVal(await R.listReviewLogs(db))]).toStrictEqual([[], [], []]);
    expect(okVal(await S.getAllSettings(db))).toStrictEqual({ theme: 'dark' });
  });
});

describe('importV2Archive real archived dataset', () => {
  it('verifies ADR-0009 report counts and zero source mutation when archive exists', async () => {
    if (!existsSync(ARCHIVE_SQLITE)) {
      expect(existsSync(ARCHIVE_SQLITE)).toBe(false);
      return;
    }
    const db = openMem();
    const beforeHash = sha256File(ARCHIVE_SQLITE);
    const stub: EmbedBatchFn = (t) => Promise.resolve(ok(t.map((_, i) => makeVec(i + 1))));
    const opt = { sqlitePath: ARCHIVE_SQLITE, configJsonPath: ARCHIVE_CONFIG, embedBatch: stub };
    const rep = okVal(await M.importV2Archive(db, opt));
    expect(sha256File(ARCHIVE_SQLITE)).toBe(beforeHash);
    const rA = { sourceCardCount: 1066, importedCardCount: 1064, normalizedNewlineCardIds: [413] };
    const rB = { untaggedGlossaryIds: [867], importedTagCount: 598, importedReviewLogCount: 2 };
    const s1 = { id: 11, reason: 'image_only_missing_asset' };
    const s2 = { id: 725, reason: 'reversed_language_fields' };
    expect(rep).toMatchObject({ ...rA, ...rB, skippedReviewLogIds: [3], skippedCards: [s1, s2] });
    const clr = [rep.clearedImageRefs.length, rep.clearedImageRefs.includes(11)];
    expect(clr).toStrictEqual([187, true]);
    expect(okVal(await T.listTaxonomyCounts(db)).length).toBe(112);
    const cards = okVal(await C.listCards(db));
    const kinds: readonly CardKind[] = [
      'useful_expression',
      'daily_word',
      'glossary',
      'ready_version',
    ];
    const gotCnt = kinds.map((k) => cards.filter((c) => c.kind === k).length);
    expect([cards.length, gotCnt]).toStrictEqual([1064, [360, 246, 394, 64]]);
    const set = okVal(await S.getAllSettings(db));
    const sA = { theme: 'light', aiModel: '[L]gemini-3.8-flash' };
    const sB = { sketchEngineValidUntil: '2026-09-20', skipSplashScreen: true };
    const sC = { practiceUsageCount: 4, semanticMatchDistance: 1.4 };
    expect(set).toMatchObject({ ...sA, ...sB, ...sC });
    const has = ['semantic_model_version' in set, typeof set['aiKey'] === 'string'];
    expect(has).toStrictEqual([false, true]);
  });
});

describe('upgradeV2UserDataDir atomic startup upgrade', () => {
  it('upgrades in place with data_version=3, archives v2 files, preserves keys, and rolls back on failure', async () => {
    const { sqlitePath } = seedSyntheticArchive();
    const userDir = dirname(sqlitePath);
    const beforeHash = sha256File(sqlitePath);
    const failEmb: EmbedBatchFn = () =>
      Promise.resolve(
        err({ code: 'EMBEDDER_ERROR', modelId: 'm1', cause: 'net', message: 'fail' }),
      );
    expect(errCode(await upgradeV2UserDataDir(userDir, failEmb))).toBe('EMBEDDER_ERROR');
    expect(sha256File(sqlitePath)).toBe(beforeHash);
    expect(existsSync(join(userDir, 'wordie.v3-migrating.sqlite'))).toBe(false);
    const okEmb: EmbedBatchFn = (ts) => Promise.resolve(ok(ts.map((_, i) => makeVec(i + 1))));
    const upgraded = okVal(await upgradeV2UserDataDir(userDir, okEmb));
    expect(upgraded).not.toBeNull();
    if (upgraded === null) return;
    expect([upgraded.report.importedCardCount, existsSync(upgraded.backupDir)]).toEqual([7, true]);
    expect(existsSync(join(upgraded.backupDir, 'wordie.sqlite'))).toBe(true);
    expect(existsSync(join(userDir, 'images', PRESENT_IMG))).toBe(true);
    const liveDb = okVal(openDatabase(sqlitePath));
    handles.push(liveDb);
    expect(okVal(readDataVersion(liveDb.sqlite))).toBe(3);
    expect(okVal(await S.getAllSettings(liveDb))).toMatchObject({
      aiKey: 'sk-secret',
      sketchEngineKey: 'se',
    });
    expect(okVal(await upgradeV2UserDataDir(userDir, okEmb))).toBeNull();
  });

  it('upgrades a released v2.3.2 database with dirty text, stringified shortcuts, and misnamed images', async () => {
    const userDir = mkDir();
    const sqlitePath = join(userDir, 'wordie.sqlite');
    mkdirSync(join(userDir, 'images'));
    const misnamedJpg = 'img_1700000009000_aabbccdd.png';
    const avifAsPng = 'img_1700000009001_eeff0011.png';
    writeFileSync(
      join(userDir, 'images', misnamedJpg),
      Buffer.from('ffd8ffe000104a4649460001', 'hex'),
    );
    writeFileSync(
      join(userDir, 'images', avifAsPng),
      Buffer.from('0000001c6674797061766966', 'hex'),
    );
    const db = new Database(sqlitePath);
    dbs.push(db);
    db.exec(
      [
        'CREATE TABLE cards (id INTEGER PRIMARY KEY AUTOINCREMENT, type TEXT NOT NULL, front TEXT NOT NULL, back TEXT NOT NULL, style TEXT, label TEXT, imageUrl TEXT, sourceContext TEXT, useCount INTEGER DEFAULT 0, encounterCount INTEGER DEFAULT 0, manualReviewCount INTEGER DEFAULT 0, repetitions INTEGER DEFAULT 0, interval INTEGER DEFAULT 0, easeFactor REAL DEFAULT 2.5, nextReviewDate TEXT, createdAt TEXT, updatedAt TEXT, state INTEGER DEFAULT 0, lapses INTEGER DEFAULT 0, embedding TEXT);',
        'CREATE TABLE review_logs (id INTEGER PRIMARY KEY AUTOINCREMENT, cardId INTEGER NOT NULL, isCorrect BOOLEAN NOT NULL, rating TEXT, elapsedTime REAL, isFirstTry BOOLEAN NOT NULL, previousState TEXT, reviewDate TEXT);',
      ].join('\n'),
    );
    const insCard = db.prepare(
      'INSERT INTO cards (id,type,front,back,style,label,imageUrl,nextReviewDate,createdAt,updatedAt) VALUES (?,?,?,?,?,?,?,NULL,?,?)',
    );
    const ts = '2026-09-01 08:15:00';
    insCard.run(
      1,
      'Useful Expressions',
      'break\nthe ice',
      'Ease initial tension.',
      null,
      null,
      null,
      ts,
      ts,
    );
    insCard.run(
      2,
      'Glossary',
      '光束\nlight beam',
      '定向光流\n\ndirected light flow',
      null,
      'Optics/Lasers, Physics\\Waves',
      null,
      ts,
      ts,
    );
    insCard.run(
      3,
      'Glossary',
      'single-line-broken-glossary',
      'no newline',
      null,
      'Optics/Lasers',
      null,
      ts,
      ts,
    );
    insCard.run(
      4,
      'Ready Versions',
      '清晨微风',
      'morning breeze\n\nearly wind',
      null,
      null,
      null,
      ts,
      ts,
    );
    insCard.run(5, 'Daily Words', '木质书架', 'oak bookcase', null, null, misnamedJpg, ts, ts);
    insCard.run(6, 'Daily Words', '陶瓷杯', 'ceramic mug', null, null, avifAsPng, ts, ts);
    const nullNextPrev = JSON.stringify({
      state: null,
      repetitions: 0,
      interval: 1.6,
      easeFactor: 1.15,
      lapses: null,
      nextReviewDate: null,
    });
    db.prepare('UPDATE cards SET interval = 2.4, easeFactor = 1.2 WHERE id = 1').run();
    db.prepare(
      "INSERT INTO review_logs (id,cardId,isCorrect,rating,isFirstTry,previousState,reviewDate) VALUES (10,1,1,NULL,1,?,'2026-10-20T05:48:09.630Z')",
    ).run(nullNextPrev);
    db.prepare(
      "INSERT INTO review_logs (id,cardId,isCorrect,rating,isFirstTry,previousState,reviewDate) VALUES (11,1,0,NULL,1,NULL,'2026-10-20T05:49:00.000Z')",
    ).run();
    db.close();
    writeFileSync(
      join(userDir, 'config.json'),
      JSON.stringify({
        theme: 'dark',
        aiKey: 'sk-v2',
        rewriteDivider: '',
        semanticMatchDistance: '9.9',
        promptGlossary: 'legacy-v2-prompt',
        customShortcuts: JSON.stringify({
          'revision.edit': 'E',
          'nav.search': 'Ctrl+F',
          'legacy.unknown': 'Alt+9',
        }),
      }),
    );

    const okEmb: EmbedBatchFn = (tsList) =>
      Promise.resolve(ok(tsList.map((_, i) => makeVec(i + 1))));
    const upgraded = okVal(await upgradeV2UserDataDir(userDir, okEmb));
    expect(upgraded).not.toBeNull();
    if (upgraded === null) return;
    expect(upgraded.report).toStrictEqual({
      sourceCardCount: 6,
      importedCardCount: 5,
      skippedCards: [{ id: 3, reason: 'malformed_v2_card' }],
      normalizedNewlineCardIds: [1],
      untaggedGlossaryIds: [],
      clearedImageRefs: [6],
      importedTagCount: 2,
      importedReviewLogCount: 1,
      skippedReviewLogIds: [11],
    });
    const liveDb = okVal(openDatabase(sqlitePath));
    handles.push(liveDb);
    expect(okVal(await C.getCardById(liveDb, 1))).toMatchObject({
      kind: 'useful_expression',
      expression: 'break the ice',
      style: 'General',
      nextReviewDate: '2026-09-01T08:15:00.000Z',
    });
    expect(okVal(await C.getCardById(liveDb, 2))).toMatchObject({
      kind: 'glossary',
      defCn: '定向光流',
      defEn: 'directed light flow',
      tags: [
        { domain: 'Optics', field: 'Lasers' },
        { domain: 'Physics', field: 'Waves' },
      ],
    });
    expect(okVal(await C.getCardById(liveDb, 4))).toMatchObject({
      kind: 'ready_version',
      syntacticCategory: 'Noun Phrase',
      translationsEn: ['morning breeze', 'early wind'],
    });
    expect(okVal(await C.getCardById(liveDb, 5))).toMatchObject({
      kind: 'daily_word',
      imageFilename: 'img_1700000009000_aabbccdd.jpg',
    });
    expect(existsSync(join(userDir, 'images', 'img_1700000009000_aabbccdd.jpg'))).toBe(true);
    const appSettings = okVal(await getSettings(liveDb)).settings;
    expect(appSettings).toMatchObject({
      theme: 'dark',
      aiKey: 'sk-v2',
      rewriteMaxCandidates: 100,
      rewriteMinSimilarity: null,
      semanticMatchDistance: 1.4,
    });
    expect([
      appSettings.customShortcuts['nav.search'],
      appSettings.customShortcuts['revision.edit'],
    ]).toStrictEqual(['Ctrl+F', 'Ctrl+E']);
  });
});
