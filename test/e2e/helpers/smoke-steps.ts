import { join } from 'node:path';
import { expect, type Page } from '@playwright/test';

export async function verifyStartupUpgradeAndSplash(page: Page): Promise<void> {
  await expect(page.getByTestId('titlebar')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Minimize window' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Maximize window' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Close window' })).toBeVisible();

  const report = page.getByTestId('startup-upgrade-report');
  await expect(report).toBeVisible({ timeout: 45_000 });
  await expect(report).toContainText('Imported cards');
  await expect(report).toContainText('Card #11: image_only_missing_asset');
  await page.getByRole('button', { name: 'Continue to Wordie' }).click();

  await expect(page.getByTestId('splash-date')).not.toHaveText('');
  await expect(page.getByTestId('splash-due-count')).toHaveText('7');
  await expect(page.getByTestId('splash-reviewed-count')).toHaveText('0');

  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.locator('main[data-view="new-cards"]')).toBeVisible();
  await expect(page.locator('[aria-label="Notifications"] [role="alert"]')).toHaveCount(0);
}

export async function verifySettingsAndDataRoundTrip(page: Page, workDir: string): Promise<void> {
  await page.keyboard.press('Control+,');
  const modal = page.getByTestId('settings-modal');
  await expect(modal).toBeVisible();

  for (const label of ['General', 'AI & Models', 'Prompts', 'Shortcuts', 'Taxonomy', 'Data']) {
    await modal.getByRole('tab', { name: label }).click();
    if (label === 'Prompts') {
      await expect(page.getByTestId('prompts-warning-banner')).toBeVisible();
      await expect(page.getByTestId('prompts-warning-banner')).toContainText('zod');
    }
  }
  await expect(page.getByTestId('data-settings-tab')).toBeVisible();
  await expect(modal.getByRole('button', { name: 'Import v2 Archive' })).toHaveCount(0);

  await modal.getByRole('button', { name: 'Import Backup' }).click();
  await expect(page.getByTestId('data-settings-error')).toHaveText(
    'Backup archive path is required.',
  );

  const backupZipPath = join(workDir, 'ui-roundtrip.wordie-backup.zip');
  await modal.getByLabel('Destination archive path (optional)').fill(backupZipPath);
  await modal.getByRole('button', { name: 'Export Backup' }).click();
  await expect(page.getByTestId('export-backup-result')).toContainText(
    'Cards exported: 7 · Images bundled: 1',
  );

  await modal.getByRole('button', { name: 'Clear All Data' }).click();
  const confirmDialog = page.getByRole('alertdialog');
  await expect(confirmDialog).toBeVisible();
  await confirmDialog.getByRole('button', { name: 'Clear All Data' }).click();
  await expect(confirmDialog).toBeHidden();

  await modal.getByLabel('Backup archive path').fill(backupZipPath);
  await modal.getByRole('button', { name: 'Import Backup' }).click();
  const importConfirm = page.getByRole('alertdialog');
  await expect(importConfirm).toBeVisible();
  await importConfirm.getByRole('button', { name: 'Import Backup' }).click();
  await expect(importConfirm).toBeHidden();
  await expect(page.getByTestId('import-backup-result')).toContainText(
    'Restored 7 cards, 2 tags, 2 review logs, and 1 images.',
  );

  await modal.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(modal).toBeHidden();
}

export async function verifyNewCardsFlow(page: Page): Promise<void> {
  await expect(page.locator('main[data-view="new-cards"]')).toBeVisible();
  const tabList = page.getByRole('tablist', { name: 'Card kinds' });
  for (const label of ['Daily Words', 'Glossary', 'Ready Versions', 'Useful Expressions']) {
    const tab = tabList.getByRole('tab', { name: label });
    await tab.click();
    await expect(tab).toHaveAttribute('aria-selected', 'true');
  }

  await tabList.getByRole('tab', { name: 'Ready Versions' }).click();
  const categories = page.getByRole('radiogroup', { name: 'Syntactic category' });
  await expect(categories).toHaveCSS('flex-direction', 'column');
  await expect(categories.getByRole('radio')).toHaveCount(4);
  await tabList.getByRole('tab', { name: 'Useful Expressions' }).click();
  const form = page.getByRole('form', { name: 'Useful expression form' });
  expect((await form.getByLabel('Back Side').boundingBox())?.height).toBeGreaterThan(150);
  await form.getByLabel('Front Side').fill('copper hearth warmth');
  await form.getByLabel('Back Side').fill('Cozy firelight warmth beside a fireplace.');
  await form.getByRole('button', { name: 'Save Card' }).click();
  await expect(form.getByLabel('Front Side')).toHaveValue('', { timeout: 20_000 });

  await form.getByLabel('Front Side').fill('amber lantern');
  const fuzzy = page.getByRole('complementary', { name: 'Similar cards' });
  await expect(fuzzy.getByRole('heading', { name: 'Similar Cards' })).toBeVisible();
  const matchCard = fuzzy.getByTestId('fuzzy-card-10');
  await expect(matchCard).toBeVisible({ timeout: 20_000 });
  const encBtn = matchCard.getByRole('button', { name: 'Encounter +1 for amber lantern glow' });
  await expect(encBtn).toHaveText('Encounter 5 +1');
  await encBtn.click();
  await expect(encBtn).toHaveText('Encounter 6 +1');
}

