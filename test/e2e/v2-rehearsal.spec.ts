import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { openDatabase, type DbHandle } from '../../src/main/boundary/db/connection';
import { readDataVersion } from '../../src/main/boundary/db/migrations';
import { listCardEmbeddings, listCards } from '../../src/main/boundary/db/repos/cards-repo';
import { listReviewLogs } from '../../src/main/boundary/db/repos/review-logs-repo';
import { getAllSettings } from '../../src/main/boundary/db/repos/settings-repo';
import { listTaxonomyCounts } from '../../src/main/boundary/db/repos/taxonomy-repo';
import {
  EMBEDDING_DIMS,
  embedBatch as realEmbedBatch,
  type EmbedderOptions,
} from '../../src/main/boundary/embedder';
import {
  CURRENT_BACKUP_DATA_VERSION,
  readBackupArchive,
} from '../../src/main/boundary/fs-archive/backup-archive';
import { clearData, exportBackup, importBackup } from '../../src/main/services/backup-service';
import { createCard, uploadLocalImage } from '../../src/main/services/card-service';
import type { EmbedBatchFn } from '../../src/main/services/migration-service';
import { findSimilarCards, searchCards } from '../../src/main/services/search-service';
import { upgradeV2UserDataDir } from '../../src/main/startup-upgrade';
import type { CardEntity, CardKind } from '../../src/shared/contracts/cards';
import { ok, type Result } from '../../src/shared/contracts/result';
import type { V2ImportReport } from '../../src/shared/contracts/settings';
import * as Seed from './helpers/v2-seed';

const CARD_KINDS: readonly CardKind[] = [
  'useful_expression',
  'daily_word',
  'glossary',
  'ready_version',
];
const REAL_M1_OPTS: EmbedderOptions = { cacheDir: Seed.LOCAL_HF_CACHE, localFilesOnly: true };

type RehearsalSnapshot = Readonly<{
  cards: readonly CardEntity[];
  embeddingHashes: ReadonlyArray<readonly [number, string]>;
  taxonomy: readonly { domain: string; field: string; sortOrder: number; cardCount: number }[];
  reviewLogs: readonly unknown[];
  settings: Readonly<Record<string, unknown>>;
  imageHashes: Readonly<Record<string, string>>;
}>;

function unwrap<T>(res: Result<T>): T {
  expect(res.ok).toBe(true);
  if (!res.ok) throw new Error(`${res.error.code}: ${res.error.message}`);
  return res.value;
}

function isValidUnitVector(vec: Float32Array): boolean {
  if (vec.length !== EMBEDDING_DIMS) return false;
  let normSq = 0;
  for (const val of vec) {
    if (!Number.isFinite(val)) return false;
    normSq += val * val;
  }
  return Math.abs(Math.sqrt(normSq) - 1) < 1e-4;
}

function sha256Float32(vec: Float32Array): string {
  const view = Buffer.from(vec.buffer, vec.byteOffset, vec.byteLength);
  return createHash('sha256').update(view).digest('hex');
}

async function verifyAllEmbeddings(db: DbHandle, expectedCount: number): Promise<void> {
  const rows = unwrap(await listCardEmbeddings(db));
  expect(rows).toHaveLength(expectedCount);
  const invalidIds = rows.filter((row) => !isValidUnitVector(row.embedding)).map((row) => row.id);
  expect(invalidIds).toStrictEqual([]);
}

function readImageHashes(imagesDir: string): Readonly<Record<string, string>> {
  const files = fs
    .readdirSync(imagesDir)
    .filter((name) => name.startsWith('img_'))
    .sort();
  return Object.fromEntries(files.map((name) => [name, Seed.sha256File(join(imagesDir, name))]));
}

async function captureSnapshot(db: DbHandle, imagesDir: string): Promise<RehearsalSnapshot> {
  const [cards, embRows, taxonomy, reviewLogs, settings] = [
    unwrap(await listCards(db)),
    unwrap(await listCardEmbeddings(db)),
    unwrap(await listTaxonomyCounts(db)),
    unwrap(await listReviewLogs(db)),
    unwrap(await getAllSettings(db)),
  ];
  return {
    cards,
    embeddingHashes: embRows.map((row) => [row.id, sha256Float32(row.embedding)] as const),
    taxonomy,
    reviewLogs,
    settings,
    imageHashes: readImageHashes(imagesDir),
  };
}

