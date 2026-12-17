import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createNewCardDefaults, validateCreateCardInput } from '../../src/domain/cards';
import { openDatabase, type DbHandle } from '../../src/main/boundary/db/connection';
import * as C from '../../src/main/boundary/db/repos/cards-repo';
import * as S from '../../src/main/boundary/db/repos/settings-repo';
import * as I from '../../src/main/boundary/fs-archive/images';
import * as B from '../../src/main/services/backup-service';
import { ok, type Result } from '../../src/shared/contracts/result';

const [T0, T4] = ['2026-11-20T08:00:00.000Z', '2026-11-24T08:00:00.000Z'];
const PNG = Buffer.from('89504e470d0a1a0a0000000d494844520708', 'hex');
const PNG_ALT = Buffer.from('89504e470d0a1a0a0000000d49484452090a', 'hex');
const BLOCKER_IMG = 'img_9999999999999_ffffffff.png';
const [NEW_IMG, OTHER_IMG] = ['img_1700000004000_abcd1234.png', 'img_1700000005000_beef5678.png'];
const D0 = createNewCardDefaults(T0);

const [handles, dirs]: [DbHandle[], string[]] = [[], []];

afterEach(async () => {
  for (const h of handles.splice(0)) if (h.sqlite.open) await h.close();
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
