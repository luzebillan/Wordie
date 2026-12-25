import { randomBytes } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readdirSync, statSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import type { AppLogsSummary } from '../../../shared/contracts/ipc';
import { err, ok, type Result } from '../../../shared/contracts/result';
import { setLogSink, type LogContext, type LogLevel } from '../../../shared/logger';

export const LOG_RETENTION_DAYS = 14;
const DEFAULT_MAX_FILE_BYTES = 2_000_000;
const DEFAULT_MAX_TOTAL_BYTES = 20_000_000;

export type DiagnosticsOptions = Readonly<{
  appVersion: string;
  isPackaged?: boolean;
  maxFileBytes?: number;
  maxTotalBytes?: number;
  retentionDays?: number;
  now?: () => Date;
  onFailure: () => void;
}>;

const DIAGNOSTIC_EVENTS = new Set([
  'App started',
  'Main process initialized',
  'Shutting down',
  'Renderer exited',
  'Uncaught exception',
  'Unhandled rejection',
  'Blocked unexpected window navigation',
  'Startup update check skipped',
  'Failed to open SQLite database on startup',
  'Failed to close database during shutdown',
  'Failed to seed default taxonomy on startup',
  'SQLite boundary error',
  'Database row mapping failed',
  'Failed to parse legacy card payload_json during register style normalization',
  'Unhandled IPC exception',
  'IPC payload validation failed',
  'IPC request failed',
  'IPC request degraded',
  'Updater action',
  'Updater operation failed',
  'Update available',
  'Update downloaded',
  'Update check complete',
  'Update event failed',
  'Backup archive error',
  'Image filesystem error',
  'Local image not found',
  'Rollback unlink failed',
  'Rollback restore failed',
  'Temp directory cleanup failed',
  'File picker dialog failed',
  'Ignoring invalid window state file',
  'Failed to load window state; falling back to defaults',
  'Failed to save window state',
  'Embedder operation failed',
  'LLM HTTP request failed',
  'AI generation request failed',
  'LLM output was not valid JSON',
  'LLM output failed response schema validation',
  'LLM schema validation exhausted after repair',
  'Rewrite request timed out',
  'LLM endpoint returned non-2xx HTTP status',
  'LLM endpoint returned malformed OpenAI models envelope',
  'Failed to read built-in prompt template',
  'Built-in prompt template is empty',
  'External HTTP failed',
  'External HTTP non-2xx',
  'Revision cloze prefetch failed',
  'Revision corpus lookup',
  'Revision circuit changed',
]);

const MODEL_STAGES = new Set([
  'generate-expression',
  'generate-daily-word',
  'generate-daily-word-image',
  'generate-glossary',
  'generate-ready-version',
  'generate-revision-exercise',
  'practice-essentials',
  'practice-ai-version',
  'rewrite-pass-a',
  'rewrite-pass-b',
  'refine-draft-matches',
  'load',
  'embed',
]);

const STAGES = new Set([
  'check',
  'download',
  'install',
  'validation',
  'handler',
  'prefetch',
  'sketch_engine',
  'image_download',
  ...MODEL_STAGES,
]);

const FAILURES = new Set([
  'timeout',
  'network',
  'quota',
  'rate_limit',
  'auth',
  'provider',
  'response_format',
  'duplicate',
]);

const REASONS = new Set([
  'crashed',
  'killed',
  'oom',
  'launch-failed',
  'abnormal-exit',
  'integrity-failure',
  'stale_cloze',
  'sketch_unconfigured',
  'sketch_no_match',
  'sketch_unavailable',
  'sketch_quota',
  'sketch_timeout',
  'sketch_custom_prompt',
]);

const DEGRADED_REASONS = new Set([
  'embedder_unavailable',
  'intent_extraction_empty',
  'semantic_matches_unavailable',
  'refinement_unavailable',
  'sketch_unconfigured',
  'sketch_no_match',
  'sketch_unavailable',
  'sketch_quota',
  'sketch_timeout',
  'sketch_custom_prompt',
]);

