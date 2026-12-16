import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, extname } from 'node:path';
import { crc32, deflateRawSync, inflateRawSync } from 'node:zlib';
import { z } from 'zod';
import { isValidImageFilename, validateCreateCardInput } from '../../../domain/cards';
import type { CardEntity } from '../../../shared/contracts/cards';
import { err, ok, type Result } from '../../../shared/contracts/result';
import { createLogger } from '../../../shared/logger';
import { detectImageExtension, sha256Hex, type ImageAsset } from './images';

const log = createLogger('boundary/fs-archive/backup-archive');
export const CURRENT_BACKUP_DATA_VERSION = 3;
const [SIG_L, SIG_C, SIG_E, MAX_IMG] = [0x04034b50, 0x02014b50, 0x06054b50, 10 * 1024 * 1024];
const [str, pos, nn] = [z.string().min(1), z.number().int().positive(), z.number().int().min(0)];
const srs = z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]);
const obj = <T extends z.ZodRawShape>(s: T) => z.object(s).strict();
const isEmb = (v: string) =>
  Buffer.from(v, 'base64').length === 1536 && Buffer.from(v, 'base64').toString('base64') === v;
const srsS = {
  state: srs,
  repetitions: nn,
  intervalDays: nn,
  easeFactor: z.number().min(1.3),
  lapses: nn,
  nextReviewDate: str,
};
const imgRefS = obj({
  filename: z.string().refine(isValidImageFilename),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
}).readonly();
const manifestS = obj({
  dataVersion: z.literal(CURRENT_BACKUP_DATA_VERSION),
  appVersion: str.optional(),
  exportedAt: str,
  cardCount: nn,
  tagCount: nn,
  reviewLogCount: nn,
  imageFiles: z.array(imgRefS).readonly(),
}).readonly();
const cardMetaS = z.object({
  id: pos,
  expression: str,
  meaning: z.string(),
  encounterCount: nn,
  useCount: nn,
  manualReviewCount: nn,
  ...srsS,
  createdAt: str,
  updatedAt: str,
});
const taxS = obj({ domain: str, field: str, sortOrder: z.number().int() }).readonly();
const tagS = obj({ cardId: pos, domain: str, field: str }).readonly();
const logS = obj({
  id: pos,
  cardId: pos,
  rating: z.enum(['forgot', 'hard', 'good', 'easy']),
  isCorrect: z.boolean(),
  isFirstTry: z.boolean(),
  reviewedAt: str,
  previousState: obj(srsS).readonly(),
}).readonly();
const dataS = obj({
  cards: z.array(obj({ card: z.unknown(), embeddingBase64: z.string().refine(isEmb) })),
  taxonomyFields: z.array(taxS).readonly(),
  cardTags: z.array(tagS).readonly(),
  reviewLogs: z.array(logS).readonly(),
  settings: z.record(z.unknown()).readonly(),
});
export type BackupManifest = z.infer<typeof manifestS>;
export type BackupCardRow = Readonly<{ card: CardEntity; embeddingBase64: string }>;
export type BackupTaxonomyRow = z.infer<typeof taxS>;
export type BackupCardTagRow = z.infer<typeof tagS>;
type RawData = z.infer<typeof dataS>;
export type BackupData = Readonly<Omit<RawData, 'cards'> & { cards: readonly BackupCardRow[] }>;
export type BackupArchivePayload = Readonly<{
  manifest: BackupManifest;
  data: BackupData;
  images: readonly ImageAsset[];
}>;
type WriteArg = Omit<BackupArchivePayload, 'manifest'> & {
  exportedAt: string;
  appVersion?: string;
};
type BufMap = Map<string, Buffer>;
const r16 = (b: Buffer, o: number) => b.readUInt16LE(o);
const r32 = (b: Buffer, o: number) => b.readUInt32LE(o);
const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const jBuf = (v: unknown) => Buffer.from(JSON.stringify(v), 'utf8');
const errMsg = (e: unknown, fb: string) => (e instanceof Error ? e.message : fb);
const valErr = (path: string, message: string): Result<never> =>
  err({ code: 'VALIDATION_ERROR', message, issues: [{ path, message }] });
