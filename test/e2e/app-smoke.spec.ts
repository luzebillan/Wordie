import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { launchWordieApp } from './helpers/electron-fixture';
import {
  verifyLibraryFlow,
  verifyNewCardsFlow,
  verifyPracticeFlow,
  verifyRevisionFlow,
  verifySearchFlow,
  verifySettingsAndDataRoundTrip,
  verifyStartupUpgradeAndSplash,
} from './helpers/smoke-steps';
import { seedSyntheticV2Archive } from './helpers/v2-seed';

test('Electron 6-page E2E smoke suite with seamless v2->v3 startup upgrade and Data round-trip', async () => {
  test.setTimeout(120_000);
  const workDir = mkdtempSync(join(tmpdir(), 'wordie-e2e-work-'));
  const userDataDir = join(workDir, 'userdata');
  seedSyntheticV2Archive(userDataDir, { aiKey: '' });
  const session = await launchWordieApp({ userDataDir });
  try {
    await verifyStartupUpgradeAndSplash(session.page);
    await verifySettingsAndDataRoundTrip(session.page, workDir);
    await verifyNewCardsFlow(session.page);
    await verifyLibraryFlow(session.page);
    await verifySearchFlow(session.page);
    await verifyRevisionFlow(session.page);
    await verifyPracticeFlow(session.page);
    expect(session.pageErrors).toStrictEqual([]);
  } finally {
    try {
      await session.cleanup();
    } finally {
      rmSync(workDir, { recursive: true, force: true });
    }
  }
});
