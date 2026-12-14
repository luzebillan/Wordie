import { copyFile, mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import Database from 'better-sqlite3';
import { z } from 'zod';
import { isValidImageFilename } from '../../../domain/cards';
import { err, ok, type Result } from '../../../shared/contracts/result';
import { createLogger } from '../../../shared/logger';
import type { PreviousSrsState } from '../db/mappers';
import { detectImageExtension, readLocalImage, sha256Hex, type ImageAsset } from './images';

const log = createLogger('boundary/fs-archive/v2-loader');
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const V2_IMAGE_STEM_RE = /^(img_\d{13}_[0-9a-f]{8})\.([a-z0-9]+)$/i;
const [ne, pos] = [z.string().min(1), z.number().int().positive()];
const nnFloat = z
  .number()
  .finite()
  .min(0)
  .transform((v) => Math.round(v));
const nnOrZero = nnFloat.nullable().transform((v) => v ?? 0);
const easeClamped = z
  .number()
  .finite()
  .transform((v) => Math.max(1.3, v));
const easeOrDefault = easeClamped.nullable().transform((v) => v ?? 2.5);
const stateOrZero = z
  .number()
  .int()
  .min(0)
  .max(3)
  .nullable()
  .transform((v) => v ?? 0);
const srsState = z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]);
const srsStateOrZero = srsState
  .nullable()
  .optional()
  .transform((v) => v ?? 0);
const sqlBool = z
  .union([z.boolean(), z.literal(0), z.literal(1)])
  .transform((v) => v === true || v === 1);

const v2CardSchema = z
  .object({
    id: pos,
    type: z.string(),
    front: z.string(),
    back: z.string(),
    style: z.string().nullable(),
    label: z.string().nullable(),
    imageUrl: z.string().nullable(),
    useCount: nnOrZero,
    encounterCount: nnOrZero,
    manualReviewCount: nnOrZero,
    repetitions: nnOrZero,
    interval: nnOrZero,
    easeFactor: easeOrDefault,
    nextReviewDate: z.string().nullable(),
    createdAt: z.string().nullable(),
    updatedAt: z.string().nullable(),
    state: stateOrZero,
    lapses: nnOrZero,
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
    rating: z.string().nullable(),
    isFirstTry: sqlBool,
    previousState: z.string().nullable(),
    reviewDate: ne,
  })
  .strict();
const v2PrevStateSchema = z.object({
  state: srsStateOrZero,
  repetitions: nnFloat,
  interval: nnFloat.optional(),
  intervalDays: nnFloat.optional(),
  easeFactor: easeClamped,
  lapses: nnFloat
    .nullable()
    .optional()
    .transform((v) => v ?? 0),
  nextReviewDate: z.string().nullable(),
});

export type V2CardRow = Readonly<z.infer<typeof v2CardSchema>>;
export type V2CardTagRow = Readonly<z.infer<typeof v2TagSchema>>;
export type V2ReviewLogRow = Readonly<
  Omit<z.infer<typeof rawLogSchema>, 'previousState'> & { previousState: PreviousSrsState | null }