const MISSING_FIELDS = new Set(['aiUrl', 'aiKey', 'aiModel']);
const ENTITIES = new Set(['card', 'tag', 'review_log', 'image']);
const KNOWN_ERRORS = new Set([
  'TypeError',
  'RangeError',
  'SyntaxError',
  'ReferenceError',
  'Error',
  'AbortError',
  'TimeoutError',
]);

const DAILY_LOG_RE = /^wordie-(\d{4}-\d{2}-\d{2})(?:\.(\d+))?\.jsonl$/;
const LEGACY_LOG_RE = /^wordie(?:\.\d+)?\.log$/;
const CHANNEL_RE = /^[a-z-]{1,64}$/;
const CODE_RE = /^[A-Z_]{1,48}$/;
const SQLITE_CODE_RE = /^[A-Z0-9_]{1,48}$/;
const ACTION_RE = /^[a-z][a-z0-9_-]{0,31}$/;
const MODEL_RE = /^[\p{L}\d._()[\]:/-]{1,96}$/u;
const SECRET_PREFIX_RE = /^(sk-|bo-|bearer)/i;
const VERSION_RE = /^\d{1,6}\.\d{1,6}\.\d{1,6}(?:-[a-zA-Z0-9.-]{1,32})?$/;
const FRAME_WITH_FILE_RE = /([a-zA-Z0-9._-]{1,64}):(\d{1,8}:\d{1,8})\)?$/;
const FRAME_POS_RE = /:(\d{1,8}:\d{1,8})\)?$/;

function allowed(value: unknown, choices: Set<string>): string | undefined {
  return typeof value === 'string' && choices.has(value) ? value : undefined;
}

function matching(value: unknown, pattern: RegExp): string | undefined {
  return typeof value === 'string' && pattern.test(value) ? value : undefined;
}

function nonNegNum(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;
}

function sanitizeModel(stage: unknown, model: unknown): string | undefined {
  if (allowed(stage, MODEL_STAGES) === undefined) return undefined;
  if (typeof model !== 'string' || !MODEL_RE.test(model) || SECRET_PREFIX_RE.test(model)) {
    return undefined;
  }
  return model;
}

function sanitizeDegraded(value: unknown): readonly string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const clean = value.filter(
    (item): item is string => allowed(item, DEGRADED_REASONS) !== undefined,
  );
  return clean.length > 0 ? clean : undefined;
}

function parseFrame(line: string): string | undefined {
  const withFile = FRAME_WITH_FILE_RE.exec(line);
  if (withFile !== null) return `${withFile[1] ?? ''}:${withFile[2] ?? ''}`;
  return FRAME_POS_RE.exec(line)?.[1];
}

function exceptionFields(cause: unknown): Record<string, unknown> {
  if (!(cause instanceof Error)) return {};
  const frames = cause.stack
    ?.split('\n')
    .slice(1)
    .filter((line) => /^\s+at /.test(line))
    .map(parseFrame)
    .filter((frame): frame is string => frame !== undefined && frame.length > 0)
    .slice(0, 5);
  return {
    exception: KNOWN_ERRORS.has(cause.name) ? cause.name : 'Error',
    ...(frames !== undefined && frames.length > 0 ? { frames } : {}),
  };
}

function nestedStage(obj: Readonly<Record<string, unknown>>): unknown {
  if (obj['stage'] !== undefined) return obj['stage'];
  if (obj['service'] !== undefined) return obj['service'];
  return obj['promptId'];
}

function nestedErrorFields(raw: unknown): LogContext {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return {};
  const obj = raw as Readonly<Record<string, unknown>>;
  return {
    code: obj['code'],
    action: obj['action'],
    sqliteCode: obj['sqliteCode'],
    stage: nestedStage(obj),
    failure: obj['failure'],
    statusCode: obj['statusCode'],
    missing: obj['missing'],
    entity: obj['entity'],
    reason: obj['reason'] ?? obj['sketchReason'],
  };
}

