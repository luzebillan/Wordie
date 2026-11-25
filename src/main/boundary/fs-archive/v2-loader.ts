import { copyFile, mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import Database from 'better-sqlite3';
import { z } from 'zod';
import { isValidImageFilename } from '../../../domain/cards';
import { err, ok, type Result } from '../../../shared/contracts/result';
import { createLogger } from '../../../shared/logger';
import type { PreviousSrsState } from '../db/mappers';
import { readLocalImage, type ImageAsset } from './images';

const log = createLogger('boundary/fs-archive/v2-loader');
const [ne, pos, nn] = [z.string().min(1), z.number().int().positive(), z.number().int().min(0)];
const srsState = z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]);
const sqlBool = z
  .union([z.boolean(), z.literal(0), z.literal(1)])
  .transform((v) => v === true || v === 1);

const v2CardSchema = z
  .object({
    id: pos,
    type: ne,
    front: ne,
    back: ne,
    style: z.string().nullable(),
    label: z.string().nullable(),
    imageUrl: z.string().nullable(),
    useCount: nn,
    encounterCount: nn,
    manualReviewCount: nn,
    repetitions: nn,
    interval: nn,
    easeFactor: z.number().finite().min(1.3),
    nextReviewDate: ne,
    createdAt: ne,
    updatedAt: ne,
    state: z.number().int().min(0).max(3),
    lapses: nn,
  })
  .strict();

const v2TagSchema = z.object({ cardId: pos, domain: ne, field: ne }).strict();
const v2SettingSchema = z.object({ key: ne, value: z.string() }).strict();
const configSchema = z.record(z.string(), z.unknown());
const rawLogSchema = z
  .object({
    id: pos,
    cardId: pos,
    isCorrect: sqlBool,
    rating: ne,
    isFirstTry: sqlBool,
    previousState: ne,
    reviewDate: ne,
  })
  .strict();
const v2PrevStateSchema = z.object({
  state: srsState,
  repetitions: nn,
  interval: nn.optional(),
  intervalDays: nn.optional(),
  easeFactor: z.number().finite().min(1.3),
  lapses: nn,
  nextReviewDate: ne,
});

export type V2CardRow = Readonly<z.infer<typeof v2CardSchema>>;
export type V2CardTagRow = Readonly<z.infer<typeof v2TagSchema>>;
export type V2ReviewLogRow = Readonly<
  Omit<z.infer<typeof rawLogSchema>, 'previousState'> & { previousState: PreviousSrsState }
>;
export type V2ArchiveSnapshot = Readonly<{
  cards: readonly V2CardRow[];
  cardTags: readonly V2CardTagRow[];
  reviewLogs: readonly V2ReviewLogRow[];
  sqliteSettings: Readonly<Record<string, string>>;
  configSettings: Readonly<Record<string, unknown>>;
  existingImages: ReadonlySet<string>;
}>;

const SQL = {
  cards:
    'SELECT id, type, front, back, style, label, imageUrl, useCount, encounterCount, manualReviewCount, repetitions, interval, easeFactor, nextReviewDate, createdAt, updatedAt, state, lapses FROM cards ORDER BY id ASC',
  tags: 'SELECT cardId, domain, field FROM card_tags WHERE field IS NOT NULL ORDER BY id ASC',
  logs: 'SELECT id, cardId, isCorrect, rating, isFirstTry, previousState, reviewDate FROM review_logs ORDER BY id ASC',
  settings: 'SELECT key, value FROM settings ORDER BY key ASC',
} as const;

const errMsg = (cause: unknown, fb: string): string =>
  cause instanceof Error ? cause.message : fb;
const isEnoent = (cause: unknown): boolean =>
  cause instanceof Error && 'code' in cause && cause.code === 'ENOENT';
const zodMsg = (e: z.ZodError): string =>
  e.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');

const fail = (path: string, message: string): Result<never> => {
  log.error('v2 archive loader error', { action: 'v2_migrate', path, message });
  return err({ code: 'FS_ARCHIVE_ERROR', action: 'v2_migrate', path, message });
};

const parseRows = <T>(
  rows: readonly unknown[],
  schema: z.ZodType<T, z.ZodTypeDef, unknown>,
  table: string,
  path: string,
): Result<readonly T[]> => {
  const parsed = z.array(schema).safeParse(rows);
  return parsed.success ? ok(parsed.data) : fail(path, `Invalid ${table}: ${zodMsg(parsed.error)}`);
};

const parsePreviousState = (raw: string, path: string): Result<PreviousSrsState> => {
  let decoded: unknown;
  try {
    decoded = JSON.parse(raw);
  } catch (cause: unknown) {
    return fail(path, `Malformed previousState: ${errMsg(cause, 'JSON parse error')}`);
  }
  const parsed = v2PrevStateSchema.safeParse(decoded);
  if (!parsed.success) return fail(path, `Invalid previousState: ${zodMsg(parsed.error)}`);
  const intervalDays = parsed.data.intervalDays ?? parsed.data.interval;
  if (intervalDays === undefined) return fail(path, 'Invalid previousState: missing interval');
  const { state, repetitions, easeFactor, lapses, nextReviewDate } = parsed.data;
  return ok({ state, repetitions, intervalDays, easeFactor, lapses, nextReviewDate });
};

