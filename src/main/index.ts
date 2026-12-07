import { mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BrowserWindow, app, ipcMain } from 'electron';
import { createLogger } from '../shared/logger/index';
import { openDatabase, type DbHandle } from './boundary/db/connection';
import type { EmbedderOptions } from './boundary/embedder';
import {
  PUSH_CHANNELS,
  registerIpcHandlers,
  type PushChannelName,
  type WindowControlTarget,
} from './boundary/ipc-handlers';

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

function buildEmbedderOptions(): EmbedderOptions | undefined {
  const cacheDir = process.env['WORDIE_EMBEDDER_CACHE_DIR']?.trim();
  const localOnly = process.env['WORDIE_EMBEDDER_LOCAL_ONLY']?.trim() === '1';
  if (cacheDir !== undefined && cacheDir.length > 0) {
    return localOnly ? { cacheDir, localFilesOnly: true } : { cacheDir };
  }
  return localOnly ? { localFilesOnly: true } : undefined;
}

function resolvePromptsDir(): string {
  return app.isPackaged
    ? join(process.resourcesPath, 'prompts')
    : resolve(currentDir, '../../prompts');
}

function sendWindowEvent(channel: PushChannelName, payload: unknown): void {
  if (mainWindow !== null && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

function createWindowControl(): WindowControlTarget {
  const activeWindow = (): BrowserWindow | null =>
    mainWindow !== null && !mainWindow.isDestroyed() ? mainWindow : null;
  return {
    minimize: () => {
      activeWindow()?.minimize();
    },
    isMaximized: () => activeWindow()?.isMaximized() ?? false,
    maximize: () => {
      activeWindow()?.maximize();
    },
    unmaximize: () => {
      activeWindow()?.unmaximize();
    },
    close: () => {
      activeWindow()?.close();
    },
  };
}

async function createMainWindow(): Promise<BrowserWindow> {
  const win = new BrowserWindow({
    frame: false,
    width: 1200,
    height: 800,
    minWidth: 960,
    minHeight: 640,
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  mainWindow = win;
  win.on('maximize', () => {
    sendWindowEvent(PUSH_CHANNELS.windowMaximized, { isMaximized: true });
  });
  win.on('unmaximize', () => {
    sendWindowEvent(PUSH_CHANNELS.windowMaximized, { isMaximized: false });
  });
  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null;
  });

  const devServerUrl = process.env['VITE_DEV_SERVER_URL'];
  if (devServerUrl !== undefined && devServerUrl.length > 0) {
    await win.loadURL(devServerUrl);
  } else {
    await win.loadFile(rendererHtmlPath);
  }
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

async function bootstrap(): Promise<void> {
  await app.whenReady();
  const userDataDir = app.getPath('userData');
  mkdirSync(userDataDir, { recursive: true });
  const dbPath = join(userDataDir, 'wordie.sqlite');
  const dbRes = openDatabase(dbPath);
  if (!dbRes.ok) {
    logger.error('Failed to open SQLite database on startup', { dbPath, error: dbRes.error });
    app.exit(1);
    return;
  }
  dbHandle = dbRes.value;
  const embedder = buildEmbedderOptions();
  disposeIpc = registerIpcHandlers(ipcMain, {
    db: dbHandle,
    imagesDir: join(userDataDir, 'images'),
    defaultBackupDir: join(userDataDir, 'backups'),
    windowControl: createWindowControl(),
    sendEvent: sendWindowEvent,
    promptsDir: resolvePromptsDir(),
    ...(embedder !== undefined ? { embedder } : {}),
  });
  logger.info('Main process initialized', { userDataDir });
  await createMainWindow();
}

configureUserDataDir();
void bootstrap();
