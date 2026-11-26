import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { isValidImageFilename } from '../../src/domain/cards';
import { readLocalImage, sha256Hex } from '../../src/main/boundary/fs-archive/images';
import {
  downloadRemoteImage,
  validateSketchEngine,
  type DownloadRemoteImageInput,
  type ValidateSketchEngineInput,
  type ValidateSketchEngineResult,
} from '../../src/main/boundary/http-sketch';
import type { DomainError } from '../../src/shared/contracts/errors';
import type { Result } from '../../src/shared/contracts/result';

type CapReq = Readonly<{ url: string; headers: IncomingMessage['headers']; body: string }>;
type Reply = Readonly<{ status: number; body: string | Buffer; ct?: string; delayMs?: number }>;
type StubServer = Readonly<{ baseUrl: string; reqs: CapReq[]; close: () => Promise<void> }>;
type Timers = Set<ReturnType<typeof setTimeout>>;

const TS = 1700000001234;
const PNG = Buffer.from('89504e470d0a1a0a0000000d494844520102', 'hex');
const WEBP = Buffer.from('524946461000000057454250565038200304', 'hex');
const servers: StubServer[] = [];
const dirs: string[] = [];

afterEach(async () => {
  for (const s of servers.splice(0)) await s.close();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const mkDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'wordie-http-sketch-'));
  return (dirs.push(dir), dir);
};
const okVal = <T>(res: Result<T>): T => {
  if (!res.ok) throw new Error(`${res.error.code}: ${res.error.message}`);
  return res.value;
};
const errVal = <T>(res: Result<T>): DomainError => {
  if (res.ok) throw new Error('Expected err result');
  return res.error;
};

const writeReply = (res: ServerResponse, r: Reply, timers: Timers): void => {
  const send = (): void => {
    if (res.writableEnded || res.destroyed) return;
    res.writeHead(r.status, r.ct !== undefined ? { 'content-type': r.ct } : {}).end(r.body);
  };
  if (r.delayMs === undefined || r.delayMs <= 0) {
    send();
    return;
  }
  const t = setTimeout(() => {
    timers.delete(t);
    send();
  }, r.delayMs);
  timers.add(t);
  res.on('close', () => {
    clearTimeout(t);
    timers.delete(t);
  });
};

const startServer = async (handler: (req: CapReq) => Reply): Promise<StubServer> => {
  const reqs: CapReq[] = [];
  const timers: Timers = new Set();
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const cap: CapReq = {
        url: req.url ?? '',
        headers: req.headers,
        body: Buffer.concat(chunks).toString('utf8'),
      };
      reqs.push(cap);
      writeReply(res, handler(cap), timers);
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const addr = server.address();
  if (addr === null || typeof addr === 'string') throw new Error('No TCP address');
  const close = async (): Promise<void> => {
    for (const t of timers) clearTimeout(t);
    timers.clear();
    server.closeAllConnections();
    await new Promise<void>((r) => {
      server.close(() => {
        r();
      });
    });
  };
  const stub: StubServer = { baseUrl: `http://127.0.0.1:${String(addr.port)}`, reqs, close };
  return (servers.push(stub), stub);
};

