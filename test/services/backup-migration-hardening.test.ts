import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { createNewCardDefaults, validateCreateCardInput } from '../../src/domain/cards';
import { openDatabase, type DbHandle } from '../../src/main/boundary/db/connection';
import * as C from '../../src/main/boundary/db/repos/cards-repo';
import * as S from '../../src/main/boundary/db/repos/settings-repo';
import * as I from '../../src/main/boundary/fs-archive/images';
import * as B from '../../src/main/services/backup-service';
import * as M from '../../src/main/services/migration-service';
import { err, ok, type Result } from '../../src/shared/contracts/result';

type V2Opts = M.MigrateV2Options & Readonly<{ imagesDir?: string }>;

const [T0, T4] = ['2026-11-20T08:00:00.000Z', '2026-11-24T08:00:00.000Z'];
const PNG = Buffer.from('89504e470d0a1a0a0000000d494844520708', 'hex');
const PNG_ALT = Buffer.from('89504e470d0a1a0a0000000d49484452090a', 'hex');
const BLOCKER_IMG = 'img_9999999999999_ffffffff.png';
const [PRESENT_IMG, MISSING_IMG] = [
  'img_1700000001003_12345678.png',
  'img_1700000001002_cafebabe.webp',
];
const [NEW_IMG, OTHER_IMG] = ['img_1700000004000_abcd1234.png', 'img_1700000005000_beef5678.png'];
const D0 = createNewCardDefaults(T0);

const V2_DDL = `CREATE TABLE cards (id INTEGER PRIMARY KEY AUTOINCREMENT, type TEXT NOT NULL, front TEXT NOT NULL, back TEXT NOT NULL, style TEXT, label TEXT, imageUrl TEXT, sourceContext TEXT, useCount INTEGER DEFAULT 0, encounterCount INTEGER DEFAULT 1, manualReviewCount INTEGER DEFAULT 0, repetitions INTEGER DEFAULT 1, interval INTEGER DEFAULT 1, easeFactor REAL DEFAULT 2.5, nextReviewDate TEXT DEFAULT '2026-10-25T19:00:00.000Z', createdAt TEXT DEFAULT '2026-09-01 08:15:00', updatedAt TEXT DEFAULT '2026-10-15 10:38:07', state INTEGER DEFAULT 0, lapses INTEGER DEFAULT 0, embedding TEXT);
CREATE TABLE card_tags (id INTEGER PRIMARY KEY AUTOINCREMENT, cardId INTEGER NOT NULL, domain TEXT NOT NULL COLLATE NOCASE, field TEXT COLLATE NOCASE);
CREATE TABLE review_logs (id INTEGER PRIMARY KEY AUTOINCREMENT, cardId INTEGER NOT NULL, isCorrect BOOLEAN NOT NULL, rating TEXT, elapsedTime REAL, isFirstTry BOOLEAN NOT NULL, previousState TEXT, reviewDate TEXT);
CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);`;

const [handles, dbs, dirs]: [DbHandle[], Database.Database[], string[]] = [[], [], []];

