import { createHash, randomBytes } from 'node:crypto';
import { mkdir, readdir, readFile, rename, rm, unlink, writeFile } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { isValidImageFilename } from '../../../domain/cards';
import { err, ok, type Result } from '../../../shared/contracts/result';
import { createLogger } from '../../../shared/logger';

export type ImageAsset = Readonly<{ filename: string; bytes: Buffer; sha256: string }>;
type ImageExt = 'png' | 'jpg' | 'webp';
type ImgIn = Readonly<{ filename: string; bytes: Buffer }>;
type SavedImg = Promise<Result<Readonly<{ imageFilename: string }>>>;
type VoidRes = Promise<Result<void>>;

const log = createLogger('boundary/fs-archive/images');
const MAX_BYTES = 10 * 1024 * 1024;
const PNG_H = Buffer.from('89504e470d0a1a0a', 'hex');
const [RIFF_H, WEBP_H] = [Buffer.from('RIFF'), Buffer.from('WEBP')];
const valErr = (path: string, message: string): Result<never> =>
  err({ code: 'VALIDATION_ERROR', message, issues: [{ path, message }] });
const fsErr = (action: 'read' | 'write', path: string, e: unknown): Result<never> => {
  const message = e instanceof Error ? e.message : 'Filesystem operation failed';
  log.error('Image filesystem error', { action, path, message });
  return err({ code: 'FS_ARCHIVE_ERROR', action, path, message });
};
const isEnoent = (e: unknown): boolean => e instanceof Error && 'code' in e && e.code === 'ENOENT';
const normExt = (ext: string): ImageExt | null => {
  const s = ext.toLowerCase().replace(/^\./, '');
  return s === 'png' || s === 'webp' ? s : s === 'jpg' || s === 'jpeg' ? 'jpg' : null;
};
const checkBytes = (bytes: Buffer, ext?: string): Result<ImageExt> => {
  if (bytes.length === 0 || bytes.length > MAX_BYTES) return valErr('bytes', 'Invalid image size');
  const det = detectImageExtension(bytes);
  if (det === null) return valErr('bytes', 'Unsupported or corrupt image magic bytes');
  return ext !== undefined && normExt(ext) !== det ? valErr('extension', 'Bad extension') : ok(det);
};

