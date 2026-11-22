import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { z } from 'zod';

export type RecordReplayMode = 'replay' | 'record';
const RELATIVE_BASE = 'http://record-replay.invalid';
const SENSITIVE_QUERY_PARAMS = new Set(['api_key', 'key', 'token']);
const SENSITIVE_RESPONSE_HEADERS = new Set(['authorization', 'set-cookie', 'x-api-key']);
const NULL_BODY_STATUSES = new Set([204, 205, 304]);

const recordedResponseSchema = z
  .object({
    status: z.number().int().min(200).max(599),
    statusText: z.string(),
    headers: z.record(z.string(), z.string()),
    body: z.string(),
  })
  .strict();
const fixtureEntrySchema = z
  .object({
    key: z.string().regex(/^[0-9a-f]{64}$/),
    method: z.string().min(1),
    url: z.string().min(1),
    recordedAt: z.string().min(1),
    response: recordedResponseSchema,
  })
  .strict();
const fixtureTapeSchema = z
  .object({ schemaVersion: z.literal(1), entries: z.record(z.string(), fixtureEntrySchema) })
  .strict();

export type RecordedResponse = z.infer<typeof recordedResponseSchema>;
export type FixtureEntry = z.infer<typeof fixtureEntrySchema>;
export type FixtureTape = z.infer<typeof fixtureTapeSchema>;
export interface RecordReplayOptions {
  fixturePath: string;
  mode?: RecordReplayMode;
  realFetch?: typeof globalThis.fetch;
}
export interface RecordReplayHandle {
  restore: () => void;
  getCallCount: () => number;
  getFixturePath: () => string;
}

const sanitizeUrl = (rawUrl: string): string => {
  const isAbsolute = URL.canParse(rawUrl);
  const parsed = isAbsolute ? new URL(rawUrl) : new URL(rawUrl, RELATIVE_BASE);
  for (const key of [...parsed.searchParams.keys()]) {
    if (SENSITIVE_QUERY_PARAMS.has(key.toLowerCase())) parsed.searchParams.delete(key);
  }
  if (isAbsolute || parsed.origin !== RELATIVE_BASE) return parsed.toString();
  const path = rawUrl.startsWith('/') ? parsed.pathname : parsed.pathname.slice(1);
  return `${path}${parsed.search}${parsed.hash}`;
};

const canonicalizeValue = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(canonicalizeValue);
  if (typeof value === 'object' && value !== null) {
    const record = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort()) sorted[key] = canonicalizeValue(record[key]);
    return sorted;
  }
  return value;
};
const canonicalizeBody = (body: string): string => {
  if (body.length === 0) return body;
  try {
    return JSON.stringify(canonicalizeValue(JSON.parse(body)));
  } catch {
    return body;
  }
};
export const buildRequestKey = (method: string, url: string, body: string): string =>
  createHash('sha256')
    .update(JSON.stringify([method.toUpperCase(), sanitizeUrl(url), canonicalizeBody(body)]))
    .digest('hex');

const sanitizeHeaders = (headers: Headers): Record<string, string> => {
  const pairs: [string, string][] = [];
  headers.forEach((v, k) => {
    const lower = k.toLowerCase();
    if (!SENSITIVE_RESPONSE_HEADERS.has(lower)) pairs.push([lower, v]);
  });
  return Object.fromEntries(pairs.sort(([a], [b]) => a.localeCompare(b)));
};
const parseTape = (raw: string, fixturePath: string): FixtureTape => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`Invalid fixture tape JSON at ${fixturePath}: ${msg}`, { cause: err });
  }
  const res = fixtureTapeSchema.safeParse(parsed);
  if (!res.success) {
    throw new Error(`Invalid fixture tape schema at ${fixturePath}: ${res.error.message}`);
  }
  for (const [k, entry] of Object.entries(res.data.entries)) {
    if (k !== entry.key) throw new Error(`Fixture tape key mismatch at ${fixturePath}: ${k}`);
  }
  return res.data;
};