const zodErr = (message: string, e: z.ZodError): Result<never> => {
  const issues = e.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
  return err({ code: 'VALIDATION_ERROR', message, issues });
};
const arcErr = (action: 'backup_export' | 'backup_import', message: string, path?: string) => {
  const opt = path !== undefined ? { path } : {};
  log.error('Backup archive error', { action, message, ...opt });
  return err({ code: 'FS_ARCHIVE_ERROR' as const, action, message, ...opt });
};
const imp = (m: string, p?: string): Result<never> => arcErr('backup_import', m, p);
const extOk = (name: string, b: Buffer): boolean => {
  const [d, e] = [detectImageExtension(b), extname(name).toLowerCase().slice(1)];
  return b.length > 0 && b.length <= MAX_IMG && d !== null && (e === 'jpeg' ? 'jpg' : e) === d;
};
const mkHdr = (crc: number, c: number, u: number, n: number, off?: number): Buffer => {
  const [b, a] = off === undefined ? [Buffer.alloc(30), 4] : [Buffer.alloc(46), 6];
  b.writeUInt32LE(off === undefined ? SIG_L : SIG_C, 0);
  if (off !== undefined) b.writeUInt16LE(20, 4);
  if (off !== undefined) b.writeUInt32LE(off, 42);
  [20, 0x0800, 8].forEach((v, i) => b.writeUInt16LE(v, a + i * 2));
  [crc, c, u].forEach((v, i) => b.writeUInt32LE(v, a + 10 + i * 4));
  b.writeUInt16LE(n, a + 22);
  return b;
};
export const packZip = (entries: readonly Readonly<{ name: string; data: Buffer }>[]): Buffer => {
  const sorted = [...entries].sort((a, b) => cmp(a.name, b.name));
  const [locals, centrals]: [Buffer[], Buffer[]] = [[], []];
  let off = 0;
  for (const { name, data } of sorted) {
    const [nb, crc, comp] = [Buffer.from(name, 'utf8'), crc32(data) >>> 0, deflateRawSync(data)];
    locals.push(mkHdr(crc, comp.length, data.length, nb.length), nb, comp);
    centrals.push(mkHdr(crc, comp.length, data.length, nb.length, off), nb);
    off += 30 + nb.length + comp.length;
  }
  const [cd, eocd] = [Buffer.concat(centrals), Buffer.alloc(22)];
  eocd.writeUInt32LE(SIG_E, 0);
  [sorted.length, sorted.length].forEach((v, i) => eocd.writeUInt16LE(v, 8 + i * 2));
  [cd.length, off].forEach((v, i) => eocd.writeUInt32LE(v, 12 + i * 4));
  return Buffer.concat([...locals, cd, eocd]);
};
const safeName = (n: string): boolean =>
  !/^(?:$|\/)|\/$|[\\\0]/.test(n) && n.split('/').every((s) => s !== '' && s !== '.' && s !== '..');
