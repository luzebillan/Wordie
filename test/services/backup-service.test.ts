import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createNewCardDefaults, validateCreateCardInput } from '../../src/domain/cards';
import type { NewCardDefaults } from '../../src/domain/cards';
import { openDatabase, type DbHandle } from '../../src/main/boundary/db/connection';
import * as C from '../../src/main/boundary/db/repos/cards-repo';
import * as R from '../../src/main/boundary/db/repos/review-logs-repo';
import * as S from '../../src/main/boundary/db/repos/settings-repo';
import * as T from '../../src/main/boundary/db/repos/taxonomy-repo';
import { runMigrations } from '../../src/main/boundary/db/migrations';
import { packZip, readBackupArchive } from '../../src/main/boundary/fs-archive/backup-archive';
import * as I from '../../src/main/boundary/fs-archive/images';
import * as B from '../../src/main/services/backup-service';
import type { CardEntity } from '../../src/shared/contracts/cards';
import { ok, type Result } from '../../src/shared/contracts/result';

const [T0, T1] = ['2026-11-20T08:00:00.000Z', '2026-11-21T08:00:00.000Z'];
const [T2, T3] = ['2026-11-22T08:00:00.000Z', '2026-11-23T08:00:00.000Z'];
const T4 = '2026-11-24T08:00:00.000Z';
const PNG = Buffer.from('89504e470d0a1a0a0000000d494844520708', 'hex');
const WEBP = Buffer.from('52494646100000005745425056503820090a', 'hex');
const D0 = createNewCardDefaults(T0);
const U_A = { kind: 'useful_expression', expression: 'café racer', definition: 'vintage bike' };
const U_IN = {
  ...U_A,
  nuance: 'retro note',
  style: 'Informal',
};
const G_A = { kind: 'glossary', termCn: '量子干涉', termEn: 'quantum interference' };
const G_B = { defCn: '波函数叠加', defEn: 'wave superposition' };
const G_IN = { ...G_A, ...G_B, tags: [{ domain: 'Optics', field: 'Lasers' }] };
const R_A = { kind: 'ready_version', sourceZh: '清晨散步', translationsEn: ['morning stroll'] };
const R_IN = { ...R_A, syntacticCategory: 'Noun Phrase' };
const OLD_A = { kind: 'ready_version', sourceZh: '旧句', translationsEn: ['old line'] };
const OLD_IN = { ...OLD_A, syntacticCategory: 'Sentence' };
const PUB_SET = { theme: 'dark', rewriteDivider: 18 };
const SRC_SET = {
  ...PUB_SET,
  sketchCheckedAt: '2026-12-01T00:00:00.000Z',
  aiKey: 'sk-secret',
  sketchEngineKey: 'se-secret',
};
const DST_SET = { theme: 'light', aiKey: 'local-key', sketchEngineKey: 'local-se' };
const handles: DbHandle[] = [];
const dirs: string[] = [];

afterEach(async () => {
  for (const h of handles.splice(0)) if (h.sqlite.open) await h.close();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const okVal = <TVal>(res: Result<TVal>): TVal => {
  expect(res.ok).toBe(true);
  if (!res.ok) throw new Error(`${res.error.code}: ${res.error.message}`);
  return res.value;
};
const openMem = (): DbHandle => {
  const h = okVal(openDatabase(':memory:'));
  return (handles.push(h), h);
};
const mkDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'wordie-backup-svc-'));
  return (dirs.push(dir), dir);
};
const embBlob = (v: number): Buffer => {
  const a = new Float32Array(384);
  [a[0], a[1], a[383]] = [v, -v / 2, v + 0.5];
  return Buffer.from(a.buffer, a.byteOffset, a.byteLength);
};
const seedCard = async (
  db: DbHandle,
  input: unknown,
  v: number,
  initial: NewCardDefaults,
  id?: number,
): Promise<CardEntity> => {
  const draft = okVal(validateCreateCardInput(input));
  const base = { draft, embeddingBlob: embBlob(v), nowIso: T0, initial };
  return okVal(await C.insertCard(db, id === undefined ? base : { ...base, id }));
};

