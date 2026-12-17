import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test';
import { LOCAL_HF_CACHE, hasLocalM1Cache } from './v3-seed';

const EXCLUDED_ENV_KEYS = new Set([
  'ELECTRON_RUN_AS_NODE',
  'VITE_DEV_SERVER_URL',
  'WORDIE_USER_DATA_DIR',
  'WORDIE_EMBEDDER_CACHE_DIR',
  'WORDIE_EMBEDDER_LOCAL_ONLY',
]);

function buildLaunchEnv(userDataDir: string): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && !EXCLUDED_ENV_KEYS.has(key)) {
      env[key] = value;
    }
  }
  env['WORDIE_USER_DATA_DIR'] = userDataDir;
  if (hasLocalM1Cache()) {
    env['WORDIE_EMBEDDER_CACHE_DIR'] = LOCAL_HF_CACHE;
    env['WORDIE_EMBEDDER_LOCAL_ONLY'] = '1';
  }
  return env;
}

export type WordieAppSession = Readonly<{
  app: ElectronApplication;
  page: Page;
  userDataDir: string;
  pageErrors: string[];
  cleanup: () => Promise<void>;
}>;

export async function launchWordieApp(userDataDir: string): Promise<WordieAppSession> {
  const app = await electron.launch({
    args: ['.'],
    cwd: process.cwd(),
    env: buildLaunchEnv(userDataDir),
  });
  const page = await app.firstWindow();
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => {
    pageErrors.push(error.message);
  });

  const cleanup = () => app.close();
  return { app, page, userDataDir, pageErrors, cleanup };
}
