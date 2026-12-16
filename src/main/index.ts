import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BrowserWindow, app, ipcMain, protocol, screen } from 'electron';
import type { UpdaterEvent } from '../shared/contracts/ipc';
import { createLogger } from '../shared/logger/index';
import { inspectDatabaseFile, openDatabase, type DbHandle } from './boundary/db/connection';
import { embedBatch as defaultEmbedBatch, type EmbedderOptions } from './boundary/embedder';
import {
  PUSH_CHANNELS,
  registerIpcHandlers,
  registerStartupUpgradeHandlers,
  type PushChannelName,
  type StartupUpgradeBridge,
  type WindowControlTarget,
} from './boundary/ipc-handlers';
import { createElectronFilePicker } from './boundary/ipc-handlers/file-picker';
import {
  LOCAL_ASSET_SCHEME,
  createLocalAssetResponse,
} from './boundary/fs-archive/local-asset-protocol';
import {
  MIN_WINDOW_HEIGHT,
  MIN_WINDOW_WIDTH,
  WINDOW_STATE_FILENAME,
  attachWindowStatePersistence,
  loadWindowState,
} from './boundary/fs-archive/window-state';
import { handleUpdaterControl } from './boundary/updater';
import { getSettings } from './services/settings-service';
import { seedDefaultTaxonomyIfNeeded } from './services/taxonomy-service';
import { createStartupUpgradeController } from './startup-upgrade';

protocol.registerSchemesAsPrivileged([
  {
    scheme: LOCAL_ASSET_SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      bypassCSP: true,
    },
  },
]);

const logger = createLogger('main');
const currentDir = dirname(fileURLToPath(import.meta.url));
const preloadPath = resolve(currentDir, '../preload/index.cjs');
const rendererHtmlPath = resolve(currentDir, '../../dist/renderer/index.html');

let mainWindow: BrowserWindow | null = null;
let dbHandle: DbHandle | null = null;
let disposeIpc: (() => void) | null = null;
let isQuitting = false;

function configureUserDataDir(): void {
  const customDir = process.env['WORDIE_USER_DATA_DIR']?.trim();
  if (customDir !== undefined && customDir.length > 0) {
    app.setPath('userData', resolve(customDir));
  }
}

function buildEmbedderOptions(userDataDir: string): EmbedderOptions {
  const cacheDir = process.env['WORDIE_EMBEDDER_CACHE_DIR']?.trim();
  const localOnly = process.env['WORDIE_EMBEDDER_LOCAL_ONLY']?.trim() === '1';
  if (cacheDir !== undefined && cacheDir.length > 0) {
    return localOnly ? { cacheDir, localFilesOnly: true } : { cacheDir };
  }
  const bundledModelsDir = join(process.resourcesPath, 'models');
  if (app.isPackaged && existsSync(bundledModelsDir)) {
    return { cacheDir: bundledModelsDir, localFilesOnly: true };
  }
  const fallbackCacheDir = join(userDataDir, 'models');
  return localOnly
    ? { cacheDir: fallbackCacheDir, localFilesOnly: true }
    : { cacheDir: fallbackCacheDir };
}

function resolvePromptsDir(): string {
  return app.isPackaged
    ? join(process.resourcesPath, 'prompts')
    : resolve(currentDir, '../../prompts');
}

function activeMainWindow(): BrowserWindow | null {
  return mainWindow !== null && !mainWindow.isDestroyed() ? mainWindow : null;
}

function sendWindowEvent(channel: PushChannelName, payload: unknown): void {
  activeMainWindow()?.webContents.send(channel, payload);
}

function createWindowControl(): WindowControlTarget {
  return {
    minimize: () => {
      activeMainWindow()?.minimize();
    },
    isMaximized: () => activeMainWindow()?.isMaximized() ?? false,
    maximize: () => {
      activeMainWindow()?.maximize();
    },
    unmaximize: () => {
      activeMainWindow()?.unmaximize();
    },
    close: () => {
      activeMainWindow()?.close();
    },
  };
}

async function createMainWindow(startupMode?: 'upgrade-v2'): Promise<BrowserWindow> {
  const windowStatePath = join(app.getPath('userData'), WINDOW_STATE_FILENAME);
  const workAreas = screen.getAllDisplays().map((d) => d.workArea);
  const savedState = loadWindowState(windowStatePath, workAreas);
  const win = new BrowserWindow({
    frame: false,
    ...(savedState.x !== undefined && savedState.y !== undefined
      ? { x: savedState.x, y: savedState.y }
      : {}),
    width: savedState.width,
    height: savedState.height,
    minWidth: MIN_WINDOW_WIDTH,
    minHeight: MIN_WINDOW_HEIGHT,
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  mainWindow = win;
  const detachWindowState = attachWindowStatePersistence(win, windowStatePath);
  if (savedState.isMaximized) {
    win.maximize();
  }
  win.on('maximize', () => {
    sendWindowEvent(PUSH_CHANNELS.windowMaximized, { isMaximized: true });
  });
  win.on('unmaximize', () => {
    sendWindowEvent(PUSH_CHANNELS.windowMaximized, { isMaximized: false });
  });
  win.on('closed', () => {
    detachWindowState();
    if (mainWindow === win) mainWindow = null;
  });

  const devServerUrl = process.env['VITE_DEV_SERVER_URL'];
  const allowedOrigin =
    devServerUrl !== undefined && devServerUrl.length > 0 ? new URL(devServerUrl).origin : null;
  if (devServerUrl !== undefined && devServerUrl.length > 0) {
    const suffix = startupMode !== undefined ? `?startup=${startupMode}` : '';
    await win.loadURL(`${devServerUrl}${suffix}`);
  } else {
    const opts = startupMode !== undefined ? { query: { startup: startupMode } } : undefined;
    await win.loadFile(rendererHtmlPath, opts);
  }
  win.webContents.on('will-navigate', (event, targetUrl) => {
    if (allowedOrigin !== null && targetUrl.startsWith(allowedOrigin)) return;
    logger.warn('Blocked unexpected window navigation', { targetUrl });
    event.preventDefault();
  });
  return win;
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0 && dbHandle !== null) {
    void createMainWindow();
  }
});

