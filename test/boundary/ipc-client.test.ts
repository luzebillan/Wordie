import { describe, expect, it } from 'vitest';
import { createWordieApi, type IpcRendererLike } from '../../src/preload/bridge';
import {
  createIpcClient,
  getWordieApi,
  type IpcClient,
} from '../../src/renderer/boundary/ipc-client';
import type { DomainError, DomainErrorCode } from '../../src/shared/contracts/errors';
import type {
  IpcChannel,
  RevisionClozeEvent,
  UpdaterEvent,
  WindowMaximizedEvent,
  WordieApi,
} from '../../src/shared/contracts/ipc';
import { err, ok, type Result } from '../../src/shared/contracts/result';

type RawInvoke = (channel: string, ...args: unknown[]) => Promise<Result<unknown>>;
type PushListener = (_event: unknown, payload: unknown) => void;

const DOMAIN_ERROR_CODES: ReadonlySet<DomainErrorCode> = new Set([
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

const LEGACY_AND_UNKNOWN = [
  'ai-rewrite-practice',
  'open-win',
  'get-card-entity',
  'get-card-entities',
  'import-v2-archive',
  'shell-exec',
  '',
] as const;

const rawInvoke = (api: WordieApi, ch: string, ...args: unknown[]): Promise<Result<unknown>> =>
  (api.invoke as unknown as RawInvoke)(ch, ...args);

function createFakeRenderer(
  handler?: (channel: string, args: readonly unknown[]) => Promise<unknown>,
) {
  const invocations: Array<{ channel: string; args: readonly unknown[] }> = [];
  const listeners = new Map<string, Set<PushListener>>();
  const renderer: IpcRendererLike = {
    invoke: (channel, ...args) => {
      invocations.push({ channel, args });
      return handler !== undefined ? handler(channel, args) : Promise.resolve(ok('pong'));
    },
    on: (channel, listener) => {
      const set = listeners.get(channel) ?? new Set<PushListener>();
      set.add(listener);
      listeners.set(channel, set);
    },
    removeListener: (channel, listener) => {
      listeners.get(channel)?.delete(listener);
    },
  };
  const emit = (channel: string, payload: unknown): void => {
    for (const listener of listeners.get(channel) ?? []) listener({}, payload);
  };
  const listenerCount = (channel: string): number => listeners.get(channel)?.size ?? 0;
  return { renderer, invocations, emit, listenerCount };
}

describe('preload bridge createWordieApi invoke allowlist', () => {
  it('forwards allowlisted channels with and without payloads and preserves Results', async () => {
    const degradedRes = ok([], ['embedder_unavailable']);
    const notFoundErr: DomainError = {
      code: 'NOT_FOUND',
      entity: 'card',
      id: 99,
      message: 'Card 99 not found',
    };
    const fake = createFakeRenderer((ch) => {
      if (ch === 'ping') return Promise.resolve(ok('pong'));
      if (ch === 'find-similar-cards') return Promise.resolve(degradedRes);
      if (ch === 'get-card') return Promise.resolve(err(notFoundErr));
      return Promise.resolve(ok({ cleared: true }));
    });
    const api = createWordieApi(fake.renderer);
    expect(await api.invoke('ping')).toStrictEqual(ok('pong'));
    expect(await api.invoke('find-similar-cards', { text: 'ocean breeze' })).toStrictEqual(
      degradedRes,
    );
    expect(await api.invoke('get-card', { id: 99 })).toStrictEqual(err(notFoundErr));
    expect(await api.invoke('clear-data', { confirm: true })).toStrictEqual(ok({ cleared: true }));
    expect(fake.invocations).toStrictEqual([
      { channel: 'ping', args: [] },
      { channel: 'find-similar-cards', args: [{ text: 'ocean breeze' }] },
      { channel: 'get-card', args: [{ id: 99 }] },
      { channel: 'clear-data', args: [{ confirm: true }] },
    ]);
  });

  it('blocks unknown and legacy channels with VALIDATION_ERROR without calling ipcRenderer', async () => {
    const fake = createFakeRenderer();
    const api = createWordieApi(fake.renderer);
    for (const channel of LEGACY_AND_UNKNOWN) {
      const res = await rawInvoke(api, channel, { draft: 'test' });
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.error.code).toBe('VALIDATION_ERROR');
    }
    expect(fake.invocations).toHaveLength(0);
  });
});

describe('preload bridge push event subscriptions', () => {
  it('subscribes and unsubscribes all 3 push event channels cleanly', () => {
    const fake = createFakeRenderer();
    const api = createWordieApi(fake.renderer);
    const winEvs: WindowMaximizedEvent[] = [];
    const updEvs: UpdaterEvent[] = [];
    const clozeEvs: RevisionClozeEvent[] = [];
    const offWin = api.onWindowMaximized((ev) => void winEvs.push(ev));
    const offUpd = api.onUpdaterEvent((ev) => void updEvs.push(ev));
    const offCloze = api.onRevisionClozeEvent((ev) => void clozeEvs.push(ev));
    expect([
      fake.listenerCount('window-maximized'),
      fake.listenerCount('updater-event'),
      fake.listenerCount('revision-cloze-event'),
    ]).toEqual([1, 1, 1]);
    const wEv: WindowMaximizedEvent = { isMaximized: true };
    const uEv: UpdaterEvent = { type: 'update-available', version: '3.1.0' };
    const cEv: RevisionClozeEvent = { type: 'circuit-resumed' };
    fake.emit('window-maximized', wEv);
    fake.emit('updater-event', uEv);
    fake.emit('revision-cloze-event', cEv);
    expect([winEvs, updEvs, clozeEvs]).toStrictEqual([[wEv], [uEv], [cEv]]);
    offWin();
    offUpd();
    offCloze();
    fake.emit('window-maximized', { isMaximized: false });
    fake.emit('updater-event', { type: 'update-downloaded', version: '3.1.0' });
    fake.emit('revision-cloze-event', {
      type: 'entry-updated',
      entry: { cardId: 1, epoch: 0, status: 'pending' },
    });
    expect([winEvs.length, updEvs.length, clozeEvs.length]).toEqual([1, 1, 1]);
    expect([
      fake.listenerCount('window-maximized'),
      fake.listenerCount('updater-event'),
      fake.listenerCount('revision-cloze-event'),
    ]).toEqual([0, 0, 0]);
  });
});

describe('renderer createIpcClient forwarding and getWordieApi', () => {
  it('resolves getWordieApi, forwards degraded ok/err Results, and disposes push listeners', async () => {
    const fake = createFakeRenderer((ch) => {
      if (ch === 'ping') return Promise.resolve(ok('pong'));
      if (ch === 'find-similar-cards') return Promise.resolve(ok([], ['embedder_unavailable']));
      const netErr: DomainError = {
        code: 'LLM_UNREACHABLE',
        endpoint: 'https://bboluo.com/v1/chat/completions',
        statusCode: 503,
        message: 'Service unavailable',
      };
      return Promise.resolve(err(netErr));
    });
    const api = createWordieApi(fake.renderer, (file) => `/resolved/${file.name}`);
    expect([getWordieApi({ wordieApi: api }), getWordieApi({}), getWordieApi()]).toEqual([
      api,
      undefined,
      undefined,
    ]);
    const client: IpcClient = createIpcClient(api);
    const typedClient: WordieApi = client;
    expect(typedClient.getPathForFile?.({ name: 'sample.zip' } as File)).toBe(
      '/resolved/sample.zip',
    );
    const throwingApi = createWordieApi(fake.renderer, () => {
      throw new Error('bridge error');
    });
    expect(createIpcClient(throwingApi).getPathForFile?.({ name: 'x.zip' } as File)).toBe('');
    expect(await typedClient.invoke('ping')).toStrictEqual(ok('pong'));
    const deg = await typedClient.invoke('find-similar-cards', { text: 'early morning walk' });
    expect(deg).toStrictEqual(ok([], ['embedder_unavailable']));
    const fail = await typedClient.invoke('practice-rewrite', { draft: 'Sample text.' });
    expect(fail.ok).toBe(false);
    if (!fail.ok) expect(fail.error.code).toBe('LLM_UNREACHABLE');
    const received: WindowMaximizedEvent[] = [];
    const off = typedClient.onWindowMaximized((ev) => void received.push(ev));
    fake.emit('window-maximized', { isMaximized: true });
    off();
    fake.emit('window-maximized', { isMaximized: false });
    expect([received, fake.listenerCount('window-maximized')]).toStrictEqual([
      [{ isMaximized: true }],
      0,
    ]);
  });
});

describe('renderer createIpcClient error trapping (ADR-0008)', () => {
  it('converts missing wordieApi, rejected bridge calls, and malformed results to DomainError', async () => {
    const missingClient: WordieApi = createIpcClient(undefined);
    const missingRes = await missingClient.invoke('get-cards', {});
    expect(missingRes.ok).toBe(false);
    if (!missingRes.ok) {
      expect([
        DOMAIN_ERROR_CODES.has(missingRes.error.code),
        missingRes.error.message.length > 0,
      ]).toEqual([true, true]);
    }
    const offs = [
      missingClient.onWindowMaximized(() => undefined),
      missingClient.onUpdaterEvent(() => undefined),
      missingClient.onRevisionClozeEvent(() => undefined),
    ];
    expect(() => {
      for (const off of offs) off();
    }).not.toThrow();

    const throwingApi: WordieApi = {
      invoke: ((ch: IpcChannel) =>
        ch === 'ping'
          ? Promise.reject(new Error('IPC channel disconnected'))
          : Promise.resolve(null)) as unknown as WordieApi['invoke'],
      onWindowMaximized: () => () => undefined,
      onUpdaterEvent: () => () => undefined,
      onRevisionClozeEvent: () => () => undefined,
    };
    const safeClient: WordieApi = createIpcClient(throwingApi);
    for (const res of [await safeClient.invoke('ping'), await safeClient.invoke('get-cards', {})]) {
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect([DOMAIN_ERROR_CODES.has(res.error.code), res.error.message.length > 0]).toEqual([
          true,
          true,
        ]);
      }
    }
  });
});
