import type {
  AppInfo,
  AppLogsSummary,
  IpcChannel,
  RevisionClozeEvent,
  UpdaterEvent,
} from '../../../shared/contracts/ipc';
import { err, ok, type Result } from '../../../shared/contracts/result';
import { createLogger, failureFields } from '../../../shared/logger/index';
import type { CardServiceOptions, EmbedTextFn } from '../../services/card-service';
import { resetRevisionState, type RevisionServiceOptions } from '../../services/revision-service';
import type { EmbedBatchFn, RewriteServiceOptions } from '../../services/rewrite-service';
import type { EmbedQueryFn, SearchServiceOptions } from '../../services/search-service';
import type { SettingsServiceOptions } from '../../services/settings-service';
import type { DbHandle } from '../db/connection';
import { LATEST_DATA_VERSION } from '../db/migrations';
import {
  EMBEDDER_MODEL_ID,
  embedBatch as defaultEmbedBatch,
  type EmbedderOptions,
} from '../embedder';
import { LOG_RETENTION_DAYS } from '../fs-archive/diagnostics';
import { resetUpdaterState, type UpdaterDriver, type UpdaterOptions } from '../updater';
import type { FilePickerFn } from './file-picker';
import { buildHandlerMap, type HandlerContext, type WindowControlTarget } from './handlers';
import { IPC_CHANNELS, parseChannelPayload } from './schemas';

export { IPC_CHANNELS };
export type { FilePickerFn, WindowControlTarget };

export const PUSH_CHANNELS = {
  windowMaximized: 'window-maximized',
  updaterEvent: 'updater-event',
  revisionClozeEvent: 'revision-cloze-event',
} as const;

export type PushChannelName = (typeof PUSH_CHANNELS)[keyof typeof PUSH_CHANNELS];

export type IpcHandlerDeps = Readonly<{
  db: DbHandle;
  imagesDir: string;
  defaultBackupDir: string;
  openLogs: () => Promise<Result<{ opened: true }>>;
  getLogsSummary?: () => AppLogsSummary;
  getAppInfo?: () => Promise<Result<AppInfo>>;
  windowControl: WindowControlTarget;
  filePicker?: FilePickerFn;
  appVersion?: string;
  isPackaged?: boolean;
  updater?: UpdaterDriver;
  sendEvent: (channel: PushChannelName, payload: unknown) => void;
  embedBatch?: EmbedBatchFn;
  embedder?: EmbedderOptions;
  promptsDir?: string;
  timeoutMs?: number;
}>;

type IpcMainLike = Readonly<{
  handle: (
    channel: string,
    listener: (event: unknown, payload: unknown) => Promise<unknown>,
  ) => void;
  removeHandler: (channel: string) => void;
}>;

const logger = createLogger('boundary/ipc-handlers');

const makeEmbedText =
  (batchFn: EmbedBatchFn): EmbedTextFn =>
  async (text) => {
    const res = await batchFn([text]);
    if (!res.ok) return res;
    const first = res.value[0];
    return first !== undefined
      ? ok(first)
      : err({
          code: 'EMBEDDER_ERROR',
          modelId: EMBEDDER_MODEL_ID,
          cause: 'empty_batch',
          message: 'Embedder returned empty batch for single text',
        });
  };

const makeEmbedQuery =
  (embedText: EmbedTextFn): EmbedQueryFn =>
  async (text) => {
    const res = await embedText(text);
    if (res.ok) return res;
    return res.error.code === 'EMBEDDER_ERROR' ? ok(null, ['embedder_unavailable']) : res;
  };

function buildOptions(
  deps: IpcHandlerDeps,
  batchFn: EmbedBatchFn,
  onEvent: (event: RevisionClozeEvent) => void,
) {
  const embedText = deps.embedBatch !== undefined ? makeEmbedText(batchFn) : undefined;
  const embedQuery = embedText !== undefined ? makeEmbedQuery(embedText) : undefined;
  const shared: SettingsServiceOptions = {
    ...(deps.promptsDir !== undefined ? { promptsDir: deps.promptsDir } : {}),
    ...(deps.timeoutMs !== undefined ? { timeoutMs: deps.timeoutMs } : {}),
  };
  const embOpt = deps.embedder !== undefined ? { embedder: deps.embedder } : {};
  const cardOptions: CardServiceOptions = {
    ...shared,
    ...embOpt,
    ...(embedText !== undefined ? { embedText } : {}),
  };
  const searchOptions: SearchServiceOptions = {
    ...embOpt,
    ...(embedQuery !== undefined ? { embedQuery } : {}),
  };
  const revisionOptions: RevisionServiceOptions = {
    onEvent,
    ...(deps.promptsDir !== undefined ? { promptsDir: deps.promptsDir } : {}),
    ...(deps.timeoutMs !== undefined ? { clozeTimeoutMs: deps.timeoutMs } : {}),
  };
  const rewriteOptions: RewriteServiceOptions = {
    ...shared,
    ...embOpt,
    ...(deps.embedBatch !== undefined ? { embedBatch: deps.embedBatch } : {}),
  };
  return { cardOptions, searchOptions, revisionOptions, rewriteOptions, settingsOptions: shared };
}

