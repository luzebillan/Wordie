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

// Project errors onto diagnostics without including messages, payloads or endpoints.
export function failureFields(error: DomainError): LogContext {
  const { code } = error;
  switch (error.code) {
    case 'LLM_UNREACHABLE':
      return {
        code,
        statusCode: error.statusCode,
        failure: error.failure,
        ...(error.stage && { stage: error.stage }),
      };
    case 'LLM_SCHEMA_INVALID':
      return { code, stage: error.promptId };
    case 'EXTERNAL_API_ERROR':
      return {
        code,
        stage: error.service,
        statusCode: error.statusCode,
        ...(error.timedOut === true && { failure: 'timeout' }),
      };
    case 'UPDATER_ERROR':
      return { code, stage: error.stage };
    default:
      return { code };
  }
}
