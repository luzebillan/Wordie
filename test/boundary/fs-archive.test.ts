import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import * as DC from '../../src/domain/cards';
import type { ReviewLogRecord } from '../../src/main/boundary/db/mappers';
import * as A from '../../src/main/boundary/fs-archive/backup-archive';
import * as I from '../../src/main/boundary/fs-archive/images';
import type { CardEntity } from '../../src/shared/contracts/cards';
import { ok, type Result } from '../../src/shared/contracts/result';

const TS = 1700000001234;
const [T0, T1] = ['2026-11-20T08:00:00.000Z', '2026-11-21T08:00:00.000Z'];
const [T2, T3] = ['2026-11-22T08:00:00.000Z', '2026-11-23T08:00:00.000Z'];
const [T4, IMG_A] = ['2026-11-24T08:00:00.000Z', 'img_1700000001234_0123abcd.png'];
const IMG_ABSENT = 'img_1700000009999_deadbeef.png';
const PNG = Buffer.from('89504e470d0a1a0a0000000d494844520102', 'hex');
const PNG_ALT = Buffer.from('89504e470d0a1a0a0000000d49484452090a', 'hex');
const JPG = Buffer.from('ffd8ffe000104a4649460001ffd9', 'hex');
const WEBP = Buffer.from('524946461000000057454250565038200304', 'hex');
const D0 = DC.createNewCardDefaults(T0);
const V_ERR = { code: 'VALIDATION_ERROR' };
const dirs: string[] = [];

afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const mkDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'wordie-fs-archive-'));
  return (dirs.push(dir), dir);
};
const okVal = <T>(res: Result<T>): T => {
  expect(res.ok).toBe(true);
  if (!res.ok) throw new Error(`${res.error.code}: ${res.error.message}`);
  return res.value;
};
const errIs = (res: Result<unknown>, match: Readonly<Record<string, unknown>>): void => {
  expect(res.ok).toBe(false);
  if (!res.ok) expect(res.error).toMatchObject(match);
};
const errIn = (res: Result<unknown>, codes: readonly string[]): void => {
  expect(res.ok).toBe(false);
  if (!res.ok) expect(codes).toContain(res.error.code);
};
const embB64 = (v: number): string => {
  const a = new Float32Array(384);
  [a[0], a[1], a[383]] = [v, -v / 2, v + 0.25];
  return Buffer.from(a.buffer, a.byteOffset, a.byteLength).toString('base64');
};
const jBuf = (o: unknown): Buffer => Buffer.from(JSON.stringify(o), 'utf8');
const mkCard = (id: number, raw: unknown, m: Partial<typeof D0>): CardEntity => {
  return { ...D0, ...m, ...okVal(DC.validateCreateCardInput(raw)), id };
};

const buildSample = () => {
  const s1 = { encounterCount: 4, useCount: 2, manualReviewCount: 1, state: 2 as const };
  const s1b = { repetitions: 5, intervalDays: 14, easeFactor: 2.15, lapses: 3, updatedAt: T1 };
  const dA = { kind: 'daily_word', promptZh: '咖啡杯', candidates: ['coffee mug'] };
  const gA = { kind: 'glossary', termCn: '光子', termEn: 'photon', defCn: '光量子' };
  const tag = { domain: 'Physics', field: 'Optics' };
  const c1 = mkCard(1, { ...dA, imageFilename: IMG_A }, { ...s1, ...s1b, nextReviewDate: T2 });
  const gIn = { ...gA, defEn: 'light quantum', tags: [tag] };
  const c2 = mkCard(2, gIn, { nextReviewDate: T3, updatedAt: T2 });
  const r1: A.BackupCardRow = { card: c1, embeddingBase64: embB64(0.5) };
  const r2: A.BackupCardRow = { card: c2, embeddingBase64: embB64(0.75) };
  const taxonomyFields: readonly A.BackupTaxonomyRow[] = [{ ...tag, sortOrder: 4 }];
  const cardTags: readonly A.BackupCardTagRow[] = [{ cardId: 2, ...tag }];
  const prev = { state: 1 as const, repetitions: 4, intervalDays: 6, easeFactor: 2.15, lapses: 3 };
  const logA = { id: 10, cardId: 1, rating: 'good' as const, isCorrect: true, isFirstTry: true };
  const reviewLogs: readonly ReviewLogRecord[] = [
    { ...logA, reviewedAt: T1, previousState: { ...prev, nextReviewDate: T0 } },
  ];
  const settings = { theme: 'dark', rewriteDivider: 16 };
  const data: A.BackupData = { cards: [r1, r2], taxonomyFields, cardTags, reviewLogs, settings };
  const imgA: I.ImageAsset = { filename: IMG_A, bytes: PNG, sha256: I.sha256Hex(PNG) };
  return { data, images: [imgA] as readonly I.ImageAsset[], r1, r2 };
};

