import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  handleUpdaterControl,
  resetUpdaterState,
  type UpdaterAction,
  type UpdaterCancellationToken,
  type UpdaterControlResult,
  type UpdaterDriver,
  type UpdaterOptions,
} from '../../src/main/boundary/updater';
import type { DomainError } from '../../src/shared/contracts/errors';
import type { UpdaterEvent } from '../../src/shared/contracts/ipc';
import type { Result } from '../../src/shared/contracts/result';

type Deferred<T> = Readonly<{ promise: Promise<T>; resolve: (value: T) => void }>;
type Gate = Readonly<{ promise: Promise<void>; open: () => void }>;

afterEach(() => {
  resetUpdaterState();
});

const defer = <T>(): Deferred<T> => {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
};
const mkGate = (): Gate => {
  let open: () => void = () => undefined;
  const promise = new Promise<void>((res) => {
    open = res;
  });
  return { promise, open };
};

const okVal = <T>(res: Result<T>): T => {
  if (!res.ok) throw new Error(`${res.error.code}: ${res.error.message}`);
  return res.value;
};
const errVal = <T>(res: Result<T>): DomainError => {
  if (res.ok) throw new Error('Expected err result');
  return res.error;
};

const makeDriver = (overrides?: Partial<UpdaterDriver>): UpdaterDriver => ({
  currentVersion: '3.0.0',
  autoDownload: false,
  checkForUpdates: () => Promise.resolve({ updateAvailable: false }),
  downloadUpdate: () => Promise.resolve(),
  quitAndInstall: () => undefined,
  ...overrides,
});

const run = (action: UpdaterAction, options?: UpdaterOptions) =>
  handleUpdaterControl({ action }, options);

describe('updater version and check actions (APP-4)', () => {
  it('returns current version on get-version and handles available/unavailable checks', async () => {
    const avail = makeDriver({
      currentVersion: '3.0.0',
      checkForUpdates: () => Promise.resolve({ updateAvailable: true, version: '3.1.0' }),
    });
    const ver: UpdaterControlResult = okVal(await run('get-version', { driver: avail }));
    expect(ver).toStrictEqual({ version: '3.0.0' });
    const found = okVal(await run('check', { driver: avail }));
    expect(found).toStrictEqual({ version: '3.1.0', updateAvailable: true });
    const none = makeDriver({
      currentVersion: '3.0.0',
      checkForUpdates: () => Promise.resolve({ updateAvailable: false }),
    });
    resetUpdaterState();
    const checked = okVal(await run('check', { driver: none }));
    expect(checked).toStrictEqual({ version: '3.0.0', updateAvailable: false });
  });

  it('maps check failures to typed UPDATER_ERROR with stage check', async () => {
    const failing = makeDriver({
      checkForUpdates: () => Promise.reject(new Error('feed unreachable')),
    });
    const error = errVal(await run('check', { driver: failing }));
    expect(error).toMatchObject({ code: 'UPDATER_ERROR', stage: 'check' });
  });
});

describe('updater download, cancellation, and install actions (APP-4)', () => {
  it('cancels an active download via token and maps download failures to UPDATER_ERROR', async () => {
    const started = defer<UpdaterCancellationToken>();
    const finished = mkGate();
    const cancelDriver = makeDriver({
      checkForUpdates: () => Promise.resolve({ updateAvailable: true, version: '3.2.0' }),
      downloadUpdate: (token) => {
        started.resolve(token);
        return finished.promise;
      },
    });
    const opts: UpdaterOptions = { driver: cancelDriver };
    okVal(await run('check', opts));
    const pendingDownload = run('start-download', opts);
    const token = await started.promise;
    const cancelSpy = vi.spyOn(token, 'cancel');
    const cancelled = okVal(await run('cancel-download', opts));
    expect([cancelSpy.mock.calls.length, cancelled.version.length > 0]).toEqual([1, true]);
    finished.open();
    await pendingDownload;
    resetUpdaterState();
    const errDriver = makeDriver({
      downloadUpdate: () => Promise.reject(new Error('checksum mismatch')),
    });
    const dlErr = errVal(await run('start-download', { driver: errDriver }));
    expect(dlErr).toMatchObject({ code: 'UPDATER_ERROR', stage: 'download' });
  });

  it('executes quit-and-install and maps install failures to UPDATER_ERROR stage install', async () => {
    let installed = 0;
    const okDriver = makeDriver({
      quitAndInstall: () => {
        installed += 1;
      },
    });
    const res = okVal(await run('quit-and-install', { driver: okDriver }));
    expect([installed, res.version]).toEqual([1, '3.0.0']);
    const badDriver = makeDriver({
      quitAndInstall: () => {
        throw new Error('installer locked');
      },
    });
    const error = errVal(await run('quit-and-install', { driver: badDriver }));
    expect(error).toMatchObject({ code: 'UPDATER_ERROR', stage: 'install' });
  });
});

describe('updater push events and state reset (APP-4)', () => {
  it('forwards UpdaterEvent notifications and clears active download/listeners on reset', async () => {
    let emit: ((event: UpdaterEvent) => void) | undefined;
    let unsubCalls = 0;
    const started = defer<UpdaterCancellationToken>();
    const finished = mkGate();
    const driver = makeDriver({
      downloadUpdate: (token) => {
        started.resolve(token);
        return finished.promise;
      },
      onEvent: (listener) => {
        emit = listener;
        return () => {
          unsubCalls += 1;
          emit = undefined;
        };
      },
    });
    const received: UpdaterEvent[] = [];
    const opts: UpdaterOptions = {
      driver,
      onEvent: (event) => {
        received.push(event);
      },
    };
    okVal(await run('get-version', opts));
    const evs: readonly UpdaterEvent[] = [
      { type: 'update-available', version: '3.1.0' },
      { type: 'download-progress', percent: 55 },
      { type: 'update-downloaded', version: '3.1.0' },
      {
        type: 'update-error',
        error: { code: 'UPDATER_ERROR', stage: 'download', message: 'disk full' },
      },
    ];
    for (const ev of evs) emit?.(ev);
    expect(received).toStrictEqual(evs);
    const dl = run('start-download', opts);
    const token = await started.promise;
    const cancelSpy = vi.spyOn(token, 'cancel');
    resetUpdaterState();
    const afterResetCalls = cancelSpy.mock.calls.length;
    finished.open();
    await dl;
    okVal(await run('cancel-download', { driver }));
    expect([unsubCalls >= 1, cancelSpy.mock.calls.length]).toEqual([true, afterResetCalls]);
  });
});

it('reports an updater initialization exception with the operation stage', async () => {
  const driver = makeDriver({
    onEvent: () => {
      throw new TypeError('Updater unavailable');
    },
  });
  const result = await run('check', { driver, onEvent: () => undefined });
  expect(errVal(result)).toMatchObject({ code: 'UPDATER_ERROR', stage: 'check' });
});

it('checks through the CommonJS default export available in the packaged ESM main process', async () => {
  const checkForUpdates = vi.fn().mockResolvedValue({ isUpdateAvailable: false });
  const autoUpdater = { currentVersion: { version: '3.6.1' }, autoDownload: true, checkForUpdates };
  vi.doMock('electron-updater', () => ({ default: { autoUpdater, CancellationToken: vi.fn() } }));
  try {
    expect(await run('check', { autoDownload: false })).toMatchObject({
      ok: true,
      value: { version: '3.6.1', updateAvailable: false },
    });
    expect(autoUpdater.autoDownload).toBe(false);
    expect(checkForUpdates).toHaveBeenCalledTimes(1);
  } finally {
    vi.doUnmock('electron-updater');
  }
});