>;
export type V2ImageRef = Readonly<{ sourceFilename: string; targetFilename: string }>;
export type V2ArchiveSnapshot = Readonly<{
  cards: readonly V2CardRow[];
  cardTags: readonly V2CardTagRow[];
  reviewLogs: readonly V2ReviewLogRow[];
  sqliteSettings: Readonly<Record<string, string>>;
  configSettings: Readonly<Record<string, unknown>>;
  existingImages: ReadonlySet<string>;
  resolvedImages?: ReadonlyMap<string, string>;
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

const tableExists = (db: Database.Database, name: string): boolean =>
  db
    .prepare<[string], { name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?",
    )
    .get(name) !== undefined;

const parseGlossaryLabelTags = (cardId: number, rawLabel: string): readonly V2CardTagRow[] => {
  const tags: V2CardTagRow[] = [];
  for (const part of rawLabel.split(/[,，]/)) {
    const normalized = part.trim().replace(/\\/g, '/');
    const slashIdx = normalized.indexOf('/');
    if (slashIdx === -1) continue;
    const domain = normalized.slice(0, slashIdx).trim();
    const field = normalized.slice(slashIdx + 1).trim();
    if (domain !== '' && field !== '') tags.push({ cardId, domain, field });
  }
  return tags;
};

const deriveCardTagsFromLabels = (cards: readonly V2CardRow[]): readonly V2CardTagRow[] => {
  const out: V2CardTagRow[] = [];
  for (const card of cards) {
    if (card.type !== 'Glossary' || card.label === null) continue;
    out.push(...parseGlossaryLabelTags(card.id, card.label));
  }
  return out;
};

const parsePreviousState = (
  raw: string,
  fallbackNextReviewDate: string,
  path: string,
): Result<PreviousSrsState> => {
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
  const resolvedNext =
    nextReviewDate !== null && nextReviewDate.trim() !== ''
      ? nextReviewDate
      : fallbackNextReviewDate;
  return ok({ state, repetitions, intervalDays, easeFactor, lapses, nextReviewDate: resolvedNext });
};

const parseReviewLogs = (
  rows: readonly unknown[],
  path: string,
): Result<readonly V2ReviewLogRow[]> => {
  const rawLogs = parseRows(rows, rawLogSchema, 'review_logs', path);
  if (!rawLogs.ok) return rawLogs;
  const out: V2ReviewLogRow[] = [];
  for (const { previousState: rawPrev, ...rest } of rawLogs.value) {
    if (rawPrev === null) {
      out.push({ ...rest, previousState: null });
      continue;
    }
    const prev = parsePreviousState(rawPrev, rest.reviewDate, path);
    if (!prev.ok) return prev;
    out.push({ ...rest, previousState: prev.value });
  }
  return ok(out);
};

const queryOptionalTable = (db: Database.Database, table: string, sql: string): unknown[] =>
  tableExists(db, table) ? db.prepare(sql).all() : [];

const readSqlite = (db: Database.Database, path: string) => {
  let rawCards: unknown[];
  let rawTags: unknown[] | null;
  let rawLogs: unknown[];
  let rawSettings: unknown[];
  try {
    rawCards = db.prepare(SQL.cards).all();
    // Released v2 (v2.0.0-v2.3.2) stores Glossary tags in cards.label without a card_tags table.
    rawTags = tableExists(db, 'card_tags') ? db.prepare(SQL.tags).all() : null;
    rawLogs = queryOptionalTable(db, 'review_logs', SQL.logs);
    rawSettings = queryOptionalTable(db, 'settings', SQL.settings);
  } catch (cause: unknown) {
    return fail(path, errMsg(cause, 'Failed to query v2 SQLite tables'));
  }
  const cards = parseRows(rawCards, v2CardSchema, 'cards', path);
  if (!cards.ok) return cards;
  const cardTags =
    rawTags !== null
      ? parseRows(rawTags, v2TagSchema, 'card_tags', path)
      : ok(deriveCardTagsFromLabels(cards.value));
  if (!cardTags.ok) return cardTags;
  const reviewLogs = parseReviewLogs(rawLogs, path);
  if (!reviewLogs.ok) return reviewLogs;
  const settings = parseRows(rawSettings, v2SettingSchema, 'settings', path);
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

const normalizeConfigPayload = (
  raw: Readonly<Record<string, unknown>>,
  configPath: string,
): Readonly<Record<string, unknown>> => {
  const shortcuts = raw['customShortcuts'];
  if (typeof shortcuts !== 'string') return raw;
  const trimmed = shortcuts.trim();
  if (trimmed === '') return { ...raw, customShortcuts: undefined };
  let parsedShortcuts: unknown;
  try {
    parsedShortcuts = JSON.parse(trimmed);
  } catch (cause: unknown) {
    log.warn('Ignoring malformed v2 customShortcuts JSON in config.json', {
      path: configPath,
      message: errMsg(cause, 'JSON parse error'),
    });
    parsedShortcuts = undefined;
  }
  return { ...raw, customShortcuts: parsedShortcuts };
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
    ? ok(normalizeConfigPayload(parsed.data, configJsonPath))
    : fail(configJsonPath, `Invalid config.json: ${zodMsg(parsed.error)}`);
};

const resolveCanonicalImageName = (rawName: string, detected: 'png' | 'jpg' | 'webp'): string => {
  const m = V2_IMAGE_STEM_RE.exec(rawName);
  if (m === null) return rawName;
  const [, stem = '', rawExt = ''] = m;
  const ext = rawExt.toLowerCase();
  const matches = ext === detected || (ext === 'jpeg' && detected === 'jpg');
  const candidate = matches && isValidImageFilename(rawName) ? rawName : `${stem}.${detected}`;
  return isValidImageFilename(candidate) ? candidate : '';
};

const inspectSingleV2Image = async (
  imagesDir: string,
  rawName: string,
): Promise<Result<string | null>> => {
  if (!V2_IMAGE_STEM_RE.test(rawName)) return ok(null);
  const filePath = join(imagesDir, rawName);
  let bytes: Buffer;
  try {
    bytes = await readFile(filePath);
  } catch (cause: unknown) {
    return isEnoent(cause)
      ? ok(null)
      : fail(filePath, errMsg(cause, 'Failed to inspect v2 cached image'));
  }
  if (bytes.length === 0 || bytes.length > MAX_IMAGE_BYTES) return ok(null);
  const detected = detectImageExtension(bytes);
  if (detected === null) return ok(null);
  const canonical = resolveCanonicalImageName(rawName, detected);
  return ok(canonical !== '' ? canonical : null);
};

const loadExistingImages = async (
  sqlitePath: string,
): Promise<
  Result<Readonly<{ existing: ReadonlySet<string>; resolved: ReadonlyMap<string, string> }>>
> => {
  const imagesDir = join(dirname(sqlitePath), 'images');
  let entries;
  try {
    entries = await readdir(imagesDir, { withFileTypes: true });
  } catch (cause: unknown) {
    return isEnoent(cause)
      ? ok({ existing: new Set<string>(), resolved: new Map<string, string>() })
      : fail(imagesDir, errMsg(cause, 'Failed to read images directory'));
  }
  const files = entries
    .filter((e) => e.isFile())
    .map((e) => e.name)
    .sort();
  const [existing, resolved, usedTargets] = [
    new Set<string>(),
    new Map<string, string>(),
    new Set<string>(),
  ];
  for (const name of files) {
    const inspected = await inspectSingleV2Image(imagesDir, name);
    if (!inspected.ok) return inspected;
    const canonical = inspected.value;
    if (canonical === null || usedTargets.has(canonical)) continue;
    usedTargets.add(canonical);
    existing.add(name);
    resolved.set(name, canonical);
  }
  return ok({ existing, resolved });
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
    const imgs = await loadExistingImages(sqlitePath);
    if (!imgs.ok) return imgs;
    return ok({
      ...dbSnap.value,
      configSettings: configSettings.value,
      existingImages: imgs.value.existing,
      resolvedImages: imgs.value.resolved,
    });
  } catch (cause: unknown) {
    return fail(sqlitePath, errMsg(cause, 'Failed to load v2 archive'));
  } finally {
    if (db !== undefined && db.open) db.close();
    if (tmpDir !== undefined) await rm(tmpDir, { recursive: true, force: true });
  }
};

const readRemappedImage = async (
  imagesDir: string,
  ref: V2ImageRef,
): Promise<Result<ImageAsset>> => {
  if (ref.sourceFilename === ref.targetFilename) {
    return readLocalImage(imagesDir, ref.targetFilename);
  }
  // v2 downloadImage sometimes saved valid JPEG/WebP bytes with a .png extension; rewrite extension cleanly.
  const srcPath = join(imagesDir, ref.sourceFilename);
  try {
    const bytes = await readFile(srcPath);
    const det = detectImageExtension(bytes);
    if (bytes.length === 0 || bytes.length > MAX_IMAGE_BYTES || det === null) {
      return fail(srcPath, 'Invalid remapped v2 image bytes');
    }
    return ok({ filename: ref.targetFilename, bytes, sha256: sha256Hex(bytes) });
  } catch (cause: unknown) {
    return fail(srcPath, errMsg(cause, 'Failed to read remapped v2 image'));
  }
};

export const loadV2ImageAssets = async (
  sqlitePath: string,
  refs: readonly (string | V2ImageRef)[],
): Promise<Result<readonly ImageAsset[]>> => {
  const imagesDir = join(dirname(sqlitePath), 'images');
  const byTarget = new Map<string, V2ImageRef>();
  for (const item of refs) {
    const ref = typeof item === 'string' ? { sourceFilename: item, targetFilename: item } : item;
    byTarget.set(ref.targetFilename, ref);
  }
  const sorted = [...byTarget.values()].sort((a, b) =>
    a.targetFilename.localeCompare(b.targetFilename),
  );
  const assets: ImageAsset[] = [];
  for (const ref of sorted) {
    const img = await readRemappedImage(imagesDir, ref);
    if (!img.ok) return img;
    assets.push(img.value);
  }
  return ok(assets);
};