describe('local image detection and file import (DW-2)', () => {
  it('detects PNG/JPEG/WebP headers, rejects bad bytes, and computes SHA-256', () => {
    expect([PNG, JPG, WEBP].map(I.detectImageExtension)).toEqual(['png', 'jpg', 'webp']);
    const b = (s: string) => Buffer.from(s);
    const bads = [b('text'), PNG.subarray(0, 4), b('RIFF0000AVI '), Buffer.alloc(0)];
    expect(bads.map(I.detectImageExtension)).toEqual([null, null, null, null]);
    expect(I.sha256Hex(PNG)).toBe(createHash('sha256').update(PNG).digest('hex'));
  });

  it('copies valid images with canonical names and rejects spoofed/disallowed/missing paths', async () => {
    const [src, dst] = [mkDir(), join(mkDir(), 'images')];
    const okF = [
      ['a.png', PNG],
      ['b.jpg', JPG],
      ['c.jpeg', JPG],
      ['d.webp', WEBP],
    ] as const;
    for (const [name, buf] of okF) {
      const p = join(src, name);
      writeFileSync(p, buf);
      const { imageFilename: fn } = okVal(await I.saveLocalImageFromPath(dst, p, TS));
      const exts = name.endsWith('.jpeg') ? ['.jpg', '.jpeg'] : [name.slice(name.lastIndexOf('.'))];
      const extOk = exts.some((e) => fn.endsWith(e));
      const okFn = [DC.isValidImageFilename(fn), fn.startsWith(`img_${String(TS)}_`), extOk];
      expect(okFn).toEqual([true, true, true]);
      expect(readFileSync(join(dst, fn))).toStrictEqual(buf);
    }
    const badF = [
      ['spoof.jpg', PNG],
      ['text.png', 'no'],
      ['anim.gif', PNG],
    ] as const;
    for (const [name, body] of badF) {
      writeFileSync(join(src, name), body);
      errIs(await I.saveLocalImageFromPath(dst, join(src, name)), V_ERR);
    }
    const rErr = { code: 'FS_ARCHIVE_ERROR', action: 'read' };
    errIs(await I.saveLocalImageFromPath(dst, join(src, 'none.png')), rErr);
  });
});

describe('local image byte write, read, replace, and clear (DW-2)', () => {
  it('saves bytes, reads verified assets, rejects traversal, and replaces/clears images', async () => {
    const [dir, absent] = [join(mkDir(), 'images'), join(mkDir(), 'absent')];
    const p1 = okVal(await I.saveImageBytes(dir, PNG, undefined, TS));
    const p2 = okVal(await I.saveImageBytes(dir, WEBP, 'webp', TS));
    const ok1 = [DC.isValidImageFilename(p1.imageFilename), p1.imageFilename.endsWith('.png')];
    const ok2 = [DC.isValidImageFilename(p2.imageFilename), p2.imageFilename.endsWith('.webp')];
    expect([...ok1, ...ok2]).toEqual([true, true, true, true]);
    errIs(await I.saveImageBytes(dir, Buffer.from('corrupt')), V_ERR);
    errIs(await I.saveImageBytes(dir, PNG, 'webp'), V_ERR);
    const asset: I.ImageAsset = okVal(await I.readLocalImage(dir, p1.imageFilename));
    const want = { filename: p1.imageFilename, bytes: PNG, sha256: I.sha256Hex(PNG) };
    expect(asset).toStrictEqual(want);
    errIs(await I.readLocalImage(dir, '../secret.png'), V_ERR);
    errIs(await I.readLocalImage(dir, 'bad.png'), V_ERR);
    errIs(await I.readLocalImage(dir, IMG_ABSENT), { code: 'NOT_FOUND', entity: 'image' });
    const rep = await I.replaceLocalImages(dir, [{ filename: IMG_A, bytes: PNG_ALT }]);
    expect([rep, readdirSync(dir)]).toStrictEqual([ok(undefined), [IMG_A]]);
    expect(okVal(await I.readLocalImage(dir, IMG_A)).bytes).toStrictEqual(PNG_ALT);
    expect([await I.clearLocalImages(dir), readdirSync(dir)]).toStrictEqual([ok(undefined), []]);
    expect(await I.clearLocalImages(absent)).toStrictEqual(ok(undefined));
  });
});

