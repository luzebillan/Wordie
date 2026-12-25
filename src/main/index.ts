import { startDiagnostics, openLogs, getLogsSummary } from './boundary/fs-archive/diagnostics';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BrowserWindow, app, dialog, ipcMain, protocol, screen, shell } from 'electron';
import type { UpdaterEvent } from '../shared/contracts/ipc';
import { createLogger, failureFields } from '../shared/logger/index';
import { openDatabase, type DbHandle } from './boundary/db/connection';
import type { EmbedderOptions } from './boundary/embedder';
import {
  PUSH_CHANNELS,
  registerIpcHandlers,
  type PushChannelName,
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
import { loadAppSettings } from './services/settings-service';
import { seedDefaultTaxonomyIfNeeded } from './services/taxonomy-service';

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

async function createMainWindow(): Promise<BrowserWindow> {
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
    await win.loadURL(devServerUrl);
  } else {
    await win.loadFile(rendererHtmlPath);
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
  logger.info('Shutting down');
  disposeIpc?.();
  disposeIpc = null;
  const closing = dbHandle;
  dbHandle = null;
  void closing.close().then((res) => {
    if (!res.ok) {
      logger.error('Failed to close database during shutdown', failureFields(res.error));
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
): void {
  disposeIpc?.();
  dbHandle = db;
  const defaultBackupDir = join(userDataDir, 'backups');
  const logsDir = join(userDataDir, 'logs');
  disposeIpc = registerIpcHandlers(ipcMain, {
    db,
    imagesDir: join(userDataDir, 'images'),
    defaultBackupDir,
    openLogs: () => openLogs(logsDir, (path) => shell.openPath(path)),
    getLogsSummary: () => getLogsSummary(logsDir),
    windowControl: createWindowControl(),
    filePicker: createElectronFilePicker(activeMainWindow, defaultBackupDir),
    appVersion: app.getVersion(),
    isPackaged: app.isPackaged,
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
    void loadAppSettings(db).then((settingsRes) => {
      const autoDownload = settingsRes.ok ? settingsRes.value.autoDownloadUpdates : false;
      let silentCheck = true;
      const onEvent = (ev: UpdaterEvent): void => {
        // Suppress offline/network errors during the background startup probe; manual checks report normally.
        if (silentCheck && ev.type === 'update-error') {
          logger.info('Startup update check skipped', { message: ev.error?.message });
          return;
        }
        sendWindowEvent(PUSH_CHANNELS.updaterEvent, ev);
      };
      void handleUpdaterControl(
        { action: 'check' },
        { autoDownload, onEvent, startup: true },
      ).finally(() => {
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
  startDiagnostics(join(userDataDir, 'logs'), {
    appVersion: app.getVersion(),
    isPackaged: app.isPackaged,
    onFailure: () => {
      void dialog.showMessageBox({
        type: 'warning',
        message:
          'Wordie could not save diagnostic logs. Check disk space and folder permissions, then restart Wordie.',
      });
    },
  });
  process.on('uncaughtExceptionMonitor', (cause) => {
    logger.error('Uncaught exception', { cause });
  });
  process.on('unhandledRejection', (cause) => {
    logger.error('Unhandled rejection', { cause });
  });
  app.on('render-process-gone', (_event, _contents, details) => {
    logger.error('Renderer exited', { reason: details.reason });
  });
  mkdirSync(userDataDir, { recursive: true });
  const imagesDir = join(userDataDir, 'images');
  protocol.handle(LOCAL_ASSET_SCHEME, (request) =>
    createLocalAssetResponse(imagesDir, request.url),
  );
  const dbPath = join(userDataDir, 'wordie.sqlite');
  const embedder = buildEmbedderOptions(userDataDir);
  const dbRes = openDatabase(dbPath);
  if (!dbRes.ok) {
    logger.error('Failed to open SQLite database on startup', {
      dbPath,
      ...failureFields(dbRes.error),
    });
    dialog.showErrorBox(
      'Wordie could not open the database',
      dbRes.error.message + '\n\n' + dbPath,
    );
    app.exit(1);
    return;
  }
  const seedRes = await seedDefaultTaxonomyIfNeeded(dbRes.value);
  if (!seedRes.ok) {
    logger.warn('Failed to seed default taxonomy on startup', failureFields(seedRes.error));
  }
  mountFullIpc(userDataDir, dbRes.value, embedder);
  logger.info('Main process initialized', { userDataDir });
  const win = await createMainWindow();
  scheduleStartupUpdateCheck(dbRes.value, win);
}

configureUserDataDir();
void bootstrap();
