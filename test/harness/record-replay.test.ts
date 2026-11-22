import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildRequestKey,
  installRecordReplay,
  withRecordReplay,
  type FixtureEntry,
  type FixtureTape,
  type RecordReplayHandle,
  type RecordReplayMode,
  type RecordReplayOptions,
  type RecordedResponse,
} from './record-replay';

const API = 'https://api.example.test/v1';
const withTempDir = async (fn: (dir: string) => Promise<void>): Promise<void> => {
  const dir = mkdtempSync(join(tmpdir(), 'wordie-rr-'));
  try {
    await fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};
const writeFile = (dir: string, name: string, data: unknown): string => {
  const filePath = join(dir, name);
  writeFileSync(filePath, typeof data === 'string' ? data : JSON.stringify(data), 'utf8');
  return filePath;
};
const fetchText = async (input: string | URL | Request, init?: RequestInit): Promise<string> =>
  (await globalThis.fetch(input, init)).text();
const stubFetch =
  (
    fn: (input: string | URL | Request, init?: RequestInit) => Response | Promise<Response>,
  ): typeof globalThis.fetch =>
  (input, init) =>
    Promise.resolve(fn(input, init));

describe('buildRequestKey', () => {
  it('canonicalizes nested JSON keys and method case into a 64-char hex digest', () => {
    const keyA = buildRequestKey('post', API, '{"b":2,"a":{"d":4,"c":3},"arr":[{"y":1,"x":2}]}');
    const keyB = buildRequestKey('POST', API, '{"arr":[{"x":2,"y":1}],"a":{"c":3,"d":4},"b":2}');
    expect(keyA).toMatch(/^[0-9a-f]{64}$/);
    expect(keyA).toBe(keyB);
  });

  it('distinguishes body, URL, and method changes and keeps non-JSON verbatim', () => {
    const base = buildRequestKey('POST', API, '{"a":1}');
    expect(buildRequestKey('POST', API, '{"a":2}')).not.toBe(base);
    expect(buildRequestKey('POST', `${API}/alt`, '{"a":1}')).not.toBe(base);
    expect(buildRequestKey('GET', API, '{"a":1}')).not.toBe(base);
    const plain = buildRequestKey('POST', API, 'plain-text');
    expect(buildRequestKey('POST', API, 'plain-text')).toBe(plain);
    expect(buildRequestKey('POST', API, 'other-text')).not.toBe(plain);
  });

  it('strips api_key, key, and token on absolute and relative URLs', () => {
    const k1 = buildRequestKey('GET', `${API}?m=1&api_key=a&token=t&key=k`, '');
    expect(k1).toBe(buildRequestKey('GET', `${API}?m=1&api_key=b&TOKEN=x`, ''));
    expect(k1).not.toBe(buildRequestKey('GET', `${API}?m=2`, ''));
    const r1 = buildRequestKey('GET', '/v1/chat?m=1&api_key=a&token=t&key=k#h', '');
    expect(r1).toBe(buildRequestKey('GET', '/v1/chat?m=1&api_key=b#h', ''));
    expect(r1).not.toBe(buildRequestKey('GET', '/v1/chat?m=2#h', ''));
  });
});

describe('withRecordReplay record and replay', () => {
  it('records with sensitive headers stripped and replays identically offline', async () => {
    await withTempDir(async (dir) => {
      const fixturePath = join(dir, 'nested', 'tape.json');
      const mode: RecordReplayMode = 'record';
      const respHeaders = {
        'content-type': 'application/json',
        'x-trace-id': 't-42',
        authorization: 'Bearer secret-resp',
        'set-cookie': 'sid=abc',
        'x-api-key': 'k-123',
      };
      const init = { status: 201, statusText: 'Created', headers: respHeaders };
      const realFetch = stubFetch(() => new Response('{"ok":true}', init));
      const opts: RecordReplayOptions = { fixturePath, mode, realFetch };
      const rec = await withRecordReplay(opts, async (h: RecordReplayHandle) => {
        expect(h.getFixturePath()).toBe(fixturePath);
        const res = await globalThis.fetch(`${API}?m=1&api_key=s1`, {
          method: 'POST',
          headers: { authorization: 'Bearer client-secret' },
          body: '{"b":2,"a":1}',
        });
        expect(h.getCallCount()).toBe(1);
        return res;
      });
      expect(rec.status).toBe(201);
      for (const k of ['authorization', 'set-cookie', 'x-api-key'])
        expect(rec.headers.get(k)).toBeNull();
      const raw = readFileSync(fixturePath, 'utf8');
      expect(raw).not.toMatch(/s1|client-secret|secret-resp/);
      const tape = JSON.parse(raw) as FixtureTape;
      const entries: FixtureEntry[] = Object.values(tape.entries);
      const resp: RecordedResponse | undefined = entries[0]?.response;
      expect(tape.schemaVersion).toBe(1);
      expect(resp?.headers).toEqual({ 'content-type': 'application/json', 'x-trace-id': 't-42' });
      await withRecordReplay({ fixturePath }, async (h) => {
        const res = await globalThis.fetch(`${API}?m=1&api_key=s2`, {
          method: 'post',
          body: '{"a":1,"b":2}',
        });
        expect([res.status, res.statusText, await res.text()]).toEqual([
          201,
          'Created',
          '{"ok":true}',
        ]);
        expect(res.headers.get('x-trace-id')).toBe('t-42');
        expect(h.getCallCount()).toBe(1);
      });
    });
  });
});

describe('withRecordReplay inputs, statuses, and persistence', () => {
  it('supports Request body streaming, URL/relative inputs, 205/429, and sorted keys', async () => {
    await withTempDir(async (dir) => {
      const fixturePath = join(dir, 'multi.json');
      const realFetch = stubFetch(async (input) => {
        if (input instanceof Request) return new Response(`req:${await input.text()}`);
        const s = String(input);
        if (s.includes('/reset')) return new Response(null, { status: 205, statusText: 'Reset' });
        if (s.includes('/limit')) return new Response('slow down', { status: 429 });
        return new Response(`url:${s}`);
      });
      const req = (body: string): Request => new Request(`${API}/req`, { method: 'POST', body });
      const url = new URL(`${API}/url?v=1`);
      await withRecordReplay({ fixturePath, mode: 'record', realFetch }, async (h) => {
        expect(await fetchText(req('{"z":1,"a":2}'))).toBe('req:{"z":1,"a":2}');
        expect((await globalThis.fetch('/v1/reset?api_key=rel-sec&m=1')).status).toBe(205);
        expect(h.getCallCount()).toBe(2);
      });
      await withRecordReplay({ fixturePath, mode: 'record', realFetch }, async (h) => {
        expect(await fetchText(url)).toBe(`url:${API}/url?v=1`);
        expect((await globalThis.fetch(`${API}/limit`)).status).toBe(429);
        expect(h.getCallCount()).toBe(2);
      });
      const raw = readFileSync(fixturePath, 'utf8');
      expect(raw).not.toContain('rel-sec');
      const keys = Object.keys((JSON.parse(raw) as FixtureTape).entries);
      expect(keys).toHaveLength(4);
      expect(keys).toEqual([...keys].sort());
      await withRecordReplay({ fixturePath, mode: 'replay' }, async (h) => {
        expect(await fetchText(req('{"a":2,"z":1}'))).toBe('req:{"z":1,"a":2}');
        expect(await fetchText(url)).toBe(`url:${API}/url?v=1`);
        const r205 = await globalThis.fetch('/v1/reset?api_key=other&m=1');
        expect([r205.status, await r205.text()]).toEqual([205, '']);
        const r429 = await globalThis.fetch(`${API}/limit`);
        expect([r429.status, await r429.text()]).toEqual([429, 'slow down']);
        expect(h.getCallCount()).toBe(4);
      });
    });
  });
});

describe('record/replay failures and fetch restoration', () => {
  it('throws on missing, corrupt, invalid-schema tapes, and replay cache misses', async () => {
    await withTempDir(async (dir) => {
      const orig = globalThis.fetch;
      const install = (p: string): RecordReplayHandle => installRecordReplay({ fixturePath: p });
      expect(() => install(join(dir, 'missing.json'))).toThrow(/not found/i);
      expect(globalThis.fetch).toBe(orig);
      expect(() => install(writeFile(dir, 'corrupt.json', '{bad'))).toThrow(/fixture tape JSON/);
      const v2 = writeFile(dir, 'v2.json', { schemaVersion: 2, entries: {} });
      expect(() => install(v2)).toThrow(/fixture tape schema/);
      const k = buildRequestKey('GET', API, '');
      const r101 = { status: 101, statusText: 'Switch', headers: {}, body: '' };
      const e101 = { key: k, method: 'GET', url: API, recordedAt: '2026-01-01', response: r101 };
      const s101 = writeFile(dir, 's101.json', { schemaVersion: 1, entries: { [k]: e101 } });
      expect(() => install(s101)).toThrow(/fixture tape schema/);
      const empty = writeFile(dir, 'empty.json', { schemaVersion: 1, entries: {} });
      await withRecordReplay({ fixturePath: empty }, async () => {
        await expect(globalThis.fetch(`${API}/miss`)).rejects.toThrow(/cache miss.*empty\.json/);
      });
    });
  });

  it('restores globalThis.fetch when fn throws and makes restore() idempotent', async () => {
    await withTempDir(async (dir) => {
      const fixturePath = writeFile(dir, 'restore.json', { schemaVersion: 1, entries: {} });
      const orig = globalThis.fetch;
      await expect(
        withRecordReplay({ fixturePath }, () => {
          expect(globalThis.fetch).not.toBe(orig);
          throw new Error('boom');
        }),
      ).rejects.toThrow('boom');
      expect(globalThis.fetch).toBe(orig);
      const handle = installRecordReplay({ fixturePath });
      expect(globalThis.fetch).not.toBe(orig);
      handle.restore();
      handle.restore();
      expect(globalThis.fetch).toBe(orig);
    });
  });
});
