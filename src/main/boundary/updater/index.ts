import type { AppUpdater } from 'electron-updater';
import type { UpdaterEvent } from '../../../shared/contracts/ipc';
import { err, ok, type Result } from '../../../shared/contracts/result';
import { createLogger } from '../../../shared/logger/index';

export type UpdaterAction =
  'get-version' | 'check' | 'start-download' | 'cancel-download' | 'quit-and-install';
export type UpdaterCancellationToken = Readonly<{ cancel: () => void }>;
export type UpdaterControlResult = Readonly<{ version: string; updateAvailable?: boolean }>;
export type UpdaterDriver = {
  readonly currentVersion: string;
  autoDownload: boolean;
  checkForUpdates: () => Promise<Readonly<{ updateAvailable: boolean; version?: string }>>;
  downloadUpdate: (token: UpdaterCancellationToken) => Promise<void>;
  quitAndInstall: () => void;
  onEvent?: (listener: (event: UpdaterEvent) => void) => () => void;
};
export type UpdaterOptions = Readonly<{
  startup?: boolean;
  driver?: UpdaterDriver;
  autoDownload?: boolean;
  onEvent?: (event: UpdaterEvent) => void;
}>;

type Res = Promise<Result<UpdaterControlResult>>;
type Sink = (event: UpdaterEvent) => void;

const log = createLogger('boundary/updater');
let defDriver: UpdaterDriver | null = null;
let mkToken: (() => UpdaterCancellationToken) | null = null;
let latestVer: string | undefined;
let activeTok: UpdaterCancellationToken | null = null;
let unsub: (() => void) | null = null;
let subPair: readonly [UpdaterDriver, Sink] | null = null;

const updErr = (stage: 'check' | 'download' | 'install', cause: unknown): Result<never> => {
  const message = cause instanceof Error ? cause.message : String(cause);
  log.error('Updater operation failed', { stage, message, cause });
  return err({ code: 'UPDATER_ERROR', stage, message });
};
function readVersion(updater: object): string {
  const cur: unknown = (updater as Readonly<Record<string, unknown>>)['currentVersion'];
  if (typeof cur === 'string') return cur;
  if (typeof cur !== 'object' || cur === null) return '0.0.0';
  const ver: unknown = (cur as Readonly<Record<string, unknown>>)['version'];
  return typeof ver === 'string' ? ver : '0.0.0';
}
function attachEvents(au: AppUpdater, emit: Sink): () => void {
  const a = (i: { version: string }): void => {
    log.info('Update available', { version: i.version });
    emit({ type: 'update-available', version: i.version });
  };
  const p = (i: { percent: number }): void => {
    emit({ type: 'download-progress', percent: i.percent });
  };
  const d = (i: { version: string }): void => {
    log.info('Update downloaded', { version: i.version });
    emit({ type: 'update-downloaded', version: i.version });
  };
  const e = (x: Error): void => {
    log.error('Update event failed', { cause: x });
    emit({
      type: 'update-error',
      error: { code: 'UPDATER_ERROR', stage: 'download', message: x.message },
    });
  };
  au.on('update-available', a).on('download-progress', p).on('update-downloaded', d).on('error', e);
  return () => {
    au.off('update-available', a)
      .off('download-progress', p)
      .off('update-downloaded', d)
      .off('error', e);
  };
}
async function loadDefaultDriver(): Promise<Result<UpdaterDriver>> {
  if (defDriver !== null) return ok(defDriver);
  try {
    // Native ESM exposes the CommonJS autoUpdater getter only on the default export.
    const { autoUpdater: au, CancellationToken } = (await import('electron-updater')).default;
    mkToken = () => new CancellationToken();
    defDriver = {
      get currentVersion() {
        return readVersion(au);
      },
      get autoDownload() {
        return au.autoDownload;
      },
      set autoDownload(v: boolean) {
        au.autoDownload = v;
      },
      checkForUpdates: async () => {
        const r = await au.checkForUpdates();
        return r !== null && r.isUpdateAvailable
          ? { updateAvailable: true, version: r.updateInfo.version }
          : { updateAvailable: false };
      },
      downloadUpdate: async (t) => {
        await au.downloadUpdate(t instanceof CancellationToken ? t : undefined);
      },
      quitAndInstall: () => {
        au.quitAndInstall(true, true);
      },
      onEvent: (listener) => attachEvents(au, listener),
    };
    return ok(defDriver);
  } catch (e: unknown) {
    return updErr('check', e);
  }
}
function syncSub(driver: UpdaterDriver, onEvent?: Sink): void {
  if (onEvent === undefined || driver.onEvent === undefined) return;
  if (subPair?.[0] === driver && subPair[1] === onEvent) return;
  unsub?.();
  unsub = driver.onEvent(onEvent);
  subPair = [driver, onEvent];
}
async function runCheck(d: UpdaterDriver): Res {
  try {
    const r = await d.checkForUpdates();
    log.info('Update check complete', r);
    latestVer = r.updateAvailable ? (r.version ?? d.currentVersion) : undefined;
    return ok({ version: latestVer ?? d.currentVersion, updateAvailable: r.updateAvailable });
  } catch (e: unknown) {
    return updErr('check', e);
  }
}
async function runDownload(d: UpdaterDriver): Res {
  const tok = d === defDriver && mkToken !== null ? mkToken() : { cancel: () => undefined };
  activeTok = tok;
  try {
    await d.downloadUpdate(tok);
    return ok({ version: latestVer ?? d.currentVersion });
  } catch (e: unknown) {
    return updErr('download', e);
  } finally {
    if (activeTok === tok) activeTok = null;
  }
}
function runSync(
  action: 'cancel-download' | 'quit-and-install',
  d: UpdaterDriver,
): Result<UpdaterControlResult> {
  const version = latestVer ?? d.currentVersion;
  if (action === 'cancel-download') {
    const tok = activeTok;
    activeTok = null;
    if (tok !== null) {
      try {
        tok.cancel();
      } catch (e: unknown) {
        return updErr('download', e);
      }
    }
    return ok({ version });
  }
  try {
    d.quitAndInstall();
    return ok({ version });
  } catch (e: unknown) {
    return updErr('install', e);
  }
}
export async function handleUpdaterControl(
  input: Readonly<{ action: UpdaterAction }>,
  options?: UpdaterOptions,
): Res {
  log.info('Updater action', { action: input.action, startup: options?.startup === true });
  try {
    return await runAction(input, options);
  } catch (cause) {
    const stage =
      input.action === 'quit-and-install'
        ? 'install'
        : input.action.endsWith('download')
          ? 'download'
          : 'check';
    return updErr(stage, cause);
  }
}
async function runAction(
  input: Readonly<{ action: UpdaterAction }>,
  options?: UpdaterOptions,
): Res {
  const dRes = options?.driver !== undefined ? ok(options.driver) : await loadDefaultDriver();
  if (!dRes.ok) return dRes;
  const d = dRes.value;
  if (options?.autoDownload !== undefined) d.autoDownload = options.autoDownload;
  syncSub(d, options?.onEvent);
  if (input.action === 'get-version') return ok({ version: d.currentVersion });
  if (input.action === 'check') return runCheck(d);
  return input.action === 'start-download' ? runDownload(d) : runSync(input.action, d);
}
export function resetUpdaterState(): void {
  unsub?.();
  [defDriver, mkToken, latestVer, activeTok, unsub, subPair] = [
    null,
    null,
    undefined,
    null,
    null,
    null,
  ];
}
