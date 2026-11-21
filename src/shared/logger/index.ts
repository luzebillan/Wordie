export type LogLevel = 'debug' | 'info' | 'warn' | 'error';
export type LogContext = Readonly<Record<string, unknown>>;
export type Logger = Readonly<Record<LogLevel, (message: string, context?: LogContext) => void>>;

export function createLogger(scope: string): Logger {
  const emit = (level: LogLevel) => (message: string, context?: LogContext) => {
    const base = { ts: new Date().toISOString(), level, scope, message };
    console[level](context !== undefined ? { ...base, context } : base);
  };
  return { debug: emit('debug'), info: emit('info'), warn: emit('warn'), error: emit('error') };
}

export const logger: Logger = createLogger('wordie');