function assertRealMigrationReport(report: V2ImportReport): void {
  const skippedCards = [
    { id: 11, reason: 'image_only_missing_asset' },
    { id: 725, reason: 'reversed_language_fields' },
  ];
  expect(report).toMatchObject({
    sourceCardCount: 1066,
    importedCardCount: 1064,
    skippedCards,
    normalizedNewlineCardIds: [413],
    untaggedGlossaryIds: [867],
    importedTagCount: 598,
    importedReviewLogCount: 2,
    skippedReviewLogIds: [3],
  });
  expect(report.clearedImageRefs).toHaveLength(187);
  expect(report.clearedImageRefs).toContain(11);
}

function assertSyntheticMigrationReport(report: V2ImportReport): void {
  const skippedCards = [
    { id: 11, reason: 'image_only_missing_asset' },
    { id: 32, reason: 'reversed_language_fields' },
  ];
  expect(report).toStrictEqual({
    sourceCardCount: 9,
    importedCardCount: 7,
    skippedCards,
    normalizedNewlineCardIds: [20],
    untaggedGlossaryIds: [41],
    clearedImageRefs: [11, 30],
    importedTagCount: 2,
    importedReviewLogCount: 2,
    skippedReviewLogIds: [3],
  });
}

async function verifySearchQueries(db: DbHandle, useRealModel: boolean): Promise<void> {
  const glossaryHits = unwrap(await searchCards(db, { query: 'type:glossary', limit: 10 }));
  expect(glossaryHits.length).toBeGreaterThan(0);
  expect(glossaryHits.every((card) => card.kind === 'glossary')).toBe(true);

  const opts = useRealModel
    ? { embedder: REAL_M1_OPTS }
    : { embedQuery: (t: string) => Promise.resolve(ok(Seed.makeSyntheticUnitVec(t))) };
  const semanticRes = await findSimilarCards(
    db,
    { text: 'soft warm amber lamp illumination', limit: 5 },
    opts,
  );
  expect(semanticRes.ok).toBe(true);
  if (!semanticRes.ok) return;
  expect(semanticRes.degraded).toBeUndefined();
  expect(semanticRes.value.length).toBeGreaterThan(0);
  expect(semanticRes.value[0]?.similarity ?? 0).toBeGreaterThan(0);
}

async function addDailyWordWithPng(
  db: DbHandle,
  workDir: string,
  imagesDir: string,
  useRealModel: boolean,
): Promise<Readonly<{ filename: string; sha256: string }>> {
  const sourcePath = join(workDir, 'rehearsal-pixel.png');
  fs.writeFileSync(sourcePath, Seed.createValidPngBuffer());
  const expectedSha = Seed.sha256File(sourcePath);
  const uploaded = unwrap(await uploadLocalImage(imagesDir, { sourcePath }));
  const input = {
    kind: 'daily_word' as const,
    promptZh: '琥珀色玻璃灯罩',
    candidates: ['amber glass lampshade'] as [string],
    imageFilename: uploaded.imageFilename,
  };
  const opts = useRealModel
    ? { embedder: REAL_M1_OPTS }
    : { embedText: (t: string) => Promise.resolve(ok(Seed.makeSyntheticUnitVec(t))) };
  expect(unwrap(await createCard(db, input, opts)).kind).toBe('daily_word');
  return { filename: uploaded.imageFilename, sha256: expectedSha };
}

async function runBackupClearRestore(
  db: DbHandle,
  workDir: string,
  imagesDir: string,
  want: Readonly<{ cardCount: number; tagCount: number; reviewLogCount: number; imgs: number }>,
): Promise<void> {
  const before = await captureSnapshot(db, imagesDir);
  const archivePath = join(workDir, 'roundtrip.wordie-backup.zip');
  const exp = unwrap(await exportBackup(db, imagesDir, archivePath));
  expect(exp).toStrictEqual({ archivePath, cardCount: want.cardCount, imageCount: want.imgs });
  const arc = unwrap(await readBackupArchive(archivePath));
  expect([
    arc.manifest.dataVersion,
    'aiKey' in arc.data.settings,
    'sketchEngineKey' in arc.data.settings,
  ]).toStrictEqual([CURRENT_BACKUP_DATA_VERSION, false, false]);
  expect(unwrap(await clearData(db, imagesDir, { confirm: true }))).toStrictEqual({
    cleared: true,
  });
  expect(unwrap(readDataVersion(db.sqlite))).toBe(3);
  expect([
    unwrap(await listCards(db)),
    unwrap(await listReviewLogs(db)),
    readImageHashes(imagesDir),
  ]).toStrictEqual([[], [], {}]);
  expect(unwrap(await listTaxonomyCounts(db)).every((t) => t.cardCount === 0)).toBe(true);
  const imp = unwrap(await importBackup(db, imagesDir, archivePath));
  expect(imp).toStrictEqual({
    cardCount: want.cardCount,
    tagCount: want.tagCount,
    reviewLogCount: want.reviewLogCount,
    imageCount: want.imgs,
  });
  expect(unwrap(readDataVersion(db.sqlite))).toBe(3);
  expect(await captureSnapshot(db, imagesDir)).toStrictEqual(before);
}