export async function verifyLibraryFlow(page: Page): Promise<void> {
  await page.keyboard.press('Control+2');
  await expect(page.locator('main[data-view="library"]')).toBeVisible();
  await expect(page.getByTestId('library-grid')).toBeVisible();
  await expect(page.getByTestId('library-card-10')).toBeVisible();

  await page.getByRole('button', { name: 'Table', exact: true }).click();
  await expect(page.getByTestId('library-table')).toBeVisible();
  await page.getByRole('button', { name: 'Grid', exact: true }).click();
  await expect(page.getByTestId('library-grid')).toBeVisible();

  const kindSelect = page.getByLabel('Filter by card kind');
  await kindSelect.click();
  await page.getByRole('option', { name: /Useful Expression/ }).click();
  await expect(page.getByTestId('library-card-10')).toBeVisible();
  await expect(page.getByTestId('library-card-5')).toHaveCount(0);
  await kindSelect.click();
  await page.getByRole('option', { name: 'All kinds' }).click();
  await expect(page.getByTestId('library-card-5')).toBeVisible();

  await page.getByRole('button', { name: 'Preview amber lantern glow' }).click();
  const preview = page.getByRole('dialog', { name: 'Card preview' });
  await expect(preview).toBeVisible();
  await expect(preview.getByTestId('card-preview-counters')).toContainText('Encounters: 6');
  await expect(preview.getByRole('region', { name: 'Similar cards' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(preview).toBeHidden();

  await page.getByRole('button', { name: 'Edit amber lantern glow' }).click();
  const editDialog = page.getByTestId('card-edit-dialog');
  await expect(editDialog).toBeVisible();
  await editDialog.getByLabel('Definition').fill('Updated soft amber lamp light.');
  await editDialog.getByRole('button', { name: 'Save Changes' }).click();
  await expect(editDialog).toBeHidden({ timeout: 20_000 });
  await expect(page.getByTestId('library-card-10')).toContainText('Updated soft amber lamp light.');
}

export async function verifySearchFlow(page: Page): Promise<void> {
  await page.keyboard.press('Control+k');
  const quickInput = page.getByRole('searchbox', { name: 'Quick search' });
  await expect(quickInput).toBeFocused();
  await quickInput.fill('lantern');
  const popup = page.getByTestId('quick-search-popup');
  await expect(popup).toBeVisible();
  await expect(popup.getByTestId('quick-search-item-10')).toBeVisible();

  await quickInput.press('Enter');
  await expect(page.locator('main[data-view="library"]')).toBeVisible();
  await expect(page.getByTestId('library-card-10')).toBeVisible();
  await expect(page.getByTestId('library-card-5')).toHaveCount(0);

  const queryInput = page.getByLabel('Filter library text');
  await queryInput.fill('type:useful_expression');
  await queryInput.press('Enter');
  await expect(page.getByTestId('library-card-10')).toBeVisible();
  await expect(page.getByTestId('library-card-5')).toHaveCount(0);

  await queryInput.fill('光子');
  await queryInput.press('Enter');
  await expect(page.getByTestId('library-card-5')).toBeVisible();
}

export async function verifyRevisionFlow(page: Page): Promise<void> {
  await page.keyboard.press('Control+3');
  await expect(page.locator('main[data-view="revision"]')).toBeVisible();
  await expect(page.getByTestId('revision-card-5')).toBeVisible();

  const remaining = page.getByTestId('revision-remaining');
  const initialText = await remaining.textContent();
  const initialCount = Number((initialText ?? '').replace('Remaining: ', '').trim());
  expect(initialCount).toBeGreaterThanOrEqual(2);

  await page.keyboard.press('Space');
  await expect(page.getByTestId('revision-answer')).toBeVisible();
  const actions = page.getByRole('group', { name: 'Review actions' });
  await expect(actions.getByRole('button')).toHaveCount(4);
  await expect(actions).toHaveCSS('display', 'grid');
  await expect(page.getByRole('button', { name: /ZH ->|EN ->/ })).toHaveCount(0);

  await page.keyboard.press('Space');
  await expect(remaining).toHaveText(`Remaining: ${String(initialCount - 1)}`);

  await page.keyboard.press('Control+z');
  await expect(remaining).toHaveText(`Remaining: ${String(initialCount)}`);
  await expect(page.getByTestId('revision-card-5')).toBeVisible();

  await page.keyboard.press('Control+Tab');
  await expect(page.getByTestId('revision-answer')).toHaveCount(0);
  await expect(page.locator('[data-testid^="revision-card-"]')).toBeVisible();
}

export async function verifyPracticeFlow(page: Page): Promise<void> {
  await page.keyboard.press('Control+4');
  await expect(page.locator('main[data-view="practice"]')).toBeVisible();
  await expect(page.getByTestId('practice-milestone')).toBeVisible();

  const tabs = page.getByRole('tablist', { name: 'Practice modes' });
  for (const label of ['Essentials', 'AI Version', 'Rewrite']) {
    const tab = tabs.getByRole('tab', { name: label });
    await tab.click();
    await expect(tab).toHaveAttribute('aria-selected', 'true');
  }

  await page.keyboard.press('Control+n');
  const newCardDialog = page.getByRole('dialog', { name: 'New expression card' });
  await expect(newCardDialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(newCardDialog).toBeHidden();

  const draftBox = page.getByLabel('Practice draft');
  await draftBox.fill('The warm light shone across the room.');
  await page.keyboard.press('Control+q');
  await expect(draftBox).toHaveValue('');

  await draftBox.fill('The warm light shone across the room.');
  await page.getByRole('button', { name: 'Run Rewrite' }).click();
  const errorAlert = page.getByTestId('rewrite-error');
  await expect(errorAlert).toBeVisible();
  await expect(errorAlert).toContainText('LLM_UNCONFIGURED');
  await expect(page.getByTestId('rewrite-empty-fit')).toHaveCount(0);
}
