import { join } from 'node:path';
import type { StartupUpgradeStatus } from '../shared/contracts/ipc';
import { ok, type Result } from '../shared/contracts/result';
import type { V2ImportReport } from '../shared/contracts/settings';
import { inspectDatabaseFile, openDatabase, type DbHandle } from './boundary/db/connection';
import {
  cleanupUpgradeStage,
  commitUpgradeStage,
  prepareUpgradeStage,
} from './boundary/fs-archive/v2-upgrade-fs';
import { importV2Archive, type EmbedBatchFn } from './services/migration-service';
import { seedDefaultTaxonomyIfNeeded } from './services/taxonomy-service';

export type V2UserDataUpgradeResult = Readonly<{
  report: V2ImportReport;
  backupDir: string;
}>;

export type StartupUpgradeController = Readonly<{
  getStatus: () => StartupUpgradeStatus;
  start: () => void;
  retry: () => StartupUpgradeStatus;
}>;

export async function upgradeV2UserDataDir(
  userDataDir: string,
  embedBatch: EmbedBatchFn,
  now?: Date,
): Promise<Result<V2UserDataUpgradeResult | null>> {
  const dbPath = join(userDataDir, 'wordie.sqlite');
  const inspected = inspectDatabaseFile(dbPath);
  if (!inspected.ok) return inspected;
  if (inspected.value.kind !== 'legacy-v2') return ok(null);

  const stageRes = await prepareUpgradeStage(userDataDir);
  if (!stageRes.ok) return stageRes;
  const stage = stageRes.value;

  const stagingDbRes = openDatabase(stage.stagingDbPath);
  if (!stagingDbRes.ok) {
    await cleanupUpgradeStage(stage);
    return stagingDbRes;
  }
  const stagingDb = stagingDbRes.value;
  const imported = await importV2Archive(stagingDb, {
    sqlitePath: stage.sqlitePath,
    ...(stage.configJsonPath !== undefined ? { configJsonPath: stage.configJsonPath } : {}),
    imagesDir: stage.stagingImagesDir,
    embedBatch,
  });
  if (imported.ok) {
    const seeded = await seedDefaultTaxonomyIfNeeded(stagingDb);
    if (!seeded.ok) {
      await stagingDb.close();
      await cleanupUpgradeStage(stage);
      return seeded;
    }
  }
  const closed = await stagingDb.close();
  if (!imported.ok) {
    await cleanupUpgradeStage(stage);
    return imported;
  }
  if (!closed.ok) {
    await cleanupUpgradeStage(stage);
    return closed;
  }

  const committed = await commitUpgradeStage(userDataDir, stage, now);
  if (!committed.ok) {
    await cleanupUpgradeStage(stage);
    return committed;
  }
  return ok({ report: imported.value, backupDir: committed.value.backupDir });
}

export function createStartupUpgradeController(
  opts: Readonly<{
    userDataDir: string;
    embedBatch: EmbedBatchFn;
    onReady: (db: DbHandle, result: V2UserDataUpgradeResult | null) => void;
  }>,
): StartupUpgradeController {
  let state: StartupUpgradeStatus = { status: 'upgrading' };
  let running = false;

  const execute = (): void => {
    if (running) return;
    running = true;
    state = { status: 'upgrading' };
    void upgradeV2UserDataDir(opts.userDataDir, opts.embedBatch).then((res) => {
      running = false;
      if (!res.ok) {
        state = { status: 'failed', error: res.error };
        return;
      }
      const dbRes = openDatabase(join(opts.userDataDir, 'wordie.sqlite'));
      if (!dbRes.ok) {
        state = { status: 'failed', error: dbRes.error };
        return;
      }
      if (res.value === null) {
        opts.onReady(dbRes.value, null);
        state = { status: 'idle' };
        return;
      }
      opts.onReady(dbRes.value, res.value);
      state = {
        status: 'completed',
        report: res.value.report,
        backupDir: res.value.backupDir,
      };
    });
  };

  return {
    getStatus: () => state,
    start: execute,
    retry: () => {
      if (state.status === 'failed') execute();
      return state;
    },
  };
}