afterEach(async () => {
  for (const h of handles.splice(0)) if (h.sqlite.open) await h.close();
  for (const db of dbs.splice(0)) if (db.open) db.close();
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

const okVal = <T>(res: Result<T>): T => {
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
  const dir = fs.mkdtempSync(join(tmpdir(), 'wordie-hardening-'));
  return (dirs.push(dir), dir);
};
const mkImgDir = (): string => {
  const dir = join(mkDir(), 'images');
  return (fs.mkdirSync(dir), dir);
};
const tempSiblings = (dir: string): string[] =>
  fs.readdirSync(dirname(dir)).filter((n) => /\.stage-|\.bak-/.test(n));
const mkBlocker = (dir: string, name: string, file: string): void => {
  fs.mkdirSync(join(dir, name));
  fs.writeFileSync(join(dir, name, file), 'block');
};
const embBlob = (v: number): Buffer => {
  const a = new Float32Array(384);
  a[0] = v;
  return Buffer.from(a.buffer, a.byteOffset, a.byteLength);
};
const okEmbed: M.EmbedBatchFn = (texts) =>
  Promise.resolve(
    ok(
      texts.map((_, i) => {
        const vec = new Float32Array(384);
        return ((vec[0] = i + 1), vec);
      }),
    ),
  );
const seedDaily = async (db: DbHandle, id: number, zh: string, en: string, img: string) => {
  const raw = { kind: 'daily_word', promptZh: zh, candidates: [en], imageFilename: img };
  const draft = okVal(validateCreateCardInput(raw));
  return okVal(
    await C.insertCard(db, { id, draft, embeddingBlob: embBlob(id), nowIso: T0, initial: D0 }),
  );
};
const setupBackupCase = async () => {
  const [srcDb, srcDir, outDir] = [openMem(), mkImgDir(), mkDir()];
  const { imageFilename: incomingImg } = okVal(
    await I.saveImageBytes(srcDir, PNG_ALT, 'png', 1700000002000),
  );
  await seedDaily(srcDb, 1, '陶瓷碗', 'ceramic bowl', incomingImg);
  const zip = join(outDir, 'in.wordie-backup.zip');
  okVal(await B.exportBackup(srcDb, srcDir, zip, T4));
  const [dstDb, dstDir] = [openMem(), mkImgDir()];
  const { imageFilename: keptImg } = okVal(
    await I.saveImageBytes(dstDir, PNG, 'png', 1700000001000),
  );
  await seedDaily(dstDb, 7, '铁茶壶', 'iron kettle', keptImg);
  okVal(await S.setSettings(dstDb, { theme: 'dark' }));
  return { zip, incomingImg, dstDb, dstDir, keptImg };
};
const seedV2Archive = (imgBytes: Buffer) => {
  const dir = mkDir();
  const [sqlitePath, configJsonPath] = [join(dir, 'wordie.sqlite'), join(dir, 'config.json')];
  fs.mkdirSync(join(dir, 'images'));
  fs.writeFileSync(join(dir, 'images', PRESENT_IMG), imgBytes);
  const db = new Database(sqlitePath);
  dbs.push(db);
  const sql = `INSERT INTO cards (id,type,front,back,imageUrl) VALUES (30,'Daily Words','打开开关','put on / turn on','${MISSING_IMG}'),(31,'Daily Words','木质书架','oak bookcase','${PRESENT_IMG}');`;
  db.exec(`${V2_DDL}\n${sql}`);
  db.close();
  fs.writeFileSync(configJsonPath, JSON.stringify({ theme: 'light' }));
  return { sqlitePath, configJsonPath };
};

describe('D1: atomic replaceLocalImages and importBackup rollback', () => {
  it('rolls back importBackup and restores keptImg when an img_* subdir blocks cleanup', async () => {
    const { zip, incomingImg, dstDb, dstDir, keptImg } = await setupBackupCase();
    mkBlocker(dstDir, BLOCKER_IMG, 'blocker.txt');
    expect(errCode(await B.importBackup(dstDb, dstDir, zip))).toBe('FS_ARCHIVE_ERROR');
    expect(okVal(await C.listCards(dstDb)).map((c) => c.id)).toStrictEqual([7]);
    expect(okVal(await S.getAllSettings(dstDb))).toStrictEqual({ theme: 'dark' });
    const want = { filename: keptImg, bytes: PNG, sha256: I.sha256Hex(PNG) };
    expect(okVal(await I.readLocalImage(dstDir, keptImg))).toStrictEqual(want);
    expect([fs.existsSync(join(dstDir, incomingImg)), tempSiblings(dstDir)]).toStrictEqual([
      false,
      [],
    ]);
  });

  it('rolls back importBackup and restores keptImg when a non-empty subdir collides with incomingImg', async () => {
    const { zip, incomingImg, dstDb, dstDir, keptImg } = await setupBackupCase();
    mkBlocker(dstDir, incomingImg, 'lock.txt');
    expect(errCode(await B.importBackup(dstDb, dstDir, zip))).toBe('FS_ARCHIVE_ERROR');
    expect(okVal(await C.listCards(dstDb)).map((c) => c.id)).toStrictEqual([7]);
    const want = { filename: keptImg, bytes: PNG, sha256: I.sha256Hex(PNG) };
    expect(okVal(await I.readLocalImage(dstDir, keptImg))).toStrictEqual(want);
    expect(tempSiblings(dstDir)).toStrictEqual([]);
  });

  it('replaceLocalImages preserves non-img_* files on success and restores keptImg on failure', async () => {
    const dir = mkImgDir();
    okVal(await I.saveImageBytes(dir, PNG, 'png', 1700000001000));
    fs.writeFileSync(join(dir, 'readme.txt'), 'keep-note');
    expect(await I.replaceLocalImages(dir, [{ filename: NEW_IMG, bytes: PNG_ALT }])).toStrictEqual(
      ok(undefined),
    );
    expect(fs.readdirSync(dir).sort()).toStrictEqual([NEW_IMG, 'readme.txt'].sort());
    expect(fs.readFileSync(join(dir, 'readme.txt'), 'utf8')).toBe('keep-note');
    expect([okVal(await I.readLocalImage(dir, NEW_IMG)).bytes, tempSiblings(dir)]).toStrictEqual([
      PNG_ALT,
      [],
    ]);
    mkBlocker(dir, BLOCKER_IMG, 'blocker.txt');
    const fail = await I.replaceLocalImages(dir, [{ filename: OTHER_IMG, bytes: PNG }]);
    expect(errCode(fail)).toBe('FS_ARCHIVE_ERROR');
    expect(okVal(await I.readLocalImage(dir, NEW_IMG)).bytes).toStrictEqual(PNG_ALT);
    expect(fs.readFileSync(join(dir, 'readme.txt'), 'utf8')).toBe('keep-note');
    expect([fs.existsSync(join(dir, OTHER_IMG)), tempSiblings(dir)]).toStrictEqual([false, []]);
  });
});

describe('N1a: importV2Archive copies verified v2 images into optional imagesDir', () => {
  it('copies valid v2 images into imagesDir so exportBackup succeeds', async () => {
    const [db, imagesDir, outDir] = [openMem(), join(mkDir(), 'images'), mkDir()];
    const { sqlitePath, configJsonPath } = seedV2Archive(PNG);
    const opts: V2Opts = { sqlitePath, configJsonPath, imagesDir, embedBatch: okEmbed };
    const report = okVal(await M.importV2Archive(db, opts));
    expect([report.importedCardCount, report.clearedImageRefs]).toStrictEqual([2, [30]]);
    const want = { filename: PRESENT_IMG, bytes: PNG, sha256: I.sha256Hex(PNG) };
    expect(okVal(await I.readLocalImage(imagesDir, PRESENT_IMG))).toStrictEqual(want);
    const zip = join(outDir, 'v3.wordie-backup.zip');
    expect(okVal(await B.exportBackup(db, imagesDir, zip, T4))).toStrictEqual({
      archivePath: zip,
      cardCount: 2,
      imageCount: 1,
    });
  });

  it('clears corrupt or unsupported v2 image magic bytes without aborting library migration', async () => {
    const [db, imagesDir] = [openMem(), join(mkDir(), 'images')];
    const { sqlitePath, configJsonPath } = seedV2Archive(Buffer.from('not-a-real-png'));
    const opts: V2Opts = { sqlitePath, configJsonPath, imagesDir, embedBatch: okEmbed };
    const report = okVal(await M.importV2Archive(db, opts));
    expect([report.importedCardCount, report.clearedImageRefs]).toStrictEqual([2, [30, 31]]);
    expect([
      okVal(await C.listCards(db)).map((c) => c.id),
      fs.existsSync(join(imagesDir, PRESENT_IMG)),
    ]).toStrictEqual([[30, 31], false]);
  });

  it('rolls back DB and leaves imagesDir clean on embedder failure', async () => {
    const [db, imagesDir] = [openMem(), join(mkDir(), 'images')];
    const { sqlitePath, configJsonPath } = seedV2Archive(PNG);
    const eObj = { code: 'EMBEDDER_ERROR' as const, modelId: 'm1', cause: 'oom', message: 'fail' };
    const embedBatch: M.EmbedBatchFn = () => Promise.resolve(err(eObj));
    const opts: V2Opts = { sqlitePath, configJsonPath, imagesDir, embedBatch };
    expect(errCode(await M.importV2Archive(db, opts))).toBe('EMBEDDER_ERROR');
    expect([
      okVal(await C.listCards(db)),
      fs.existsSync(join(imagesDir, PRESENT_IMG)),
    ]).toStrictEqual([[], false]);
  });
});

describe('N1b: importV2Archive empty-library guard', () => {
  it('rejects non-empty target DB without calling embedBatch or mutating DB or imagesDir', async () => {
    const [db, imagesDir] = [openMem(), mkImgDir()];
    const { imageFilename: keptImg } = okVal(
      await I.saveImageBytes(imagesDir, PNG, 'png', 1700000001000),
    );
    await seedDaily(db, 9999, '青瓷杯', 'celadon cup', keptImg);
    okVal(await S.setSettings(db, { theme: 'dark' }));
    const { sqlitePath, configJsonPath } = seedV2Archive(PNG_ALT);
    let embedCalled = 0;
    const embedBatch: M.EmbedBatchFn = (texts) => ((embedCalled += 1), okEmbed(texts));
    const opts: V2Opts = { sqlitePath, configJsonPath, imagesDir, embedBatch };
    expect(errCode(await M.importV2Archive(db, opts))).toBe('VALIDATION_ERROR');
    expect([embedCalled, okVal(await C.listCards(db)).map((c) => c.id)]).toStrictEqual([0, [9999]]);
    expect(okVal(await S.getAllSettings(db))).toStrictEqual({ theme: 'dark' });
    expect([
      fs.readdirSync(imagesDir),
      okVal(await I.readLocalImage(imagesDir, keptImg)).bytes,
    ]).toStrictEqual([[keptImg], PNG]);
  });
});