async function dispatchChannel(
  channel: IpcChannel,
  rawPayload: unknown,
  handler: (payload: never) => Promise<Result<unknown>>,
): Promise<Result<unknown>> {
  const started = performance.now();
  let stage = 'validation';
  const timing = () => ({ channel, stage, elapsedMs: Math.round(performance.now() - started) });
  try {
    const parsed = parseChannelPayload(channel, rawPayload);
    if (!parsed.ok) {
      logger.warn('IPC payload validation failed', { ...timing(), code: parsed.error.code });
      return parsed;
    }
    stage = 'handler';
    const result = await handler(parsed.value as never);
    if (!result.ok)
      logger.warn('IPC request failed', { ...timing(), ...failureFields(result.error) });
    else if ((result.degraded?.length ?? 0) > 0)
      logger.warn('IPC request degraded', { ...timing(), degraded: result.degraded });
    return result;
  } catch (cause: unknown) {
    logger.error('Unhandled IPC exception', { ...timing(), cause });
    const publicMsg = `Unexpected internal error in IPC channel ${channel}`;
    return err({
      code: 'VALIDATION_ERROR',
      issues: [{ path: channel, message: 'Internal IPC handler error' }],
      message: publicMsg,
    });
  }
}

export function registerIpcHandlers(ipcMain: IpcMainLike, deps: IpcHandlerDeps): () => void {
  let disposed = false;
  let usedDefaultUpdater = false;
  const emit = (channel: PushChannelName, payload: unknown): void => {
    if (!disposed) deps.sendEvent(channel, payload);
  };
  const onUpdaterEvent = (event: UpdaterEvent): void => {
    emit(PUSH_CHANNELS.updaterEvent, event);
  };
  const updaterUnsub = deps.updater?.onEvent?.(onUpdaterEvent);
  const updaterOptions = (): UpdaterOptions => {
    if (deps.updater !== undefined) {
      return updaterUnsub !== undefined
        ? { driver: deps.updater }
        : { driver: deps.updater, onEvent: onUpdaterEvent };
    }
    usedDefaultUpdater = true;
    return { onEvent: onUpdaterEvent };
  };
  const embedBatch: EmbedBatchFn =
    deps.embedBatch ?? ((texts) => defaultEmbedBatch(texts, deps.embedder));
  const defaultAppInfo = (): Promise<Result<AppInfo>> => {
    const logs = deps.getLogsSummary?.() ?? {
      fileCount: 0,
      totalBytes: 0,
      retentionDays: LOG_RETENTION_DAYS,
    };
    const versions = process.versions as Readonly<Record<string, string | undefined>>;
    return Promise.resolve(
      ok({
        appVersion: deps.appVersion ?? deps.updater?.currentVersion ?? '0.0.0',
        isPackaged: deps.isPackaged === true,
        platform: process.platform,
        arch: process.arch,
        versions: {
          electron: versions['electron'] ?? '—',
          chrome: versions['chrome'] ?? '—',
          node: versions['node'] ?? '—',
        },
        dataVersion: LATEST_DATA_VERSION,
        embedderModel: deps.embedder?.modelId ?? EMBEDDER_MODEL_ID,
        logs,
      }),
    );
  };
  const ctx: HandlerContext = {
    db: deps.db,
    imagesDir: deps.imagesDir,
    defaultBackupDir: deps.defaultBackupDir,
    openLogs: deps.openLogs,
    getAppInfo: deps.getAppInfo ?? defaultAppInfo,
    windowControl: deps.windowControl,
    ...(deps.filePicker !== undefined ? { filePicker: deps.filePicker } : {}),
    ...(deps.appVersion !== undefined ? { appVersion: deps.appVersion } : {}),
    updaterOptions,
    onWindowMaximized: (isMaximized) => {
      emit(PUSH_CHANNELS.windowMaximized, { isMaximized });
    },
    ...buildOptions(deps, embedBatch, (event) => {
      emit(PUSH_CHANNELS.revisionClozeEvent, event);
    }),
  };
  const handlers = buildHandlerMap(ctx);
  for (const ch of IPC_CHANNELS) {
    const fn = handlers[ch] as (payload: never) => Promise<Result<unknown>>;
    ipcMain.handle(ch, (_event, payload) => dispatchChannel(ch, payload, fn));
  }
  return () => {
    if (disposed) return;
    disposed = true;
    resetRevisionState();
    for (const ch of IPC_CHANNELS) ipcMain.removeHandler(ch);
    updaterUnsub?.();
    if (usedDefaultUpdater) resetUpdaterState();
  };
}
