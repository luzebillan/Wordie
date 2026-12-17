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
    console[level](context !== undefined ? { ...base, context } : base);
  };
  return { debug: emit('debug'), info: emit('info'), warn: emit('warn'), error: emit('error') };
}

export const logger: Logger = createLogger('wordie');
