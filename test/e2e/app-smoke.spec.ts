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
  verifyStartupAndSplash,
} from './helpers/smoke-steps';
import { seedV3Database } from './helpers/v3-seed';

test('Electron 6-page E2E smoke suite with native v3 startup and Data round-trip', async () => {
  test.setTimeout(120_000);
  const workDir = mkdtempSync(join(tmpdir(), 'wordie-e2e-work-'));
  const userDataDir = join(workDir, 'userdata');
  try {
    await seedV3Database(userDataDir);
    const session = await launchWordieApp(userDataDir);
    try {
      expect(await session.app.evaluate(({ app }) => app.getPath('userData'))).toBe(userDataDir);
      await verifyStartupAndSplash(session.page);
      await verifySettingsAndDataRoundTrip(session.page, workDir);
      await verifyNewCardsFlow(session.page);
      await verifyLibraryFlow(session.page);
      await verifySearchFlow(session.page);
      await verifyRevisionFlow(session.page);
      await verifyPracticeFlow(session.page);
      expect(session.pageErrors).toStrictEqual([]);
    } finally {
      await session.cleanup();
    }
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
});
