import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { saveImageBytes } from '../../src/main/boundary/fs-archive/images';
import {
  createLocalAssetResponse,
  extractAssetFilename,
} from '../../src/main/boundary/fs-archive/local-asset-protocol';

const PNG_BYTES = Buffer.from('89504e470d0a1a0a0000000d494844520102', 'hex');
const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('local-asset protocol', () => {
  it('extracts valid cached image filenames and rejects traversal or wrong schemes', () => {
    expect(extractAssetFilename('local-asset://img_1700000000000_deadbeef.png')).toBe(
      'img_1700000000000_deadbeef.png',
    );
    expect(extractAssetFilename('local-asset:///img_1700000000000_deadbeef.webp')).toBe(
      'img_1700000000000_deadbeef.webp',
    );
    expect(extractAssetFilename('https://example.com/img_1700000000000_deadbeef.png')).toBeNull();
    expect(extractAssetFilename('local-asset://../secret.png')).toBeNull();
    expect(extractAssetFilename('local-asset://img_1700000000000_deadbeef.png/extra')).toBeNull();
    expect(extractAssetFilename('not a url')).toBeNull();
  });

  it('serves cached images with MIME headers and maps invalid/missing requests to 400/404', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'wordie-asset-'));
    dirs.push(dir);
    const saved = await saveImageBytes(dir, PNG_BYTES, 'png', 1700000000000);
    if (!saved.ok) throw new Error(saved.error.message);
    const okRes = await createLocalAssetResponse(dir, `local-asset://${saved.value.imageFilename}`);
    expect(okRes.status).toBe(200);
    expect(okRes.headers.get('Content-Type')).toBe('image/png');
    expect(Buffer.from(await okRes.arrayBuffer())).toStrictEqual(PNG_BYTES);

    const missing = await createLocalAssetResponse(
      dir,
      'local-asset://img_1700000000000_00000000.png',
    );
    expect(missing.status).toBe(404);

    const invalid = await createLocalAssetResponse(dir, 'local-asset://bad-name.png');
    expect(invalid.status).toBe(400);
  });
});