const loadTape = (fixturePath: string, mode: RecordReplayMode): FixtureTape => {
  if (existsSync(fixturePath)) return parseTape(readFileSync(fixturePath, 'utf8'), fixturePath);
  if (mode === 'record') return { schemaVersion: 1, entries: {} };
  throw new Error(`Fixture tape not found for replay: ${fixturePath}`);
};
const writeTapeAtomically = (fixturePath: string, tape: FixtureTape): void => {
  const entries = Object.fromEntries(
    Object.entries(tape.entries).sort(([a], [b]) => a.localeCompare(b)),
  );
  mkdirSync(dirname(fixturePath), { recursive: true });
  const tmpPath = `${fixturePath}.${String(process.pid)}.${randomUUID()}.tmp`;
  writeFileSync(tmpPath, `${JSON.stringify({ schemaVersion: 1, entries }, null, 2)}\n`, 'utf8');
  renameSync(tmpPath, fixturePath);
};
const readBodyInit = async (body: BodyInit): Promise<string> =>
  typeof body === 'string' ? body : new Response(body).text();

const extractRequestDetails = async (
  input: string | URL | Request,
  init?: RequestInit,
): Promise<{ method: string; url: string; body: string }> => {
  const isReq = input instanceof Request;
  const rawUrl = isReq ? input.url : input instanceof URL ? input.toString() : input;
  const method = (init?.method ?? (isReq ? input.method : 'GET')).toUpperCase();
  const initBody = init?.body;
  // Clone Request so record mode can forward the original stream unconsumed.
  const body =
    initBody !== undefined && initBody !== null
      ? await readBodyInit(initBody)
      : isReq
        ? await input.clone().text()
        : '';
  return { method, url: sanitizeUrl(rawUrl), body };
};

const toResponse = ({ status, statusText, headers, body }: RecordedResponse): Response =>
  new Response(NULL_BODY_STATUSES.has(status) ? null : body, { status, statusText, headers });

export const installRecordReplay = (options: RecordReplayOptions): RecordReplayHandle => {
  const mode: RecordReplayMode = options.mode ?? 'replay';
  const { fixturePath } = options;
  const tape = loadTape(fixturePath, mode);
  const originalFetch = globalThis.fetch;
  const upstreamFetch = options.realFetch ?? originalFetch;
  let callCount = 0;
  let restored = false;

  const interceptedFetch: typeof globalThis.fetch = async (input, init) => {
    const { method, url, body } = await extractRequestDetails(input, init);
    const key = buildRequestKey(method, url, body);
    if (mode === 'replay') {
      const entry = tape.entries[key];
      if (entry === undefined) {
        throw new Error(`Record/replay cache miss for ${method} ${url} (${key}) in ${fixturePath}`);
      }
      callCount += 1;
      return toResponse(entry.response);
    }
    const live = await upstreamFetch(input, init);
    const response: RecordedResponse = {
      status: live.status,
      statusText: live.statusText,
      headers: sanitizeHeaders(live.headers),
      body: await live.text(),
    };
    tape.entries[key] = { key, method, url, recordedAt: new Date().toISOString(), response };
    writeTapeAtomically(fixturePath, tape);
    callCount += 1;
    return toResponse(response);
  };

  globalThis.fetch = interceptedFetch;
  return {
    restore: () => {
      if (restored) return;
      globalThis.fetch = originalFetch;
      restored = true;
    },
    getCallCount: () => callCount,
    getFixturePath: () => fixturePath,
  };
};
export const withRecordReplay = async <T>(
  options: RecordReplayOptions,
  fn: (handle: RecordReplayHandle) => Promise<T> | T,
): Promise<T> => {
  const handle = installRecordReplay(options);
  try {
    return await fn(handle);
  } finally {
    handle.restore();
  }
};