const parseReviewLogs = (
  rows: readonly unknown[],
  path: string,
): Result<readonly V2ReviewLogRow[]> => {
  const rawLogs = parseRows(rows, rawLogSchema, 'review_logs', path);
  if (!rawLogs.ok) return rawLogs;
  const out: V2ReviewLogRow[] = [];
  for (const { previousState: rawPrev, ...rest } of rawLogs.value) {
    const prev = parsePreviousState(rawPrev, path);
    if (!prev.ok) return prev;
    out.push({ ...rest, previousState: prev.value });
  }
  return ok(out);
};

const readSqlite = (db: Database.Database, path: string) => {
  let raw: [unknown[], unknown[], unknown[], unknown[]];
  try {
    raw = [
      db.prepare(SQL.cards).all(),
      db.prepare(SQL.tags).all(),
      db.prepare(SQL.logs).all(),
      db.prepare(SQL.settings).all(),
    ];
  } catch (cause: unknown) {
    return fail(path, errMsg(cause, 'Failed to query v2 SQLite tables'));
  }
  const cards = parseRows(raw[0], v2CardSchema, 'cards', path);
  if (!cards.ok) return cards;
  const cardTags = parseRows(raw[1], v2TagSchema, 'card_tags', path);
  if (!cardTags.ok) return cardTags;
  const reviewLogs = parseReviewLogs(raw[2], path);
  if (!reviewLogs.ok) return reviewLogs;
  const settings = parseRows(raw[3], v2SettingSchema, 'settings', path);
  if (!settings.ok) return settings;
  const sqliteSettings = Object.fromEntries(settings.value.map((s) => [s.key, s.value]));
  return ok({
    cards: cards.value,
    cardTags: cardTags.value,
    reviewLogs: reviewLogs.value,
    sqliteSettings,
  });
};

const copyOptionalSidecar = async (src: string, dest: string): Promise<Result<void>> => {
  try {
    await copyFile(src, dest);
    return ok(undefined);
  } catch (cause: unknown) {
    return isEnoent(cause) ? ok(undefined) : fail(src, errMsg(cause, 'Failed to copy WAL'));
  }
};

const loadConfigJson = async (
  configJsonPath?: string,
): Promise<Result<Readonly<Record<string, unknown>>>> => {
  if (configJsonPath === undefined) return ok({});
  let decoded: unknown;
  try {
    decoded = JSON.parse(await readFile(configJsonPath, 'utf8'));
  } catch (cause: unknown) {
    return fail(configJsonPath, errMsg(cause, 'Failed to parse config.json'));
  }
  const parsed = configSchema.safeParse(decoded);
  return parsed.success
    ? ok(parsed.data)
    : fail(configJsonPath, `Invalid config.json: ${zodMsg(parsed.error)}`);
};

const loadExistingImages = async (sqlitePath: string): Promise<Result<ReadonlySet<string>>> => {
  const imagesDir = join(dirname(sqlitePath), 'images');
  try {
    const entries = await readdir(imagesDir, { withFileTypes: true });
    return ok(
      new Set(entries.filter((e) => e.isFile() && isValidImageFilename(e.name)).map((e) => e.name)),
    );
  } catch (cause: unknown) {
    return isEnoent(cause)
      ? ok(new Set<string>())
      : fail(imagesDir, errMsg(cause, 'Failed to read images directory'));
  }
};

export const loadV2Archive = async (
  sqlitePath: string,
  configJsonPath?: string,
): Promise<Result<V2ArchiveSnapshot>> => {
  let tmpDir: string | undefined;
  let db: Database.Database | undefined;
  try {
    tmpDir = await mkdtemp(join(tmpdir(), 'wordie-v2-copy-'));
    const tmpFile = join(tmpDir, 'v2.sqlite');
    await copyFile(sqlitePath, tmpFile);
    for (const suffix of ['-wal', '-shm']) {
      const copied = await copyOptionalSidecar(`${sqlitePath}${suffix}`, `${tmpFile}${suffix}`);
      if (!copied.ok) return copied;
    }
    db = new Database(tmpFile, { readonly: true, fileMustExist: true });
    const dbSnap = readSqlite(db, sqlitePath);
    if (!dbSnap.ok) return dbSnap;
    const configSettings = await loadConfigJson(configJsonPath);
    if (!configSettings.ok) return configSettings;
    const existingImages = await loadExistingImages(sqlitePath);
    if (!existingImages.ok) return existingImages;
    return ok({
      ...dbSnap.value,
      configSettings: configSettings.value,
      existingImages: existingImages.value,
    });
  } catch (cause: unknown) {
    return fail(sqlitePath, errMsg(cause, 'Failed to load v2 archive'));
  } finally {
    if (db !== undefined && db.open) db.close();
    if (tmpDir !== undefined) await rm(tmpDir, { recursive: true, force: true });
  }
};

export const loadV2ImageAssets = async (
  sqlitePath: string,
  filenames: readonly string[],
): Promise<Result<readonly ImageAsset[]>> => {
  const imagesDir = join(dirname(sqlitePath), 'images');
  const unique = [...new Set(filenames)].sort();
  const assets: ImageAsset[] = [];
  for (const filename of unique) {
    const img = await readLocalImage(imagesDir, filename);
    if (!img.ok) return img;
    assets.push(img.value);
  }
  return ok(assets);
};