export const sha256Hex = (b: Buffer): string => createHash('sha256').update(b).digest('hex');
export const detectImageExtension = (b: Buffer): ImageExt | null => {
  if (b.length >= 8 && b.subarray(0, 8).equals(PNG_H)) return 'png';
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
  const w = b.length >= 12 && b.subarray(0, 4).equals(RIFF_H) && b.subarray(8, 12).equals(WEBP_H);
  return w ? 'webp' : null;
};
export const saveImageBytes = async (
  dir: string,
  b: Buffer,
  ext?: string,
  ts?: number,
): SavedImg => {
  const valid = checkBytes(b, ext);
  if (!valid.ok) return valid;
  const imageFilename = `img_${String(Math.trunc(ts ?? Date.now()))}_${randomBytes(4).toString('hex')}.${valid.value}`;
  if (!isValidImageFilename(imageFilename)) return valErr('timestampMs', 'Invalid image timestamp');
  const dest = join(dir, imageFilename);
  try {
    await mkdir(dir, { recursive: true });
    await writeFile(dest, b);
    return ok({ imageFilename });
  } catch (e: unknown) {
    return fsErr('write', dest, e);
  }
};
export const saveLocalImageFromPath = async (dir: string, src: string, ts?: number): SavedImg => {
  const ext = normExt(extname(src));
  if (ext === null) return valErr('sourcePath', 'Unsupported image extension');
  try {
    return await saveImageBytes(dir, await readFile(src), ext, ts);
  } catch (e: unknown) {
    return fsErr('read', src, e);
  }
};
export const readLocalImage = async (dir: string, name: string): Promise<Result<ImageAsset>> => {
  if (!isValidImageFilename(name)) return valErr('filename', 'Invalid local image filename');
  const path = join(dir, name);
  let bytes: Buffer;
  try {
    bytes = await readFile(path);
  } catch (e: unknown) {
    if (isEnoent(e)) {
      log.warn('Local image not found', { filename: name, path });
      return err({ code: 'NOT_FOUND', entity: 'image', id: name, message: 'Image not found' });
    }
    return fsErr('read', path, e);
  }
  const valid = checkBytes(bytes, extname(name));
  return valid.ok ? ok({ filename: name, bytes, sha256: sha256Hex(bytes) }) : valid;
};
const errMsg = (e: unknown): string => (e instanceof Error ? e.message : 'Filesystem error');
const validateAssets = (assets: readonly ImgIn[]): Result<void> => {
  const keep = new Set<string>();
  for (const { filename, bytes } of assets) {
    if (!isValidImageFilename(filename) || keep.has(filename))
      return valErr('filename', 'Invalid or duplicate image filename');
    const valid = checkBytes(bytes, extname(filename));
    if (!valid.ok) return valid;
    keep.add(filename);
  }
  return ok(undefined);
};
const listExistingImages = async (dir: string): Promise<Result<readonly string[]>> => {
  try {
    await mkdir(dir, { recursive: true });
    const existing: string[] = [];
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if (!entry.name.startsWith('img_')) continue;
      if (!entry.isFile()) {
        const msg = 'Non-file img_* entry blocks replacement';
        return fsErr('write', join(dir, entry.name), new Error(msg));
      }
      existing.push(entry.name);
    }
    return ok(existing);
  } catch (e: unknown) {
    return fsErr('write', dir, e);
  }
};
const rollbackSwap = async (
  dir: string,
  bakDir: string,
  movedIn: readonly string[],
  movedOut: readonly string[],
): Promise<void> => {
  for (const name of movedIn) {
    const target = join(dir, name);
    try {
      await unlink(target);
    } catch (e: unknown) {
      log.warn('Rollback unlink failed', { path: target, message: errMsg(e) });
    }
  }
  for (const name of movedOut) {
    const target = join(dir, name);
    try {
      await rename(join(bakDir, name), target);
    } catch (e: unknown) {
      log.warn('Rollback restore failed', { path: target, message: errMsg(e) });
    }
  }
};
const cleanupTempDirs = async (dirs: readonly string[]): Promise<void> => {
  for (const d of dirs) {
    try {
      await rm(d, { recursive: true, force: true });
    } catch (e: unknown) {
      log.warn('Temp directory cleanup failed', { path: d, message: errMsg(e) });
    }
  }
};
export const replaceLocalImages = async (dir: string, assets: readonly ImgIn[]): VoidRes => {
  const valid = validateAssets(assets);
  if (!valid.ok) return valid;
  const existing = await listExistingImages(dir);
  if (!existing.ok) return existing;
  const hex = randomBytes(6).toString('hex');
  const base = resolve(dir);
  const [stageDir, bakDir] = [`${base}.stage-${hex}`, `${base}.bak-${hex}`];
  const [movedOut, movedIn]: [string[], string[]] = [[], []];
  try {
    await mkdir(stageDir, { recursive: true });
    await mkdir(bakDir, { recursive: true });
    for (const a of assets) await writeFile(join(stageDir, a.filename), a.bytes);
    for (const name of existing.value) {
      await rename(join(dir, name), join(bakDir, name));
      movedOut.push(name);
    }
    for (const a of assets) {
      await rename(join(stageDir, a.filename), join(dir, a.filename));
      movedIn.push(a.filename);
    }
    return ok(undefined);
  } catch (e: unknown) {
    await rollbackSwap(dir, bakDir, movedIn, movedOut);
    return fsErr('write', dir, e);
  } finally {
    await cleanupTempDirs([stageDir, bakDir]);
  }
};
export const clearLocalImages = async (dir: string): Promise<Result<void>> => {
  try {
    for (const n of await readdir(dir)) if (n.startsWith('img_')) await unlink(join(dir, n));
    return ok(undefined);
  } catch (e: unknown) {
    return isEnoent(e) ? ok(undefined) : fsErr('write', dir, e);
  }
};