function timingFields(ctx: LogContext): Record<string, unknown> {
  return {
    elapsedMs: nonNegNum(ctx['elapsedMs']),
    timeoutMs: nonNegNum(ctx['timeoutMs']),
    queueMs: nonNegNum(ctx['queueMs']),
    cooldownMs: nonNegNum(ctx['cooldownMs']),
    inFlight: nonNegNum(ctx['inFlight']),
    matched: nonNegNum(ctx['matched']),
    attempt: ctx['attempt'] === 1 || ctx['attempt'] === 2 ? ctx['attempt'] : undefined,
  };
}

function sanitizeFields(rawCtx?: LogContext): Record<string, unknown> {
  if (rawCtx === undefined) return {};
  const ctx: LogContext =
    'error' in rawCtx ? { ...nestedErrorFields(rawCtx['error']), ...rawCtx } : rawCtx;
  const status = nonNegNum(ctx['statusCode']);
  return {
    startup: typeof ctx['startup'] === 'boolean' ? ctx['startup'] : undefined,
    channel: matching(ctx['channel'], CHANNEL_RE),
    code: matching(ctx['code'], CODE_RE),
    sqliteCode: matching(ctx['sqliteCode'], SQLITE_CODE_RE),
    action: matching(ctx['action'], ACTION_RE),
    stage: allowed(ctx['stage'], STAGES),
    failure: allowed(ctx['failure'], FAILURES),
    reason: allowed(ctx['reason'], REASONS),
    missing: allowed(ctx['missing'], MISSING_FIELDS),
    entity: allowed(ctx['entity'], ENTITIES),
    degraded: sanitizeDegraded(ctx['degraded']),
    model: sanitizeModel(ctx['stage'], ctx['model']),
    statusCode:
      status !== undefined && Number.isInteger(status) && status >= 100 && status <= 599
        ? status
        : undefined,
    updateAvailable:
      typeof ctx['updateAvailable'] === 'boolean' ? ctx['updateAvailable'] : undefined,
    paused: typeof ctx['paused'] === 'boolean' ? ctx['paused'] : undefined,
    version: matching(ctx['version'], VERSION_RE),
    ...timingFields(ctx),
    ...exceptionFields(ctx['cause']),
  };
}

