import { z } from 'zod';
import type { IpcChannel, IpcChannelMap, WordieApi } from '../../../shared/contracts/ipc';
import { err, type Result } from '../../../shared/contracts/result';
import { createLogger } from '../../../shared/logger/index';

export type IpcClient = WordieApi;

type WordieApiHost = Readonly<{ wordieApi?: WordieApi }>;

const logger = createLogger('renderer/ipc-client');

const domainErrorCodeSchema = z.enum([
  'VALIDATION_ERROR',
  'NOT_FOUND',
  'CONFLICT_ERROR',
  'DB_ERROR',
  'EMBEDDER_ERROR',
  'LLM_UNCONFIGURED',
  'LLM_UNREACHABLE',
  'LLM_SCHEMA_INVALID',
  'EXTERNAL_API_ERROR',
  'FS_ARCHIVE_ERROR',
  'UPDATER_ERROR',
]);

const degradedReasonSchema = z.enum([
  'sketch_unconfigured',
  'sketch_no_match',
  'sketch_unavailable',
  'sketch_quota',
  'sketch_timeout',
  'sketch_custom_prompt',
  'semantic_matches_unavailable',
  'refinement_unavailable',
  'intent_extraction_empty',
  'embedder_unavailable',
]);

const okEnvelopeSchema = z.object({
  ok: z.literal(true),
  value: z.unknown(),
  degraded: z.array(degradedReasonSchema).optional(),
});

const errEnvelopeSchema = z.object({
  ok: z.literal(false),
  error: z.object({
    code: domainErrorCodeSchema,
    message: z.string().min(1),
  }),
});

const ipcError = (channel: string, message: string): Result<never> =>
  err({ code: 'VALIDATION_ERROR', issues: [{ path: channel, message }], message });

function validateResultEnvelope<T>(channel: IpcChannel, raw: unknown): Result<T> {
  if (typeof raw === 'object' && raw !== null && 'value' in raw) {
    const okParsed = okEnvelopeSchema.safeParse(raw);
    if (okParsed.success) {
      if (okParsed.data.degraded !== undefined && okParsed.data.degraded.length > 0) {
        logger.warn('IPC channel returned degraded result', {
          channel,
          degraded: okParsed.data.degraded,
        });
      }
      return raw as Result<T>;
    }
  }
  const errParsed = errEnvelopeSchema.safeParse(raw);
  if (errParsed.success) return raw as Result<T>;
  const message = `Malformed IPC result envelope for channel ${channel}`;
  logger.error(message, { channel });
  return ipcError(channel, message);
}

export function getWordieApi(host?: WordieApiHost): WordieApi | undefined {
  const target = host ?? (globalThis as WordieApiHost);
  return target.wordieApi;
}

export function createIpcClient(...initArgs: [] | [api: WordieApi | undefined]): IpcClient {
  const api = initArgs.length === 0 ? getWordieApi() : initArgs[0];

  const invoke: WordieApi['invoke'] = async <C extends IpcChannel>(
    channel: C,
    ...args: [undefined] extends [IpcChannelMap[C]['req']] ? [] : [payload: IpcChannelMap[C]['req']]
  ): Promise<Result<IpcChannelMap[C]['res']>> => {
    if (api === undefined) {
      const message = `Wordie preload bridge is unavailable for channel ${channel}`;
      logger.error(message, { channel });
      return ipcError(channel, message);
    }
    try {
      const raw: unknown = await api.invoke(channel, ...args);
      return validateResultEnvelope<IpcChannelMap[C]['res']>(channel, raw);
    } catch (cause: unknown) {
      const detail = cause instanceof Error ? cause.message : String(cause);
      const message = `IPC invoke failed for channel ${channel}: ${detail}`;
      logger.error(message, { channel, detail });
      return ipcError(channel, message);
    }
  };

  const noopUnsub = (eventName: string): (() => void) => {
    logger.warn('Wordie preload bridge is unavailable for push subscription', { eventName });
    return () => undefined;
  };

  const getPathForFile = api?.getPathForFile;
  return Object.freeze({
    invoke,
    onWindowMaximized: (listener) =>
      api !== undefined ? api.onWindowMaximized(listener) : noopUnsub('window-maximized'),
    onUpdaterEvent: (listener) =>
      api !== undefined ? api.onUpdaterEvent(listener) : noopUnsub('updater-event'),
    onRevisionClozeEvent: (listener) =>
      api !== undefined ? api.onRevisionClozeEvent(listener) : noopUnsub('revision-cloze-event'),
    ...(getPathForFile !== undefined
      ? {
          getPathForFile: (file: File): string => {
            let resolved = '';
            try {
              resolved = getPathForFile(file);
            } catch (cause: unknown) {
              const detail = cause instanceof Error ? cause.message : String(cause);
              logger.warn('Failed to resolve dropped file path', { detail });
            }
            return resolved;
          },
        }
      : {}),
  });
}