const seedRichSource = async (db: DbHandle, imgDir: string) => {
  const { imageFilename } = okVal(await I.saveImageBytes(imgDir, PNG, 'png', 1700000001000));
  okVal(await T.upsertTaxonomyField(db, { domain: 'Optics', field: 'Lasers', sortOrder: 7 }));
  okVal(await T.upsertTaxonomyField(db, { domain: 'Acoustics', field: 'Sonar', sortOrder: 3 }));
  const cnt = { encounterCount: 6, useCount: 4, manualReviewCount: 2, lapses: 3 };
  const srs1 = { state: 1 as const, repetitions: 4, intervalDays: 6, easeFactor: 2.15 };
  const pre: NewCardDefaults = { ...D0, ...cnt, ...srs1, nextReviewDate: T2, updatedAt: T1 };
  const uCard = await seedCard(db, U_IN, 0.25, pre, 10);
  const dA = { kind: 'daily_word', promptZh: '咖啡杯', candidates: ['coffee mug', 'tumbler'] };
  const dSrs = { encounterCount: 3, state: 2 as const, repetitions: 2, intervalDays: 8 };
  await seedCard(db, { ...dA, imageFilename }, 0.5, { ...D0, ...dSrs, easeFactor: 2.3 }, 20);
  const gInit = { ...D0, useCount: 5, nextReviewDate: T2, updatedAt: T1 };
  const gCard = await seedCard(db, G_IN, 0.75, gInit, 30);
  const rInit = { ...D0, manualReviewCount: 3, nextReviewDate: T3, updatedAt: T2 };
  await seedCard(db, R_IN, 1.0, rInit, 40);
  const srs2 = { state: 2 as const, repetitions: 5, intervalDays: 14, easeFactor: 2.15, lapses: 3 };
  const rev = { cardId: uCard.id, rating: 'good' as const, reviewedAt: T3 };
  okVal(await R.recordReview(db, { ...rev, nextSrs: { ...srs2, nextReviewDate: T4 } }));
  okVal(await S.setSettings(db, SRC_SET));
  return { imageFilename, uCard, gCard };
};

describe('backup-service exportBackup and importBackup round-trip', () => {
  it('exports without secrets and restores cards, SRS, embeddings, FTS5, tags, logs, and images', async () => {
    const [srcDb, dstDb] = [openMem(), openMem()];
    const [srcDir, dstDir, outDir] = [mkDir(), mkDir(), mkDir()];
    const { imageFilename, uCard, gCard } = await seedRichSource(srcDb, srcDir);
    const zip = join(outDir, 'full.wordie-backup.zip');
    const exp: B.ExportBackupResult = okVal(await B.exportBackup(srcDb, srcDir, zip, T4));
    expect(exp).toStrictEqual({ archivePath: zip, cardCount: 4, imageCount: 1 });
    const unpacked = okVal(await readBackupArchive(zip));
    expect(unpacked.data.settings).toStrictEqual(PUB_SET);
    expect([
      'aiKey' in unpacked.data.settings,
      'sketchEngineKey' in unpacked.data.settings,
    ]).toEqual([false, false]);
    await seedCard(dstDb, OLD_IN, 0.1, D0);
    okVal(await I.saveImageBytes(dstDir, WEBP, 'webp', 1700000009000));
    okVal(await S.setSettings(dstDb, DST_SET));
    const imp: B.ImportBackupResult = okVal(await B.importBackup(dstDb, dstDir, zip));
    expect(imp).toStrictEqual({ cardCount: 4, tagCount: 1, reviewLogCount: 1, imageCount: 1 });
    const [srcCards, dstCards] = [okVal(await C.listCards(srcDb)), okVal(await C.listCards(dstDb))];
    expect(dstCards).toStrictEqual(srcCards);
    const srs = { id: uCard.id, state: 2, lapses: 3, repetitions: 5, intervalDays: 14 };
    expect(dstCards[0]).toMatchObject({ ...srs, easeFactor: 2.15 });
    const [eDst, eSrc] = [
      okVal(await C.listCardEmbeddings(dstDb)),
      okVal(await C.listCardEmbeddings(srcDb)),
    ];
    expect(eDst).toStrictEqual(eSrc);
    const q = async (query: string) =>
      okVal(await C.searchCardsFts(dstDb, { query })).map((c) => c.id);
    expect([await q('cafe'), await q('量子')]).toEqual([[uCard.id], [gCard.id]]);
    expect(okVal(await T.listTaxonomyCounts(dstDb))).toStrictEqual(
      okVal(await T.listTaxonomyCounts(srcDb)),
    );
    expect(okVal(await R.listReviewLogs(dstDb))).toStrictEqual(
      okVal(await R.listReviewLogs(srcDb)),
    );
    expect(readdirSync(dstDir)).toStrictEqual([imageFilename]);
    const wantImg = { filename: imageFilename, bytes: PNG, sha256: I.sha256Hex(PNG) };
    expect(okVal(await I.readLocalImage(dstDir, imageFilename))).toStrictEqual(wantImg);
    expect(okVal(await S.getAllSettings(dstDb))).toStrictEqual({ ...DST_SET, ...PUB_SET });
  });
});

