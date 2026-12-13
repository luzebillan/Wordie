import { existsSync } from 'node:fs';
import { mkdir, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { err, ok, type Result } from '../../../shared/contracts/result';
import { createLogger } from '../../../shared/logger';

const log = createLogger('boundary/fs-archive/v2-upgrade-fs');

const LEGACY_V2_ENTRIES = [
  'wordie.sqlite',
  'wordie.sqlite-wal',
  'wordie.sqlite-shm',
  'config.json',
  'lancedb',
  'cards_backup_pre_v3.db',
  'wordie.sqlite.backup_v2',
] as const;

export type V2UpgradeStage = Readonly<{
  sqlitePath: string;
  configJsonPath?: string;
  stagingDbPath: string;
  stagingImagesDir: string;
  liveImagesDir: string;
}>;

const errMsg = (cause: unknown, fallback: string): string =>
  cause instanceof Error ? cause.message : fallback;

const fail = (path: string, message: string): Result<never> => {
  log.error('v2 startup upgrade fs error', { action: 'v2_migrate', path, message });
  return err({ code: 'FS_ARCHIVE_ERROR', action: 'v2_migrate', path, message });
};

const formatStamp = (now: Date): string => now.toISOString().replace(/[:.]/g, '-');

const removePath = async (target: string): Promise<void> => {
  await rm(target, { recursive: true, force: true });
};

export const cleanupUpgradeStage = async (stage: V2UpgradeStage): Promise<void> => {
  try {
    await removePath(stage.stagingDbPath);
    await removePath(`${stage.stagingDbPath}-wal`);
    await removePath(`${stage.stagingDbPath}-shm`);
    await removePath(stage.stagingImagesDir);
  } catch (cause: unknown) {
    log.warn('Failed to clean temporary v2 upgrade artifacts', {
      path: stage.stagingDbPath,
      message: errMsg(cause, 'Cleanup error'),
    });
  }
};

export const prepareUpgradeStage = async (userDataDir: string): Promise<Result<V2UpgradeStage>> => {
  const sqlitePath = join(userDataDir, 'wordie.sqlite');
  const configPath = join(userDataDir, 'config.json');
  const stage: V2UpgradeStage = {
    sqlitePath,
    ...(existsSync(configPath) ? { configJsonPath: configPath } : {}),
    stagingDbPath: join(userDataDir, 'wordie.v3-migrating.sqlite'),
    stagingImagesDir: join(userDataDir, 'images.v3-migrating'),
    liveImagesDir: join(userDataDir, 'images'),
  };
  await cleanupUpgradeStage(stage);
  return ok(stage);
};

export const commitUpgradeStage = async (
  userDataDir: string,
  stage: V2UpgradeStage,
  now = new Date(),
): Promise<Result<Readonly<{ backupDir: string }>>> => {
  const backupDir = join(userDataDir, `v2-backup-${formatStamp(now)}`);
  try {
    await mkdir(backupDir, { recursive: true });
    for (const entry of LEGACY_V2_ENTRIES) {
      const src = join(userDataDir, entry);
      if (existsSync(src)) {
        await rename(src, join(backupDir, entry));
      }
    }
    await removePath(`${stage.stagingDbPath}-wal`);
    await removePath(`${stage.stagingDbPath}-shm`);
    await rename(stage.stagingDbPath, stage.sqlitePath);
    if (existsSync(stage.stagingImagesDir)) {
      if (existsSync(stage.liveImagesDir)) {
        await rename(stage.liveImagesDir, join(backupDir, 'images'));
      }
      await rename(stage.stagingImagesDir, stage.liveImagesDir);
    }
    return ok({ backupDir });
  } catch (cause: unknown) {
    return fail(userDataDir, errMsg(cause, 'Failed to commit upgraded v3 database'));
  }
};
