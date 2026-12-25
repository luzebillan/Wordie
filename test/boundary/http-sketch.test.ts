import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { startDiagnostics } from '../../src/main/boundary/fs-archive/diagnostics';
import { setLogSink } from '../../src/shared/logger';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { clozeEvidence } from '../../src/main/services/revision-corpus';
import { fingerprint } from '../../src/main/boundary/db/repos/cloze-history-repo';
import { DEFAULT_SETTINGS } from '../../src/main/services/settings-service';
import { isValidImageFilename } from '../../src/domain/cards';
import { readLocalImage, sha256Hex } from '../../src/main/boundary/fs-archive/images';
import {
  lookupSketch,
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
  setLogSink(undefined);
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
  it('checks corpus access and rejects bad URL or empty apiKey', async () => {
    const body = JSON.stringify({
      Lines: [{ Left: [{ str: 'Here is an' }], Kwic: [{ str: 'example' }], Right: [{ str: '.' }] }],
    });
    const srv = await startServer(() => ({ status: 200, ct: 'application/json', body }));
    const okIn: ValidateSketchEngineInput = {
      url: `${srv.baseUrl}/bonito/run.cgi`,
      apiKey: 'sk-key-99',
      timeoutMs: 2000,
    };
    const out: ValidateSketchEngineResult = okVal(await validateSketchEngine(okIn));
    expect(new Date(out.checkedAt).toISOString()).toBe(out.checkedAt);
    expect(srv.reqs[0]?.headers.authorization).toBe('Bearer sk-key-99');
    expect(srv.reqs[0]?.url).toContain('/bonito/run.cgi/view?');
    expect(srv.reqs[0]?.url).not.toContain('q=r30');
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

  it('maps HTTP 401/500, non-JSON, invalid or empty concordance, and timeout to EXTERNAL_API_ERROR', async () => {
    const dir = mkDir();
    startDiagnostics(dir, {
      appVersion: '3.8.1',
      onFailure: () => {
        throw new Error('Log failure');
      },
    });
    const skErr = { code: 'EXTERNAL_API_ERROR', service: 'sketch_engine' };
    for (const status of [401, 500]) {
      const srv = await startServer(() => ({ status, body: '{"error":"denied"}' }));
      const e = errVal(await validateSketchEngine({ url: srv.baseUrl, apiKey: 'k1' }));
      expect(e).toMatchObject({ ...skErr, statusCode: status });
    }
    for (const body of [
      '<html>bad</html>',
      '{"status":"ok"}',
      '{"Lines":[]}',
      '{"Lines":[],"error":"Denied"}',
    ]) {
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
    const logFile = readdirSync(dir).find((name) => name.endsWith('.jsonl'));
    expect(logFile).toBeDefined();
    const log = readFileSync(join(dir, logFile ?? ''), 'utf8');
    expect(log).toContain('"stage":"sketch_engine"');
    expect(log).toContain('"statusCode":401');
    expect(log).toContain('"failure":"timeout"');
    expect(log).toContain('"failure":"response_format"');
    expect(log).not.toMatch(/denied|example|k1|127\.0\.0\.1/u);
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

it('limits clean, distinct examples and builds lemma and phrase queries from migrated URLs', async () => {
  const Lines = ['one', 'one', 'two', 'three', 'four'].map((str) => ({
    Left: [{ str: '<s>They' }],
    Kwic: [{ str: 'cut corners' }],
    Right: [{ str: str + ' .</s>' }],
  }));
  const srv = await startServer(() => ({ status: 200, body: JSON.stringify({ Lines }) }));
  const url = srv.baseUrl + '/concordance/';
  const result = okVal(await lookupSketch({ url, apiKey: 'local' }, 'Cut corners'));
  expect(result).toEqual([
    'They cut corners one.',
    'They cut corners two.',
    'They cut corners three.',
    'They cut corners four.',
  ]);
  const settings = {
    ...DEFAULT_SETTINGS,
    sketchEngineUrl: url,
    sketchEngineKey: 'local',
    aiKey: 'test',
  };
  const single = await clozeEvidence(settings, 'Cut corners');
  expect(single.lines).toHaveLength(1);
  expect(result).toContain(single.lines[0]);
  const previous = result.map(fingerprint);
  const three = { ...settings, sketchExcerptCount: 3 };
  expect(
    (await clozeEvidence(three, 'Cut corners', { previous: previous.slice(0, 3) })).lines,
  ).toEqual(result.slice(3));
  expect((await clozeEvidence(three, 'Cut corners', { previous })).lines).toEqual(
    result.slice(0, 3),
  );
  for (const sketchExcerptCount of [2, 3]) {
    const evidence = await clozeEvidence({ ...settings, sketchExcerptCount }, 'Cut corners');
    expect(new Set(evidence.lines).size).toBe(sketchExcerptCount);
    expect(result).toEqual(expect.arrayContaining([...evidence.lines]));
  }
  const req = new URL(srv.reqs[0]?.url ?? '', srv.baseUrl);
  expect(req.pathname).toBe('/view');
  expect(req.searchParams.getAll('q').slice(1)).toEqual(['r30']);
  expect(req.searchParams.get('pagesize')).toBe('30');
  await lookupSketch({ url, apiKey: 'local' }, "take one's time");
  const phrase = new URL(srv.reqs.at(-1)?.url ?? '', srv.baseUrl);
  expect(phrase.searchParams.get('q')).toContain('[]{1,2}');
  expect(req.searchParams.get('q')).toBe(
    'q[lc="cut" | lemma_lc="cut"] [lc="corners" | lemma_lc="corners"]',
  );
});

it('rotates the oldest excerpt when a small pool would repeat the entire prompt', async () => {
  const Lines = ['home', 'work'].map((place) => ({
    Left: [{ str: 'They' }],
    Kwic: [{ str: 'cut corners' }],
    Right: [{ str: 'at ' + place + '.' }],
  }));
  const srv = await startServer(() => ({ status: 200, body: JSON.stringify({ Lines }) }));
  const settings = {
    ...DEFAULT_SETTINGS,
    sketchEngineUrl: srv.baseUrl,
    sketchEngineKey: 'local',
    aiKey: 'test',
    sketchExcerptCount: 3,
  };
  const previous = ['They cut corners at work.', 'They cut corners at home.'].map(fingerprint);
  const evidence = await clozeEvidence(settings, 'cut corners', { previous });
  expect(evidence.lines).toEqual(['They cut corners at work.']);
});

it('skips disabled or incompatible requests and distinguishes missing credentials and corpus failures', async () => {
  const srv = await startServer(() => ({ status: 200, body: '{"Lines":[]}' }));
  const settings = {
    ...DEFAULT_SETTINGS,
    aiKey: 'test',
    sketchEngineUrl: srv.baseUrl,
    sketchEngineKey: 'local',
  };
  const read = (patch: Partial<typeof settings>) =>
    clozeEvidence({ ...settings, ...patch }, 'cut corners', { timeoutMs: 200 });
  expect(await read({ sketchEnabled: false })).toEqual({ lines: [] });
  expect((await read({ sketchEngineKey: '' })).fallback).toBe('sketch_unconfigured');
  expect(
    (await read({ customPrompts: { 'generate-revision-exercise': '{{expression}}' } })).fallback,
  ).toBe('sketch_custom_prompt');
  expect(srv.reqs).toHaveLength(0);
  expect((await read({})).fallback).toBe('sketch_no_match');
  for (const [status, reason] of [
    [429, 'sketch_quota'],
    [401, 'sketch_unavailable'],
    [500, 'sketch_unavailable'],
    [200, 'sketch_timeout'],
  ] as const) {
    const s = await startServer(() => ({ status, body: '{}', delayMs: status === 200 ? 3000 : 0 }));
    expect((await read({ sketchEngineUrl: s.baseUrl })).fallback).toBe(reason);
    expect(s.reqs).toHaveLength(1);
  }
});