describe('validateSketchEngine (SET-2)', () => {
  it('validates 200 JSON valid_until and rejects bad URL or empty apiKey', async () => {
    const body = JSON.stringify({ valid_until: '2028-06-30', active: true });
    const srv = await startServer(() => ({ status: 200, ct: 'application/json', body }));
    const okIn: ValidateSketchEngineInput = {
      url: `${srv.baseUrl}/bonito/run.cgi`,
      apiKey: 'sk-key-99',
      timeoutMs: 2000,
    };
    const out: ValidateSketchEngineResult = okVal(await validateSketchEngine(okIn));
    expect(out).toStrictEqual({ validUntil: '2028-06-30' });
    const req = srv.reqs[0];
    const wire = `${req?.url ?? ''} ${JSON.stringify(req?.headers ?? {})} ${req?.body ?? ''}`;
    expect([srv.reqs.length, wire.includes('sk-key-99')]).toEqual([1, true]);
    const bad: readonly ValidateSketchEngineInput[] = [
      { url: '', apiKey: 'k1' },
      { url: 'ftp://sketch.example/run.cgi', apiKey: 'k1' },
      { url: 'not-a-url', apiKey: 'k1' },
      { url: `${srv.baseUrl}/run.cgi`, apiKey: '   ' },
    ];
    for (const i of bad)
      expect(errVal(await validateSketchEngine(i)).code).toBe('VALIDATION_ERROR');
    expect(srv.reqs).toHaveLength(1);
  });

  it('maps HTTP 401/500, non-JSON, missing valid_until, and timeout to EXTERNAL_API_ERROR', async () => {
    const skErr = { code: 'EXTERNAL_API_ERROR', service: 'sketch_engine' };
    for (const status of [401, 500]) {
      const srv = await startServer(() => ({ status, body: '{"error":"denied"}' }));
      const e = errVal(await validateSketchEngine({ url: srv.baseUrl, apiKey: 'k1' }));
      expect(e).toMatchObject({ ...skErr, statusCode: status });
    }
    for (const body of ['<html>bad</html>', '{"status":"ok"}']) {
      const srv = await startServer(() => ({ status: 200, body }));
      expect(errVal(await validateSketchEngine({ url: srv.baseUrl, apiKey: 'k1' }))).toMatchObject(
        skErr,
      );
    }
    const slow = await startServer(() => ({ status: 200, body: '{}', delayMs: 300 }));
    const te = errVal(
      await validateSketchEngine({ url: slow.baseUrl, apiKey: 'k1', timeoutMs: 60 }),
    );
    expect(te).toMatchObject(skErr);
    if (te.code === 'EXTERNAL_API_ERROR') expect(te.statusCode).toBeUndefined();
  });
});

describe('downloadRemoteImage (DW-2)', () => {
  it('saves valid PNG/WebP readable by readLocalImage and rejects invalid inputs', async () => {
    const dir = join(mkDir(), 'images');
    const srv = await startServer((req) => {
      if (req.url === '/i.webp') return { status: 200, ct: 'image/webp', body: WEBP };
      if (req.url === '/missing') return { status: 404, body: 'not found' };
      if (req.url === '/slow') return { status: 200, body: PNG, delayMs: 300 };
      if (req.url === '/bad') return { status: 200, ct: 'image/png', body: Buffer.from('corrupt') };
      return { status: 200, ct: 'image/png', body: PNG };
    });
    const pIn: DownloadRemoteImageInput = {
      url: `${srv.baseUrl}/a.png`,
      timeoutMs: 2000,
      timestampMs: TS,
    };
    const wIn: DownloadRemoteImageInput = { url: `${srv.baseUrl}/i.webp`, timestampMs: TS };
    const [p, w] = [
      okVal(await downloadRemoteImage(dir, pIn)),
      okVal(await downloadRemoteImage(dir, wIn)),
    ];
    const checks = [
      isValidImageFilename(p.imageFilename),
      p.imageFilename.startsWith(`img_${String(TS)}_`),
      p.imageFilename.endsWith('.png'),
      isValidImageFilename(w.imageFilename),
      w.imageFilename.endsWith('.webp'),
    ];
    expect(checks).toEqual([true, true, true, true, true]);
    const pAsset = okVal(await readLocalImage(dir, p.imageFilename));
    expect(pAsset).toStrictEqual({ filename: p.imageFilename, bytes: PNG, sha256: sha256Hex(PNG) });
    expect(okVal(await readLocalImage(dir, w.imageFilename)).bytes).toStrictEqual(WEBP);
    for (const url of ['', 'file:///etc/passwd', 'ftp://example.com/a.png']) {
      expect(errVal(await downloadRemoteImage(dir, { url })).code).toBe('VALIDATION_ERROR');
    }
    const imgErr = { code: 'EXTERNAL_API_ERROR', service: 'image_download' };
    const e404 = errVal(await downloadRemoteImage(dir, { url: `${srv.baseUrl}/missing` }));
    const eSlow = errVal(
      await downloadRemoteImage(dir, { url: `${srv.baseUrl}/slow`, timeoutMs: 60 }),
    );
    expect(e404).toMatchObject({ ...imgErr, statusCode: 404 });
    expect(eSlow).toMatchObject(imgErr);
    expect(errVal(await downloadRemoteImage(dir, { url: `${srv.baseUrl}/bad` })).code).toBe(
      'VALIDATION_ERROR',
    );
  });
});
