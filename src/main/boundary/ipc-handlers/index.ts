import type { IpcChannel, RevisionClozeEvent, UpdaterEvent } from '../../../shared/contracts/ipc';
import { err, ok, type Result } from '../../../shared/contracts/result';
import { createLogger } from '../../../shared/logger/index';
import type { CardServiceOptions, EmbedTextFn } from '../../services/card-service';
import type { RevisionServiceOptions } from '../../services/revision-service';
import type { EmbedBatchFn, RewriteServiceOptions } from '../../services/rewrite-service';
import type { EmbedQueryFn, SearchServiceOptions } from '../../services/search-service';
import type { SettingsServiceOptions } from '../../services/settings-service';
import type { DbHandle } from '../db/connection';
import {
  EMBEDDER_MODEL_ID,
  embedBatch as defaultEmbedBatch,
  type EmbedderOptions,
} from '../embedder';
import { resetUpdaterState, type UpdaterDriver, type UpdaterOptions } from '../updater';
import type { FilePickerFn } from './file-picker';
import {
  buildHandlerMap,
  runWindowControl,
  type HandlerContext,
  type StartupUpgradeBridge,
  type WindowControlTarget,
} from './handlers';
import { IPC_CHANNELS, parseChannelPayload } from './schemas';

export { IPC_CHANNELS };
export type { FilePickerFn, StartupUpgradeBridge, WindowControlTarget };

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
  windowControl: WindowControlTarget;
  filePicker?: FilePickerFn;
  startupUpgrade?: StartupUpgradeBridge;
  appVersion?: string;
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
  const parsed = parseChannelPayload(channel, rawPayload);
  if (!parsed.ok) {
    logger.warn('IPC payload validation failed', { channel, error: parsed.error });
    return parsed;
  }
  try {
    return await handler(parsed.value as never);
  } catch (cause: unknown) {
    const detail = cause instanceof Error ? cause.message : String(cause);
    logger.error(`Unhandled error in IPC channel ${channel}`, { channel, detail });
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
  const ctx: HandlerContext = {
    db: deps.db,
    imagesDir: deps.imagesDir,
    defaultBackupDir: deps.defaultBackupDir,
    windowControl: deps.windowControl,
    ...(deps.filePicker !== undefined ? { filePicker: deps.filePicker } : {}),
    ...(deps.startupUpgrade !== undefined ? { startupUpgrade: deps.startupUpgrade } : {}),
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
    for (const ch of IPC_CHANNELS) ipcMain.removeHandler(ch);
    updaterUnsub?.();
    if (usedDefaultUpdater) resetUpdaterState();
  };
}

export type StartupUpgradeIpcDeps = Readonly<{
  windowControl: WindowControlTarget;
  sendEvent: (channel: PushChannelName, payload: unknown) => void;
  startupUpgrade: StartupUpgradeBridge;
}>;

export function registerStartupUpgradeHandlers(
  ipcMain: IpcMainLike,
  deps: StartupUpgradeIpcDeps,
): () => void {
  let disposed = false;
  const winCtx = {
    windowControl: deps.windowControl,
    onWindowMaximized: (isMaximized: boolean): void => {
      if (!disposed) deps.sendEvent(PUSH_CHANNELS.windowMaximized, { isMaximized });
    },
  };
  const startupMap = {
    ping: () => Promise.resolve(ok('pong' as const)),
    'window-control': (
      p: Readonly<{ action: 'minimize' | 'toggle-maximize' | 'close' | 'is-maximized' }>,
    ) => Promise.resolve(runWindowControl(winCtx, p.action)),
    'get-startup-upgrade-status': () => Promise.resolve(ok(deps.startupUpgrade.getStatus())),
    'retry-startup-upgrade': () => Promise.resolve(ok(deps.startupUpgrade.retry())),
  } as const;
  const channels = Object.keys(startupMap) as Array<keyof typeof startupMap>;
  for (const ch of channels) {
    const fn = startupMap[ch] as (payload: never) => Promise<Result<unknown>>;
    ipcMain.handle(ch, (_event, payload) => dispatchChannel(ch, payload, fn));
  }
  return () => {
    if (disposed) return;
    disposed = true;
    for (const ch of channels) ipcMain.removeHandler(ch);
  };
}
