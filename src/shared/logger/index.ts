import type { DomainError } from '../contracts/errors';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';
export type LogContext = Readonly<Record<string, unknown>>;
export type Logger = Readonly<Record<LogLevel, (message: string, context?: LogContext) => void>>;

type Sink = (level: LogLevel, scope: string, message: string, context?: LogContext) => void;
let sink: Sink | undefined;

export function setLogSink(next: Sink | undefined): void {
  sink = next;
}

export function createLogger(scope: string): Logger {
  const emit = (level: LogLevel) => (message: string, context?: LogContext) => {
    const base = { ts: new Date().toISOString(), level, scope, message };
    sink?.(level, scope, message, context);
    const safe = context && 'cause' in context ? { ...context, cause: undefined } : context;
    console[level](safe !== undefined ? { ...base, context: safe } : base);
  };
  return { debug: emit('debug'), info: emit('info'), warn: emit('warn'), error: emit('error') };
}

export const logger: Logger = createLogger('wordie');

function definedFields(fields: Record<string, unknown>): LogContext {
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined));
}

// Project errors onto diagnostics without including messages, payloads or endpoints.
export function failureFields(error: DomainError): LogContext {
  const { code } = error;
  switch (error.code) {
    case 'DB_ERROR':
      return definedFields({ code, action: error.action, sqliteCode: error.sqliteCode });
    case 'FS_ARCHIVE_ERROR':
      return { code, action: error.action };
    case 'LLM_UNCONFIGURED':
      return { code, missing: error.missing };
    case 'LLM_UNREACHABLE':
      return definedFields({
        code,
        statusCode: error.statusCode,
        failure: error.failure,
        stage: error.stage,
      });
    case 'LLM_SCHEMA_INVALID':
      return { code, stage: error.promptId, attempt: error.attempts };
    case 'EXTERNAL_API_ERROR':
      return definedFields({
        code,
        stage: error.service,
        statusCode: error.statusCode,
        failure: error.timedOut === true ? 'timeout' : undefined,
        reason: error.sketchReason,
      });
    case 'UPDATER_ERROR':
      return { code, stage: error.stage };
    case 'CONFLICT_ERROR':
      return { code, reason: error.reason };
    case 'NOT_FOUND':
      return { code, entity: error.entity };
    default:
      return { code };
  }
}
