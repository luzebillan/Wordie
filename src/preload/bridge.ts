import type {
  IpcChannel,
  IpcChannelMap,
  RevisionClozeEvent,
  UpdaterEvent,
  WindowMaximizedEvent,
  WordieApi,
} from '../shared/contracts/ipc';
import { err, type Result } from '../shared/contracts/result';

export type IpcRendererLike = Readonly<{
  invoke: (channel: string, ...args: unknown[]) => Promise<unknown>;
  on: (channel: string, listener: (event: unknown, payload: unknown) => void) => void;
  removeListener: (channel: string, listener: (event: unknown, payload: unknown) => void) => void;
}>;

const ALLOWED_CHANNEL_MAP: Readonly<Record<IpcChannel, true>> = {
  'get-cards': true,
  'query-library-cards': true,
  'get-card': true,
  'create-card': true,
  'update-card': true,
  'delete-cards': true,
  'reset-cards-progress': true,
  'search-cards': true,
  'find-similar-cards': true,
  'match-draft': true,
  'refine-draft-matches': true,
  'get-random-cards': true,
  'increment-card-counter': true,
  'upload-local-image': true,
  'download-image': true,
  'get-due-cards': true,
  'review-card': true,
  'undo-review': true,
  'sync-revision-prefetch': true,
  'get-dashboard-stats': true,
  'generate-expression': true,
  'generate-daily-word': true,
  'generate-glossary': true,
  'generate-ready-version': true,
  'generate-revision-cloze': true,
  'practice-essentials': true,
  'practice-ai-version': true,
  'practice-rewrite': true,
  'probe-rewrite-card': true,
  'get-settings': true,
  'save-settings': true,
  'validate-sketch-engine': true,
  'validate-ai-api': true,
  'list-ai-models': true,
  'check-ai-balance': true,
  'get-taxonomy-counts': true,
  'upsert-taxonomy-field': true,
  'delete-taxonomy-field': true,
  'reorder-taxonomy-fields': true,
  'migrate-glossary-domain': true,
  'migrate-glossary-field': true,
  'get-orphaned-glossary-tags': true,
  'batch-migrate-glossary-tags': true,
  'restore-default-taxonomy': true,
  'export-data': true,
  'import-data': true,
  'pick-file': true,
  'get-startup-upgrade-status': true,
  'retry-startup-upgrade': true,
  'clear-data': true,
  'window-control': true,
  'updater-control': true,
  ping: true,
};

const ALLOWED_CHANNELS: ReadonlySet<unknown> = new Set(Object.keys(ALLOWED_CHANNEL_MAP));

type PushEventMap = Readonly<{
  'window-maximized': WindowMaximizedEvent;
  'updater-event': UpdaterEvent;
  'revision-cloze-event': RevisionClozeEvent;
}>;

function subscribe<K extends keyof PushEventMap>(
  renderer: IpcRendererLike,
  channel: K,
  listener: (event: PushEventMap[K]) => void,
): () => void {
  const wrapped = (_event: unknown, payload: unknown): void => {
    listener(payload as PushEventMap[K]);
  };
  renderer.on(channel, wrapped);
  return () => {
    renderer.removeListener(channel, wrapped);
  };
}

export function createWordieApi(
  renderer: IpcRendererLike,
  getPathForFile?: (file: File) => string,
): WordieApi {
  const invoke: WordieApi['invoke'] = <C extends IpcChannel>(
    channel: C,
    ...args: [undefined] extends [IpcChannelMap[C]['req']] ? [] : [payload: IpcChannelMap[C]['req']]
  ): Promise<Result<IpcChannelMap[C]['res']>> => {
    if (!ALLOWED_CHANNELS.has(channel)) {
      const message = `IPC channel is not allowlisted: ${channel}`;
      return Promise.resolve(
        err({ code: 'VALIDATION_ERROR', issues: [{ path: 'channel', message }], message }),
      );
    }
    return renderer.invoke(channel, ...args) as Promise<Result<IpcChannelMap[C]['res']>>;
  };

  return Object.freeze({
    invoke,
    onWindowMaximized: (listener: (event: WindowMaximizedEvent) => void) =>
      subscribe(renderer, 'window-maximized', listener),
    onUpdaterEvent: (listener: (event: UpdaterEvent) => void) =>
      subscribe(renderer, 'updater-event', listener),
    onRevisionClozeEvent: (listener: (event: RevisionClozeEvent) => void) =>
      subscribe(renderer, 'revision-cloze-event', listener),
    ...(getPathForFile !== undefined ? { getPathForFile } : {}),
  });
}