describe('PKZIP pack and unpack (DATA-1)', () => {
  it('packs deterministically, round-trips entries, and rejects corrupt/tampered/zip-slip zips', () => {
    const a = { name: 'a.txt', data: Buffer.from('café 量子 payload 12345', 'utf8') };
    const b = { name: 'images/b.png', data: PNG };
    const [z1, z2] = [A.packZip([b, a]), A.packZip([a, b])];
    expect([z1.subarray(0, 4), z1]).toStrictEqual([Buffer.from('504b0304', 'hex'), z2]);
    const map = okVal(A.unpackZip(z1));
    expect([map.get('a.txt'), map.get('images/b.png')]).toStrictEqual([a.data, PNG]);
    const bad = Buffer.from(z1);
    const pos = 30 + bad.readUInt16LE(26) + bad.readUInt16LE(28);
    bad[pos] = (bad[pos] ?? 0) ^ 0xff;
    const impErr = { code: 'FS_ARCHIVE_ERROR', action: 'backup_import' };
    errIs(A.unpackZip(Buffer.from('not-a-zip')), impErr);
    errIs(A.unpackZip(z1.subarray(0, z1.length - 10)), impErr);
    errIs(A.unpackZip(bad), impErr);
    errIs(A.unpackZip(A.packZip([{ name: '../evil.txt', data: Buffer.from('x') }])), impErr);
    errIs(A.unpackZip(A.packZip([{ name: '/abs.txt', data: Buffer.from('x') }])), impErr);
  });
});

describe('verified backup archive write and read (DATA-1)', () => {
  it('round-trips a full backup archive with dataVersion=3 and rejects non-zip, version mismatch, or tampered payloads', async () => {
    const dir = mkDir();
    const { data, images, r1, r2 } = buildSample();
    const okPath = join(dir, 'ok.wordie-backup.zip');
    const arg = { exportedAt: T4, appVersion: '3.0.1', data, images };
    const man: A.BackupManifest = okVal(await A.writeBackupArchive(okPath, arg));
    const mA = { dataVersion: A.CURRENT_BACKUP_DATA_VERSION, appVersion: '3.0.1', exportedAt: T4 };
    const mB = { cardCount: 2, tagCount: 1, reviewLogCount: 1 };
    const imgRef = { filename: IMG_A, sha256: I.sha256Hex(PNG) };
    expect(man).toStrictEqual({ ...mA, ...mB, imageFiles: [imgRef] });
    const loaded: A.BackupArchivePayload = okVal(await A.readBackupArchive(okPath));
    expect(loaded).toStrictEqual({ manifest: man, data, images });
    const legacyJson = join(dir, 'cards_backup.json');
    writeFileSync(legacyJson, JSON.stringify([{ front: 'hello', back: 'world' }]));
    const legRes = await A.readBackupArchive(legacyJson);
    errIs(legRes, { code: 'FS_ARCHIVE_ERROR', action: 'backup_import' });
    if (!legRes.ok) expect(legRes.error.message).toContain('.wordie-backup.zip');
    const badRow = { card: r1.card, embeddingBase64: Buffer.alloc(16).toString('base64') };
    const badEmb: A.BackupData = { ...data, cards: [badRow, r2] };
    const mk = (m: unknown, d: unknown, img?: Buffer) => [
      { name: 'manifest.json', data: jBuf(m) },
      { name: 'data.json', data: jBuf(d) },
      ...(img === undefined ? [] : [{ name: `images/${IMG_A}`, data: img }]),
    ];
    const futurePath = join(dir, 'future.wordie-backup.zip');
    writeFileSync(futurePath, A.packZip(mk({ ...man, dataVersion: 4 }, data, PNG)));
    const futRes = await A.readBackupArchive(futurePath);
    errIs(futRes, { code: 'FS_ARCHIVE_ERROR', action: 'backup_import' });
    if (!futRes.ok) {
      expect(futRes.error.message).toContain('dataVersion 4');
      expect(futRes.error.message).toContain('Please update Wordie');
    }
    const oldPath = join(dir, 'old.wordie-backup.zip');
    writeFileSync(oldPath, A.packZip(mk({ ...man, dataVersion: 2 }, data, PNG)));
    const oldRes = await A.readBackupArchive(oldPath);
    errIs(oldRes, { code: 'FS_ARCHIVE_ERROR', action: 'backup_import' });
    if (!oldRes.ok) expect(oldRes.error.message).toContain('dataVersion 2');
    const bads = [
      mk(man, data, PNG_ALT),
      mk(man, data),
      mk({ ...man, imageFiles: [] }, data),
      mk({ ...man, cardCount: 99 }, data, PNG),
      mk({ formatVersion: 1, exportedAt: T4 }, data, PNG),
      mk(man, badEmb, PNG),
    ];
    for (const [i, entries] of bads.entries()) {
      const p = join(dir, `bad_${String(i)}.wordie-backup.zip`);
      writeFileSync(p, A.packZip(entries));
      errIn(await A.readBackupArchive(p), ['FS_ARCHIVE_ERROR', 'VALIDATION_ERROR']);
    }
  });
});
