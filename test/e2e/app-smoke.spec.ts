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
  verifySplashAndBoot,
} from './helpers/smoke-steps';
import { seedSyntheticV2Archive } from './helpers/v2-seed';

test('Electron 6-page E2E smoke suite and live UI Settings/Data round-trip', async () => {
  test.setTimeout(120_000);
  const workDir = mkdtempSync(join(tmpdir(), 'wordie-e2e-work-'));
  const seeded = seedSyntheticV2Archive(join(workDir, 'v2-seed'));
  const session = await launchWordieApp();
  try {
    await verifySplashAndBoot(session.page);
    await verifySettingsAndDataRoundTrip(session.page, seeded, workDir);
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