describe('backup-service failure safety', () => {
  it('fails export on missing image and leaves target DB, settings, and images untouched on corrupt import', async () => {
    const [srcDb, dstDb] = [openMem(), openMem()];
    const [srcDir, dstDir, outDir] = [mkDir(), mkDir(), mkDir()];
    const missA = { kind: 'daily_word', promptZh: '缺图', candidates: ['missing pic'] };
    await seedCard(srcDb, { ...missA, imageFilename: 'img_1700000001000_abcdef12.png' }, 0.25, D0);
    const expRes = await B.exportBackup(srcDb, srcDir, join(outDir, 'fail.wordie-backup.zip'), T4);
    expect(expRes.ok).toBe(false);
    if (!expRes.ok) expect(['NOT_FOUND', 'FS_ARCHIVE_ERROR']).toContain(expRes.error.code);
    const kept = await seedCard(dstDb, OLD_IN, 0.3, D0);
    const { imageFilename: keptImg } = okVal(
      await I.saveImageBytes(dstDir, PNG, 'png', 1700000002000),
    );
    okVal(await S.setSettings(dstDb, { theme: 'light', aiKey: 'keep-me' }));
    const badPath = join(outDir, 'corrupt.wordie-backup.zip');
    writeFileSync(badPath, Buffer.from('corrupt-zip-data'));
    expect((await B.importBackup(dstDb, dstDir, badPath)).ok).toBe(false);
    const badMan = join(outDir, 'tampered.wordie-backup.zip');
    writeFileSync(badMan, packZip([{ name: 'manifest.json', data: Buffer.from('{}') }]));
    expect((await B.importBackup(dstDb, dstDir, badMan)).ok).toBe(false);
    expect(okVal(await C.listCards(dstDb))).toStrictEqual([kept]);
    expect(okVal(await S.getAllSettings(dstDb))).toStrictEqual({
      theme: 'light',
      aiKey: 'keep-me',
    });
    expect(readdirSync(dstDir)).toStrictEqual([keptImg]);
  });
});

describe('backup-service clearData', () => {
  it('rejects confirm: false and wipes cards, tags, logs, FTS5, and images while keeping settings', async () => {
    const [db, imgDir] = [openMem(), mkDir()];
    await seedRichSource(db, imgDir);
    const rej = await B.clearData(db, imgDir, { confirm: false });
    expect(rej.ok).toBe(false);
    if (!rej.ok) expect(rej.error.code).toBe('VALIDATION_ERROR');
    expect([okVal(await C.listCards(db)).length, readdirSync(imgDir).length]).toEqual([4, 1]);
    const cleared: B.ClearDataResult = okVal(await B.clearData(db, imgDir, { confirm: true }));
    expect(cleared).toStrictEqual({ cleared: true });
    expect(await B.clearData(db, imgDir, { confirm: true })).toStrictEqual(ok({ cleared: true }));
    expect(okVal(await C.listCards(db))).toEqual([]);
    expect(okVal(await C.searchCardsFts(db, { query: '量子' }))).toEqual([]);
    expect(okVal(await R.listReviewLogs(db))).toEqual([]);
    const tagRow = db.sqlite.prepare<[], { n: number }>('SELECT COUNT(*) n FROM card_tags').get();
    expect([tagRow?.n, readdirSync(imgDir)]).toStrictEqual([0, []]);
    expect(okVal(await S.getAllSettings(db))).toStrictEqual(SRC_SET);
  });
});

it('removes retired examples atomically and restores older backups without reindexing them', async () => {
  const db = openMem(),
    dir = mkDir(),
    file = join(dir, 'before.zip');
  const original = await seedCard(db, U_IN, 0.25, D0);
  const sql = db.sqlite;
  sql.exec(
    "DELETE FROM db_meta WHERE key='retired_useful_examples';UPDATE cards SET payload_json=json_set(payload_json,'$.examples',json_array('obsoleteword'));UPDATE cards_fts SET segmented_text='obsoleteword';",
  );
  const search = async (query: string) => okVal(await C.searchCardsFts(db, { query }));
  sql.exec(
    "CREATE TRIGGER fail_cleanup BEFORE UPDATE ON cards BEGIN SELECT RAISE(ABORT,'blocked'); END;",
  );
  expect(runMigrations(sql).ok).toBe(false);
  expect(
    sql.prepare("SELECT json_extract(payload_json,'$.examples[0]') AS word FROM cards").get(),
  ).toEqual({ word: 'obsoleteword' });
  sql.exec('DROP TRIGGER fail_cleanup');
  okVal(runMigrations(sql));
  okVal(runMigrations(sql));
  expect(await search('obsoleteword')).toEqual([]);
  expect(await search('retro')).toEqual([original]);
  okVal(await B.exportBackup(db, dir, file, T4));
  const { manifest, data } = okVal(await readBackupArchive(file));
  const cards = data.cards.map((row) => ({
    ...row,
    card: { ...row.card, examples: ['obsoleteword'] },
  }));
  writeFileSync(
    file,
    packZip([
      { name: 'manifest.json', data: Buffer.from(JSON.stringify(manifest)) },
      { name: 'data.json', data: Buffer.from(JSON.stringify({ ...data, cards })) },
    ]),
  );
  const dst = openMem();
  okVal(await B.importBackup(dst, mkDir(), file));
  expect(okVal(await C.listCards(dst))).toEqual([original]);
  expect(okVal(await C.listCardEmbeddings(dst))).toEqual(okVal(await C.listCardEmbeddings(db)));
  expect(okVal(await C.searchCardsFts(dst, { query: 'obsoleteword' }))).toEqual([]);
});
