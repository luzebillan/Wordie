import { concordanceUrl, parseConcordance } from './concordance';
import { err, ok, type Result } from '../../../shared/contracts/result';
import { createLogger } from '../../../shared/logger/index';
import { saveImageBytes } from '../fs-archive/images';

export type ValidateSketchEngineInput = Readonly<{
  url: string;
  apiKey: string;
  timeoutMs?: number;
}>;
export type ValidateSketchEngineResult = Readonly<{ checkedAt: string }>;
export type DownloadRemoteImageInput = Readonly<{
  url: string;
  timeoutMs?: number;
  timestampMs?: number;
}>;

type Svc = 'sketch_engine' | 'image_download';
type Res<T> = Promise<Result<T>>;
type UrlCfg = Readonly<{ url: string; timeoutMs: number }>;

const log = createLogger('boundary/http-sketch');
const DEFAULT_TIMEOUT_MS = 15_000;
const MAX_BYTES = 10 * 1024 * 1024;
const detailOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const valErr = (path: string, message: string): Result<never> =>
  err({ code: 'VALIDATION_ERROR', issues: [{ path, message }], message });
const apiErr = (service: Svc, message: string, statusCode?: number): Result<never> =>
  err(
    statusCode !== undefined
      ? ({ code: 'EXTERNAL_API_ERROR', service, statusCode, message } as const)
      : ({ code: 'EXTERNAL_API_ERROR', service, message } as const),
  );
function httpFailure(service: Svc, response: Response): Result<never> {
  const statusCode = response.status;
  const value = response.headers.get('retry-after')?.trim();
  const delay =
    value !== undefined && /^\d+$/u.test(value)
      ? Number(value) * 1000
      : Date.parse(value ?? '') - Date.now();
  return err({
    code: 'EXTERNAL_API_ERROR',
    service,
    statusCode,
    message: `HTTP ${String(statusCode)} from ${service}`,
    ...(service === 'sketch_engine' &&
      Number.isSafeInteger(delay) &&
      delay > 0 && { retryAfterMs: delay }),
  });
}

function parseUrl(rawUrl: string, timeoutMs?: number): Result<UrlCfg> {
  const url = rawUrl.trim();
  if (url.length === 0 || !URL.canParse(url)) return valErr('url', 'Invalid http/https URL');
  const { protocol } = new URL(url);
  if (protocol !== 'http:' && protocol !== 'https:') return valErr('url', 'Unsupported protocol');
  const ms = timeoutMs ?? DEFAULT_TIMEOUT_MS;
  return Number.isFinite(ms) && ms > 0 ? ok({ url, timeoutMs: ms }) : valErr('timeoutMs', 'Bad ms');
}
async function readBoundedBytes(res: Response): Res<Buffer> {
  const len = res.headers.get('content-length');
  if (len !== null && Number(len) > MAX_BYTES) return valErr('bytes', 'Image exceeds 10 MiB');
  if (res.body === null) return valErr('bytes', 'Empty image response body');
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_BYTES) {
      await reader.cancel();
      return valErr('bytes', 'Image exceeds 10 MiB');
    }
    chunks.push(value);
  }
  return ok(Buffer.concat(chunks, total));
}
async function fetchTimed<T>(
  service: Svc,
  cfg: UrlCfg,
  init: Omit<RequestInit, 'signal'>,
  read: (res: Response) => Res<T>,
): Res<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => {
    ctrl.abort();
  }, cfg.timeoutMs);
  let statusCode: number | undefined;
  const started = performance.now();
  const timing = () => ({
    stage: service,
    statusCode,
    timeoutMs: cfg.timeoutMs,
    elapsedMs: Math.round(performance.now() - started),
  });
  try {
    const res = await globalThis.fetch(cfg.url, { ...init, signal: ctrl.signal });
    statusCode = res.status;
    if (!res.ok) {
      log.warn('External HTTP non-2xx', timing());
      return httpFailure(service, res);
    }
    const result = await read(res);
    if (!result.ok) log.warn('External HTTP failed', { ...timing(), failure: 'response_format' });
    return result;
  } catch (e: unknown) {
    const failure = ctrl.signal.aborted
      ? 'timeout'
      : e instanceof SyntaxError
        ? 'response_format'
        : 'network';
    log.error('External HTTP failed', { ...timing(), failure, cause: e });
    if (ctrl.signal.aborted)
      return err({
        code: 'EXTERNAL_API_ERROR',
        service,
        timedOut: true,
        message: 'Request timed out',
      });
    const detail = service === 'sketch_engine' ? 'Could not read concordance' : detailOf(e);
    return apiErr(service, `${service} failed: ${detail}`, statusCode);
  } finally {
    clearTimeout(timer);
  }
}
export async function lookupSketch(
  input: ValidateSketchEngineInput,
  expression: string,
  sample = true,
): Res<readonly string[]> {
  const base = parseUrl(input.url, input.timeoutMs ?? 2500);
  if (!base.ok) return base;
  const apiKey = input.apiKey.trim();
  if (!apiKey) return valErr('apiKey', 'Sketch Engine API key is required');
  const url = concordanceUrl(base.value.url, expression, sample);
  if (url === undefined) return ok([]);
  const headers = { Authorization: 'Bearer ' + apiKey, Accept: 'application/json' };
  return fetchTimed(
    'sketch_engine',
    { ...base.value, url },
    { method: 'GET', headers, redirect: 'error' },
    async (res) => {
      const lines = parseConcordance(await res.json());
      return lines === undefined
        ? apiErr('sketch_engine', 'Invalid concordance response', res.status)
        : ok(lines);
    },
  );
}
export async function validateSketchEngine(
  input: ValidateSketchEngineInput,
): Res<ValidateSketchEngineResult> {
  const probe = await lookupSketch(input, 'example', false);
  if (!probe.ok) return probe;
  return probe.value.length > 0
    ? ok({ checkedAt: new Date().toISOString() })
    : apiErr('sketch_engine', 'No examples returned by the English corpus.');
}
export async function downloadRemoteImage(
  imagesDir: string,
  input: DownloadRemoteImageInput,
): Res<Readonly<{ imageFilename: string }>> {
  const base = parseUrl(input.url, input.timeoutMs);
  if (!base.ok) return base;
  const bytes = await fetchTimed('image_download', base.value, { method: 'GET' }, readBoundedBytes);
  return bytes.ok ? saveImageBytes(imagesDir, bytes.value, undefined, input.timestampMs) : bytes;
}