app.on('will-quit', (event) => {
  if (isQuitting || dbHandle === null) return;
  event.preventDefault();
  isQuitting = true;
  disposeIpc?.();
  disposeIpc = null;
  const closing = dbHandle;
  dbHandle = null;
  void closing.close().then((res) => {
    if (!res.ok) {
      logger.error('Failed to close database during shutdown', { error: res.error });
    }
    // Defer quit past the prevented will-quit microtask so Electron does not drop re-entrant quit().
    setImmediate(() => {
      app.quit();
    });
  });
});

function mountFullIpc(
  userDataDir: string,
  db: DbHandle,
  embedder: EmbedderOptions | undefined,
  startupUpgrade?: StartupUpgradeBridge,
): void {
  disposeIpc?.();
  dbHandle = db;
  const defaultBackupDir = join(userDataDir, 'backups');
  disposeIpc = registerIpcHandlers(ipcMain, {
    db,
    imagesDir: join(userDataDir, 'images'),
    defaultBackupDir,
    windowControl: createWindowControl(),
    filePicker: createElectronFilePicker(activeMainWindow, defaultBackupDir),
    ...(startupUpgrade !== undefined ? { startupUpgrade } : {}),
    appVersion: app.getVersion(),
    sendEvent: sendWindowEvent,
    promptsDir: resolvePromptsDir(),
    ...(embedder !== undefined ? { embedder } : {}),
  });
}

const STARTUP_UPDATE_CHECK_DELAY_MS = 3000;

function scheduleStartupUpdateCheck(db: DbHandle, win: BrowserWindow): void {
  if (!app.isPackaged) return;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const runCheck = (): void => {
    void getSettings(db).then((settingsRes) => {
      const autoDownload = settingsRes.ok ? settingsRes.value.settings.autoDownloadUpdates : false;
      let silentCheck = true;
      const onEvent = (ev: UpdaterEvent): void => {
        // Suppress offline/network errors during the background startup probe; manual checks report normally.
        if (silentCheck && ev.type === 'update-error') {
          logger.info('Startup update check skipped', { message: ev.error?.message });
          return;
        }
        sendWindowEvent(PUSH_CHANNELS.updaterEvent, ev);
      };
      void handleUpdaterControl({ action: 'check' }, { autoDownload, onEvent }).finally(() => {
        silentCheck = false;
      });
    });
  };
  win.webContents.once('did-finish-load', () => {
    timer = setTimeout(runCheck, STARTUP_UPDATE_CHECK_DELAY_MS);
  });
  win.once('closed', () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  });
}

async function bootstrap(): Promise<void> {
  await app.whenReady();
  const userDataDir = app.getPath('userData');
  mkdirSync(userDataDir, { recursive: true });
  const imagesDir = join(userDataDir, 'images');
  protocol.handle(LOCAL_ASSET_SCHEME, (request) =>
    createLocalAssetResponse(imagesDir, request.url),
  );
  const dbPath = join(userDataDir, 'wordie.sqlite');
  const embedder = buildEmbedderOptions(userDataDir);
  const inspected = inspectDatabaseFile(dbPath);
  if (!inspected.ok) {
    logger.error('Failed to inspect SQLite database on startup', {
      dbPath,
      error: inspected.error,
    });
    app.exit(1);
    return;
  }
  if (inspected.value.kind === 'legacy-v2') {
    const controller = createStartupUpgradeController({
      userDataDir,
      embedBatch: (texts) => defaultEmbedBatch(texts, embedder),
      onReady: (upgradedDb) => {
        mountFullIpc(userDataDir, upgradedDb, embedder, controller);
      },
    });
    disposeIpc = registerStartupUpgradeHandlers(ipcMain, {
      windowControl: createWindowControl(),
      sendEvent: sendWindowEvent,
      startupUpgrade: controller,
    });
    logger.info('Legacy v2 database detected; starting automatic v2->v3 upgrade', { userDataDir });
    controller.start();
    await createMainWindow('upgrade-v2');
    return;
  }
  const dbRes = openDatabase(dbPath);
  if (!dbRes.ok) {
    logger.error('Failed to open SQLite database on startup', { dbPath, error: dbRes.error });
    app.exit(1);
    return;
  }
  const seedRes = await seedDefaultTaxonomyIfNeeded(dbRes.value);
  if (!seedRes.ok) {
    logger.warn('Failed to seed default taxonomy on startup', { error: seedRes.error });
  }
  mountFullIpc(userDataDir, dbRes.value, embedder);
  logger.info('Main process initialized', { userDataDir });
  const win = await createMainWindow();
  scheduleStartupUpdateCheck(dbRes.value, win);
}

configureUserDataDir();
void bootstrap();
