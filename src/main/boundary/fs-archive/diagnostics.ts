import { appendFileSync, existsSync, mkdirSync, renameSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { err, ok, type Result } from '../../../shared/contracts/result';
import { setLogSink, type LogContext, type LogLevel } from '../../../shared/logger';

const events = new Set([
  'Starting Wordie',
  'Main process initialized',
  'Shutting down',
  'Renderer exited',
  'Failed to open SQLite database on startup',
  'Failed to close database during shutdown',
  'Failed to seed default taxonomy on startup',
  'Uncaught exception',
  'Startup update check skipped',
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
  'SQLite boundary error',
  'Database row mapping failed',
  'Backup archive error',
  'Image filesystem error',
  'File picker dialog failed',
  'LLM HTTP request failed',
  'Rewrite request timed out',
  'LLM endpoint returned non-2xx HTTP status',
  'External HTTP failed',
]);
const actions = new Set([
  'get-version',
  'check',
  'start-download',
  'cancel-download',
  'quit-and-install',
]);
const stages = new Set(['check', 'download', 'install', 'rewrite-pass-a', 'rewrite-pass-b']);
function rewriteFields({ stage, model, elapsedMs, timeoutMs }: LogContext) {
  if (stage !== 'rewrite-pass-a' && stage !== 'rewrite-pass-b') return {};
  return {
    model:
      typeof model === 'string' &&
      /^[\p{L}\d._()[\]:/-]{1,96}$/u.test(model) &&
      !/^(sk-|bo-|bearer)/i.test(model)
        ? model
        : undefined,
    elapsedMs: typeof elapsedMs === 'number' ? elapsedMs : undefined,
    timeoutMs: typeof timeoutMs === 'number' ? timeoutMs : undefined,
  };
}
const knownErrors = new Set(['TypeError', 'RangeError', 'SyntaxError', 'ReferenceError', 'Error']);

function exceptionFields(cause: unknown) {
  if (!(cause instanceof Error)) return {};
  const frames = cause.stack
    ?.split('\n')
    .slice(1)
    .filter((line) => /^\s+at /.test(line))
    .map((line) => /:(\d{1,8}:\d{1,8})\)?$/.exec(line)?.[1])
    .filter(Boolean)
    .slice(0, 5);
  return {
    exception: knownErrors.has(cause.name) ? cause.name : 'Error',
    frames,
  };
}

function allowed(value: unknown, choices: Set<string>) {
  return typeof value === 'string' && choices.has(value) ? value : undefined;
}

function fields(ctx: LogContext = {}) {
  const { channel, code, action, stage, statusCode, updateAvailable, version, startup } = ctx;
  return {
    startup: typeof startup === 'boolean' ? startup : undefined,
    channel: typeof channel === 'string' && /^[a-z-]{1,64}$/.test(channel) ? channel : undefined,
    code: typeof code === 'string' && /^[A-Z_]{1,48}$/.test(code) ? code : undefined,
    action: allowed(action, actions),
    stage: allowed(stage, stages),
    ...rewriteFields(ctx),
    statusCode: typeof statusCode === 'number' ? statusCode : undefined,
    updateAvailable: typeof updateAvailable === 'boolean' ? updateAvailable : undefined,
    version:
      typeof version === 'string' && /^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(version)
        ? version
        : undefined,
    reason: allowed(
      ctx['reason'],
      new Set(['crashed', 'killed', 'oom', 'launch-failed', 'abnormal-exit', 'integrity-failure']),
    ),
    ...exceptionFields(ctx['cause']),
  };
}

function append(dir: string, line: string, limit: number): void {
  const file = (i: number) => join(dir, i === 0 ? 'wordie.log' : `wordie.${String(i)}.log`);
  if (existsSync(file(0)) && statSync(file(0)).size + Buffer.byteLength(line) > limit) {
    for (let i = 3; i >= 0; i--) {
      if (existsSync(file(i))) renameSync(file(i), file(i + 1));
    }
  }
  appendFileSync(file(0), line, { mode: 0o600 });
}

export function startDiagnostics(
  dir: string,
  appVersion: string,
  warn: () => void,
  limit = 2_000_000,
): void {
  const write = (level: LogLevel, scope: string, message: string, context?: LogContext) => {
    if (level === 'debug') return;
    try {
      const event = events.has(message) ? message : 'Diagnostic';
      const record = {
        ts: new Date().toISOString(),
        appVersion,
        platform: process.platform,
        pid: process.pid,
        level,
        scope,
        event,
        ...fields(context),
      };
      append(dir, JSON.stringify(record) + '\n', limit);
    } catch {
      setLogSink(undefined);
      warn();
    }
  };
  setLogSink(undefined);
  try {
    mkdirSync(dir, { recursive: true });
  } catch {
    warn();
    return;
  }
  setLogSink(write);
  write('info', 'main', 'Starting Wordie');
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
    return (await openPath(dir)) === '' ? ok({ opened: true }) : failure;
  } catch {
    return failure;
  }
}
