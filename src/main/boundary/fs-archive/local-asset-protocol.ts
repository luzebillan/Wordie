import { extname } from 'node:path';
import { isValidImageFilename } from '../../../domain/cards';
import { readLocalImage } from './images';

export const LOCAL_ASSET_SCHEME = 'local-asset';

const MIME_BY_EXT: Readonly<Record<string, string>> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
};

export function extractAssetFilename(requestUrl: string): string | null {
  if (!URL.canParse(requestUrl)) return null;
  const parsed = new URL(requestUrl);
  if (parsed.protocol !== `${LOCAL_ASSET_SCHEME}:`) return null;
  const host = parsed.hostname;
  const path = parsed.pathname.replace(/^\/+/, '').replace(/\/+$/, '');
  const candidate = host.length > 0 && path.length === 0 ? host : host.length === 0 ? path : '';
  return isValidImageFilename(candidate) ? candidate : null;
}

export async function createLocalAssetResponse(
  imagesDir: string,
  requestUrl: string,
): Promise<Response> {
  const filename = extractAssetFilename(requestUrl);
  if (filename === null) {
    return new Response('Invalid image filename', { status: 400 });
  }
  const res = await readLocalImage(imagesDir, filename);
  if (!res.ok) {
    const status = res.error.code === 'NOT_FOUND' ? 404 : 500;
    return new Response(res.error.message, { status });
  }
  const contentType = MIME_BY_EXT[extname(filename).toLowerCase()] ?? 'application/octet-stream';
  return new Response(new Uint8Array(res.value.bytes), {
    status: 200,
    headers: {
      'Content-Type': contentType,
      'Cache-Control': 'private, max-age=3600',
    },
  });
}