function localDateStamp(date: Date): string {
  const y = String(date.getFullYear());
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function dayEndMs(stamp: string): number {
  const [y, m, d] = stamp.split('-').map(Number);
  return new Date(y ?? 0, (m ?? 1) - 1, (d ?? 1) + 1).getTime();
}

type LogFileEntry = Readonly<{
  name: string;
  fullPath: string;
  size: number;
  mtimeMs: number;
  dayStamp: string | null;
  part: number;
}>;

function listLogFiles(dir: string): LogFileEntry[] {
  if (!existsSync(dir)) return [];
  const entries: LogFileEntry[] = [];
  for (const name of readdirSync(dir)) {
    const daily = DAILY_LOG_RE.exec(name);
    if (daily === null && !LEGACY_LOG_RE.test(name)) continue;
    const fullPath = join(dir, name);
    try {
      const st = statSync(fullPath);
      if (!st.isFile()) continue;
      entries.push({
        name,
        fullPath,
        size: st.size,
        mtimeMs: st.mtimeMs,
        dayStamp: daily?.[1] ?? null,
        part: daily?.[2] !== undefined ? Number(daily[2]) : 1,
      });
    } catch {
      continue;
    }
  }
  return entries;
}

function tryUnlink(filePath: string): boolean {
  try {
    unlinkSync(filePath);
    return true;
  } catch {
    return false;
  }
}

function pruneLogs(dir: string, now: Date, retentionDays: number, maxTotalBytes: number): void {
  const today = localDateStamp(now);
  const cutoffMs = now.getTime() - retentionDays * 86_400_000;
  const kept: LogFileEntry[] = [];
  for (const entry of listLogFiles(dir)) {
    const refMs = entry.dayStamp !== null ? dayEndMs(entry.dayStamp) : entry.mtimeMs;
    if (entry.dayStamp !== today && refMs < cutoffMs && tryUnlink(entry.fullPath)) continue;
    kept.push(entry);
  }
  kept.sort((a, b) => a.mtimeMs - b.mtimeMs || a.name.localeCompare(b.name));
  let totalBytes = kept.reduce((sum, item) => sum + item.size, 0);
  for (const entry of kept) {
    if (totalBytes <= maxTotalBytes) break;
    if (entry.dayStamp === today) continue;
    if (tryUnlink(entry.fullPath)) totalBytes -= entry.size;
  }
}

function formatDailyFile(dir: string, stamp: string, part: number): string {
  return join(dir, part <= 1 ? `wordie-${stamp}.jsonl` : `wordie-${stamp}.${String(part)}.jsonl`);
}

function selectActiveFile(
  dir: string,
  stamp: string,
  lineBytes: number,
  maxFileBytes: number,
): string {
  const todayParts = listLogFiles(dir)
    .filter((entry) => entry.dayStamp === stamp)
    .sort((a, b) => b.part - a.part);
  const latest = todayParts[0];
  if (latest === undefined) return formatDailyFile(dir, stamp, 1);
  if (latest.size + lineBytes <= maxFileBytes) return latest.fullPath;
  return formatDailyFile(dir, stamp, latest.part + 1);
}

function writeRecord(
  dir: string,
  record: Record<string, unknown>,
  now: Date,
  maxFileBytes: number,
): void {
  const line = JSON.stringify(record) + '\n';
  const target = selectActiveFile(dir, localDateStamp(now), Buffer.byteLength(line), maxFileBytes);
  appendFileSync(target, line, { mode: 0o600 });
}

export function getLogsSummary(dir: string, retentionDays = LOG_RETENTION_DAYS): AppLogsSummary {
  try {
    const files = listLogFiles(dir);
    return {
      fileCount: files.length,
      totalBytes: files.reduce((sum, item) => sum + item.size, 0),
      retentionDays,
    };
  } catch {
    return { fileCount: 0, totalBytes: 0, retentionDays };
  }
}

function runtimeVersion(key: 'electron' | 'chrome' | 'node', fallback: string): string {
  const versions = process.versions as Readonly<Record<string, string | undefined>>;
  return versions[key] ?? fallback;
}

export function startDiagnostics(dir: string, options: DiagnosticsOptions): void {
  const maxFileBytes = options.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES;
  const maxTotalBytes = options.maxTotalBytes ?? DEFAULT_MAX_TOTAL_BYTES;
  const retentionDays = options.retentionDays ?? LOG_RETENTION_DAYS;
  const now = options.now ?? (() => new Date());
  const sid = randomBytes(4).toString('hex');

  const write = (level: LogLevel, scope: string, message: string, context?: LogContext): void => {
    if (level === 'debug') return;
    try {
      const current = now();
      const record: Record<string, unknown> = {
        ts: current.toISOString(),
        level,
        sid,
        scope,
        event: DIAGNOSTIC_EVENTS.has(message) ? message : 'Diagnostic',
        ...sanitizeFields(context),
      };
      writeRecord(dir, record, current, maxFileBytes);
    } catch {
      setLogSink(undefined);
      options.onFailure();
    }
  };

  setLogSink(undefined);
  try {
    mkdirSync(dir, { recursive: true });
    pruneLogs(dir, now(), retentionDays, maxTotalBytes);
    const bootTime = now();
    writeRecord(
      dir,
      {
        ts: bootTime.toISOString(),
        level: 'info',
        sid,
        scope: 'main',
        event: 'App started',
        appVersion: options.appVersion,
        platform: process.platform,
        arch: process.arch,
        electron: runtimeVersion('electron', 'node'),
        isPackaged: options.isPackaged === true,
        pid: process.pid,
      },
      bootTime,
      maxFileBytes,
    );
  } catch {
    options.onFailure();
    return;
  }
  setLogSink(write);
}

export async function openLogs(
  dir: string,
  openPath: (path: string) => Promise<string>,
): Promise<Result<{ opened: true }>> {
  const failure = err({
    code: 'FS_ARCHIVE_ERROR',
    action: 'read',
    message: 'Could not open the local logs folder.',
  } as const);
  try {
    mkdirSync(dir, { recursive: true });
    return (await openPath(dir)) === '' ? ok({ opened: true }) : failure;
  } catch {
    return failure;
  }
}