const findEocd = (b: Buffer): number => {
  for (let i = b.length - 22; i >= Math.max(0, b.length - 65557); i -= 1)
    if (r32(b, i) === SIG_E && i + 22 + r16(b, i + 20) === b.length) return i;
  return -1;
};
const inflateSlice = (m: number, s: Buffer): Result<Buffer> => {
  if (m === 0) return ok(Buffer.from(s));
  if (m !== 8) return imp('Unsupported ZIP method');
  try {
    return ok(inflateRawSync(s));
  } catch (e: unknown) {
    return imp(errMsg(e, 'ZIP inflate failed'));
  }
};
const readEntry = (b: Buffer, o: number, cdStart: number, cdEnd: number) => {
  if (o + 46 > cdEnd || r32(b, o) !== SIG_C) return imp('Bad ZIP CD');
  const [m, crc, cSz, uSz] = [r16(b, o + 10), r32(b, o + 16), r32(b, o + 20), r32(b, o + 24)];
  const [nLen, lOff] = [r16(b, o + 28), r32(b, o + 42)];
  const nextOff = o + 46 + nLen + r16(b, o + 30) + r16(b, o + 32);
  if (nextOff > cdEnd || lOff + 30 > cdStart || r32(b, lOff) !== SIG_L) return imp('Bad ZIP');
  const name = b.subarray(o + 46, o + 46 + nLen).toString('utf8');
  if (!safeName(name)) return imp(`Unsafe ZIP path: ${name}`);
  const [lnLen, dStart] = [r16(b, lOff + 26), lOff + 30 + r16(b, lOff + 26) + r16(b, lOff + 28)];
  const lName = b.subarray(lOff + 30, lOff + 30 + lnLen).toString('utf8');
  if (dStart + cSz > cdStart || lName !== name) return imp('Bad ZIP local');
  const raw = inflateSlice(m, b.subarray(dStart, dStart + cSz));
  if (!raw.ok) return raw;
  return raw.value.length === uSz && crc32(raw.value) >>> 0 === crc
    ? ok({ name, data: raw.value, nextOff })
    : imp(`ZIP CRC mismatch: ${name}`);
};
export const unpackZip = (b: Buffer): Result<BufMap> => {
  const e = findEocd(b);
  if (e < 0) return imp('Invalid ZIP archive');
  const [total, cdStart, cdEnd] = [r16(b, e + 10), r32(b, e + 16), r32(b, e + 16) + r32(b, e + 12)];
  if (r16(b, e + 4) !== 0 || r16(b, e + 6) !== 0 || r16(b, e + 8) !== total || cdEnd > e)
    return imp('Bad ZIP layout');
  const map: BufMap = new Map();
  let off = cdStart;
  for (let i = 0; i < total; i += 1) {
    const item = readEntry(b, off, cdStart, cdEnd);
    if (!item.ok) return item;
    if (map.has(item.value.name)) return imp('Duplicate ZIP entry');
    map.set(item.value.name, item.value.data);
    off = item.value.nextOff;
  }
  return off === cdEnd ? ok(map) : imp('Trailing ZIP bytes');
};
const parseCard = (raw: unknown): Result<CardEntity> => {
  const rec = z.record(z.unknown()).safeParse(raw);
  if (!rec.success) return zodErr('Backup card must be an object', rec.error);
  const meta = cardMetaS.safeParse(rec.data);
  if (!meta.success) return zodErr('Invalid card metadata', meta.error);
  if (rec.data['languagePair'] !== 'zh-en') return valErr('cards', 'Invalid languagePair');
  const { expression, meaning, ...persisted } = meta.data;
  const isU = rec.data['kind'] === 'useful_expression';
  const keep = ([k]: [string, unknown]) =>
    !(k in persisted) && k !== 'meaning' && (isU ? k !== 'examples' : k !== 'expression');
  const draft = validateCreateCardInput(Object.fromEntries(Object.entries(rec.data).filter(keep)));
  if (!draft.ok) return draft;
  return draft.value.expression === expression && draft.value.meaning === meaning
    ? ok({ ...persisted, ...draft.value })
    : valErr('cards', 'Backup card expression/meaning mismatch');
};
const parseJson = (map: BufMap, name: string, path: string): Result<unknown> => {
  const buf = map.get(name);
  if (buf === undefined) return imp(`Missing ${name}`, path);
  try {
    return ok(JSON.parse(buf.toString('utf8')));
  } catch (e: unknown) {
    return imp(errMsg(e, `Malformed ${name}`), path);
  }
};
const parseData = (raw: unknown): Result<BackupData> => {
  const parsed = dataS.safeParse(raw);
  if (!parsed.success) return zodErr('Invalid data.json', parsed.error);
  const cards: BackupCardRow[] = [];
  for (const row of parsed.data.cards) {
    const card = parseCard(row.card);
    if (!card.ok) return card;
    cards.push({ card: card.value, embeddingBase64: row.embeddingBase64 });
  }
  return ok({ ...parsed.data, cards });
};
const verifyImages = (man: BackupManifest, data: BackupData, map: BufMap, p: string) => {
  const [listed, images]: [Set<string>, ImageAsset[]] = [new Set(), []];
  for (const { filename: f, sha256 } of man.imageFiles) {
    if (listed.has(f)) return valErr('imageFiles', 'Duplicate manifest image');
    listed.add(f);
    const bytes = map.get(`images/${f}`);
    if (bytes === undefined) return imp(`Missing image ${f}`, p);
    if (sha256Hex(bytes) !== sha256) return imp(`SHA-256 mismatch: ${f}`, p);
    if (!extOk(f, bytes)) return valErr('imageFiles', `Invalid image ${f}`);
    images.push({ filename: f, bytes, sha256 });
  }
  if ([...map.keys()].some((n) => n.startsWith('images/') && !listed.has(n.slice(7))))
    return valErr('imageFiles', 'Unlisted image entry in archive');
  const okC = ({ card: c }: BackupCardRow) =>
    c.kind !== 'daily_word' || c.imageFilename === undefined || listed.has(c.imageFilename);
  return data.cards.every(okC) ? ok(images) : valErr('cards', 'Missing card image in manifest');
};
const parseManifest = (raw: unknown, file: string): Result<BackupManifest> => {
  const rec = z.object({ dataVersion: z.number().int() }).safeParse(raw);
  if (!rec.success) return valErr('manifest.dataVersion', 'Invalid backup manifest: dataVersion');
  const [v, max] = [rec.data.dataVersion, CURRENT_BACKUP_DATA_VERSION];
  if (v > max) {
    return imp(
      `Backup dataVersion ${String(v)} is newer than this version of Wordie supports (max ${String(max)}). Please update Wordie first.`,
      file,
    );
  }
  if (v < max) {
    return imp(
      `Unsupported backup dataVersion ${String(v)} (minimum supported version is ${String(max)}).`,
      file,
    );
  }
  const man = manifestS.safeParse(raw);
  return man.success ? ok(man.data) : zodErr('Invalid manifest.json', man.error);
};
export const writeBackupArchive = async (file: string, arg: WriteArg) => {
  const seen = new Set<string>();
  for (const { filename: f, bytes, sha256 } of arg.images) {
    if (!isValidImageFilename(f) || seen.has(f) || !extOk(f, bytes) || sha256Hex(bytes) !== sha256)
      return valErr('images', `Invalid image: ${f}`);
    seen.add(f);
  }
  const { exportedAt, appVersion, data, images } = arg;
  const imgRefs = [...images].sort((a, b) => cmp(a.filename, b.filename));
  const manifest: BackupManifest = {
    dataVersion: CURRENT_BACKUP_DATA_VERSION,
    ...(appVersion !== undefined ? { appVersion } : {}),
    exportedAt,
    cardCount: data.cards.length,
    tagCount: data.cardTags.length,
    reviewLogCount: data.reviewLogs.length,
    imageFiles: imgRefs.map(({ filename, sha256 }) => ({ filename, sha256 })),
  };
  const zip = packZip([
    { name: 'manifest.json', data: jBuf(manifest) },
    { name: 'data.json', data: jBuf(data) },
    ...images.map((i) => ({ name: `images/${i.filename}`, data: i.bytes })),
  ]);
  try {
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, zip);
    return ok(manifest);
  } catch (e: unknown) {
    return arcErr('backup_export', errMsg(e, 'Write failed'), file);
  }
};
const parseArchive = (map: BufMap, file: string): Result<BackupArchivePayload> => {
  const rawMan = parseJson(map, 'manifest.json', file);
  if (!rawMan.ok) return rawMan;
  const rawData = parseJson(map, 'data.json', file);
  if (!rawData.ok) return rawData;
  const man = parseManifest(rawMan.value, file);
  if (!man.ok) return man;
  const data = parseData(rawData.value);
  if (!data.ok) return data;
  const [m, d] = [man.value, data.value];
  const bad = m.cardCount !== d.cards.length || m.tagCount !== d.cardTags.length;
  if (bad || m.reviewLogCount !== d.reviewLogs.length) return valErr('manifest', 'Count mismatch');
  const imgs = verifyImages(m, d, map, file);
  return imgs.ok ? ok({ manifest: m, data: d, images: imgs.value }) : imgs;
};
export const readBackupArchive = async (file: string): Promise<Result<BackupArchivePayload>> => {
  try {
    const raw = await readFile(file);
    const badMsg =
      'Unsupported backup format: Wordie v3 only imports .wordie-backup.zip archives created by Wordie v3 or later.';
    if (raw.length < 4 || r32(raw, 0) !== SIG_L) return imp(badMsg, file);
    const map = unpackZip(raw);
    return map.ok ? parseArchive(map.value, file) : map;
  } catch (e: unknown) {
    return imp(errMsg(e, 'Read failed'), file);
  }
};