async function runRealArchiveRehearsal(workDir: string): Promise<DbHandle> {
  const beforeHashes = [
    Seed.sha256File(Seed.LOCAL_ARCHIVE_SQLITE),
    Seed.sha256File(Seed.LOCAL_ARCHIVE_CONFIG),
  ];
  const userDir = join(workDir, 'v2-real-userdata');
  fs.mkdirSync(userDir, { recursive: true });
  fs.copyFileSync(Seed.LOCAL_ARCHIVE_SQLITE, join(userDir, 'wordie.sqlite'));
  fs.copyFileSync(Seed.LOCAL_ARCHIVE_CONFIG, join(userDir, 'config.json'));
  const embedBatch: EmbedBatchFn = (texts) => realEmbedBatch(texts, REAL_M1_OPTS);
  const upgraded = unwrap(await upgradeV2UserDataDir(userDir, embedBatch));
  if (upgraded === null) throw new Error('Expected v2 upgrade');
  expect([
    Seed.sha256File(Seed.LOCAL_ARCHIVE_SQLITE),
    Seed.sha256File(Seed.LOCAL_ARCHIVE_CONFIG),
  ]).toEqual(beforeHashes);
  expect(fs.existsSync(join(upgraded.backupDir, 'wordie.sqlite'))).toBe(true);
  assertRealMigrationReport(upgraded.report);
  const db = unwrap(openDatabase(join(userDir, 'wordie.sqlite')));
  expect(unwrap(readDataVersion(db.sqlite))).toBe(3);
  const imagesDir = join(userDir, 'images');
  const cards = unwrap(await listCards(db));
  const byKind = CARD_KINDS.map((kind) => cards.filter((card) => card.kind === kind).length);
  expect([cards.length, byKind]).toStrictEqual([1064, [360, 246, 394, 64]]);
  expect(unwrap(await listTaxonomyCounts(db))).toHaveLength(112);
  await verifyAllEmbeddings(db, 1064);
  await verifySearchQueries(db, true);
  const png = await addDailyWordWithPng(db, workDir, imagesDir, true);
  expect(readImageHashes(imagesDir)[png.filename]).toBe(png.sha256);
  await runBackupClearRestore(db, workDir, imagesDir, {
    cardCount: 1065,
    tagCount: 598,
    reviewLogCount: 2,
    imgs: 1,
  });
  return db;
}

async function runSyntheticFallbackRehearsal(workDir: string): Promise<DbHandle> {
  const userDir = join(workDir, 'synthetic-v2');
  const seeded = Seed.seedSyntheticV2Archive(userDir);
  const seededImgHash = Seed.sha256File(seeded.imagePath);
  const upgraded = unwrap(await upgradeV2UserDataDir(userDir, Seed.syntheticEmbedBatch));
  if (upgraded === null) throw new Error('Expected synthetic v2 upgrade');
  assertSyntheticMigrationReport(upgraded.report);
  const db = unwrap(openDatabase(join(userDir, 'wordie.sqlite')));
  expect(unwrap(readDataVersion(db.sqlite))).toBe(3);
  const set = unwrap(await getAllSettings(db));
  expect(set).toMatchObject({ aiKey: 'sk-secret', sketchEngineKey: 'se-secret' });
  const imagesDir = join(userDir, 'images');
  await verifyAllEmbeddings(db, 7);
  await verifySearchQueries(db, false);
  const png = await addDailyWordWithPng(db, workDir, imagesDir, false);
  const hashes = readImageHashes(imagesDir);
  expect([hashes[Seed.SYNTHETIC_IMAGE_FILENAME], hashes[png.filename]]).toEqual([
    seededImgHash,
    png.sha256,
  ]);
  await runBackupClearRestore(db, workDir, imagesDir, {
    cardCount: 8,
    tagCount: 2,
    reviewLogCount: 2,
    imgs: 2,
  });
  return db;
}

test('full v2->v3 startup upgrade with M1 embeddings and self-contained backup round-trip', async () => {
  test.setTimeout(180_000);
  const workDir = fs.mkdtempSync(join(tmpdir(), 'wordie-rehearsal-'));
  let db: DbHandle | null = null;
  try {
    db = Seed.hasRealArchiveAndModel()
      ? await runRealArchiveRehearsal(workDir)
      : await runSyntheticFallbackRehearsal(workDir);
  } finally {
    if (db !== null && db.sqlite.open) await db.close();
    fs.rmSync(workDir, { recursive: true, force: true });
  }
});
