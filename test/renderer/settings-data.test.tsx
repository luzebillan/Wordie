import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { App } from '../../src/renderer/App';
import type { IpcClient } from '../../src/renderer/boundary/ipc-client';
import { renderSettingsModal } from '../../src/renderer/components/SettingsModal';
import type { DashboardStats } from '../../src/renderer/shell/types';
import type * as ipc from '../../src/shared/contracts/ipc';
import { err, ok, type Result } from '../../src/shared/contracts/result';
import type { AppSettings, PromptId, ShortcutId } from '../../src/shared/contracts/settings';

type CallRecord = { channel: ipc.IpcChannel; payload: unknown };

const DEFAULT_SHORTCUTS = Object.fromEntries(
  'nav.newCards=Ctrl+1|nav.library=Ctrl+2|nav.revision=Ctrl+3|nav.practice=Ctrl+4|nav.search=Ctrl+K|nav.settings=Ctrl+,|modal.close=Escape|card.submit=Ctrl+Enter|card.clear=Ctrl+L|card.new=Ctrl+N|practice.clear=Ctrl+Q|revision.flip=Space|revision.forget=F|revision.hard=H|revision.easy=E|revision.undo=Ctrl+Z|revision.shuffle=Ctrl+Tab|revision.edit=Ctrl+E|revision.save=Ctrl+S|revision.cancel=Escape|tab.usefulExpressions=Alt+1|tab.dailyWords=Alt+2|tab.glossary=Alt+3|tab.readyVersions=Alt+4'
    .split('|')
    .map((entry) => entry.split('=')),
) as Record<ShortcutId, string>;

const DEFAULT_PROMPTS = Object.fromEntries(
  'generate-expression|generate-daily-word|generate-glossary|generate-ready-version|generate-revision-cloze|practice-essentials|practice-ai-version|rewrite-pass-a|rewrite-pass-b|refine-draft-matches'
    .split('|')
    .map((id) => [id, `Default ${id}`]),
) as Record<PromptId, string>;

const ZERO_KIND = { total: 0, due: 0, reviewedToday: 0 };
const STATS: DashboardStats = {
  dueCount: 4,
  reviewedTodayCount: 1,
  nextDueAt: null,
  retentionRate: 0.875,
  totalCards: 42,
  byKind: {
    useful_expression: { total: 42, due: 4, reviewedToday: 1 },
    daily_word: ZERO_KIND,
    glossary: ZERO_KIND,
    ready_version: ZERO_KIND,
  },
};

const BASE_SETTINGS: AppSettings = {
  skipSplashScreen: true,
  theme: 'light',
  themeColor: 'monochrome',
  autoDownloadUpdates: false,
  sketchEngineUrl: 'https://api.sketchengine.eu/bonito/run.cgi',
  sketchEngineKey: '',
  sketchEngineValidUntil: '',
  sketchEnabled: true,
  allowAiOnlyFallback: false,
  clozeLookahead: 3,
  clozeConcurrency: 2,
  sketchExcerptCount: 1,
  sketchCheckedAt: '',
  aiUrl: 'https://bboluo.com/v1',
  aiKey: '',
  aiModel: 'gemini-3.8-flash',
  semanticMatchDistance: 1.4,
  rewriteMaxCandidates: 100,
  rewriteMinSimilarity: null,
  developerMode: false,
  showPipelineInspector: false,
  llmRefinement: false,
  practiceUsageCount: 0,
  customPrompts: {},
  customShortcuts: { ...DEFAULT_SHORTCUTS },
};

function createDataHarness() {
  const calls: CallRecord[] = [];
  const state = {
    failExport: false,
    failImport: false,
    failClear: false,
    pickedExportPath: 'D:\\picked\\save.wordie-backup.zip' as string | null,
    pickedImportPath: 'D:\\picked\\restore.wordie-backup.zip' as string | null,
    droppedPaths: new Map<string, string>(),
  };

  const handlers: Partial<Record<ipc.IpcChannel, (payload: unknown) => Result<unknown>>> = {
    ping: () => ok('pong'),
    'window-control': () => ok({ isMaximized: false }),
    'get-dashboard-stats': () => ok(STATS),
    'get-settings': () =>
      ok({
        settings: BASE_SETTINGS,
        defaultPrompts: DEFAULT_PROMPTS,
        defaultShortcuts: DEFAULT_SHORTCUTS,
      }),
    'export-data': (payload) => {
      if (state.failExport) {
        return err({
          code: 'FS_ARCHIVE_ERROR',
          path: 'D:\\bad.zip',
          action: 'backup_export',
          message: 'Disk full',
        });
      }
      const req = payload as ipc.IpcChannelMap['export-data']['req'];
      return ok({
        archivePath: req.destinationPath ?? 'C:\\backups\\2026-12-06.wordie-backup.zip',
        cardCount: 42,
        imageCount: 5,
      });
    },
    'import-data': () =>
      state.failImport
        ? err({
            code: 'FS_ARCHIVE_ERROR',
            path: 'D:\\backups\\v3.wordie-backup.zip',
            action: 'backup_import',
            message: 'Incompatible backup archive.',
          })
        : ok({ cardCount: 42, tagCount: 18, reviewLogCount: 9, imageCount: 5 }),
    'pick-file': (payload) => {
      const req = payload as ipc.IpcChannelMap['pick-file']['req'];
      if (req.mode === 'save-backup') return ok({ filePath: state.pickedExportPath });
      return ok({ filePath: state.pickedImportPath });
    },
    'clear-data': () =>
      state.failClear
        ? err({ code: 'DB_ERROR', action: 'clear_data', message: 'Database busy' })
        : ok({ cleared: true }),
  };

  const noop = () => () => undefined;
  const client: IpcClient = {
    invoke: (channel, ...args) => {
      calls.push({ channel, payload: args[0] });
      const res =
        handlers[channel]?.(args[0]) ??
        err({ code: 'NOT_FOUND', entity: 'card', id: channel, message: channel });
      return Promise.resolve(res as Result<ipc.IpcChannelMap[typeof channel]['res']>);
    },
    onWindowMaximized: noop,
    onUpdaterEvent: noop,
    onRevisionClozeEvent: noop,
    getPathForFile: (file) => state.droppedPaths.get(file.name) ?? '',
  };
  return { client, calls, state };
}

const payloadsFor = (calls: readonly CallRecord[], channel: ipc.IpcChannel) =>
  calls.filter((call) => call.channel === channel).map((call) => call.payload);

const countCalls = (calls: readonly CallRecord[], channel: ipc.IpcChannel) =>
  calls.filter((call) => call.channel === channel).length;

async function openDataTab() {
  const harness = createDataHarness();
  render(<App client={harness.client} renderSettings={renderSettingsModal} />);
  await screen.findByRole('navigation', { name: 'Views' });
  fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
  await screen.findByTestId('settings-modal');
  fireEvent.click(screen.getByRole('tab', { name: 'Data' }));
  await screen.findByTestId('data-settings-tab');
  return harness;
}

afterEach(cleanup);

it('DATA-1: exports self-contained backup with optional path and surfaces errors in alert', async () => {
  const h = await openDataTab();
  fireEvent.click(screen.getByRole('button', { name: 'Export Backup' }));

  const firstSummary = await screen.findByTestId('export-backup-result');
  expect(firstSummary.textContent).toContain('2026-12-06.wordie-backup.zip');
  expect(firstSummary.textContent).toContain('Cards exported: 42');
  expect(firstSummary.textContent).toContain('Images bundled: 5');
  expect(payloadsFor(h.calls, 'export-data')[0]).toEqual({});

  fireEvent.change(screen.getByLabelText('Destination archive path (optional)'), {
    target: { value: 'D:\\backups\\custom.wordie-backup.zip' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Export Backup' }));

  await waitFor(() => {
    expect(screen.getByTestId('export-backup-result').textContent).toContain(
      'D:\\backups\\custom.wordie-backup.zip',
    );
  });
  expect(payloadsFor(h.calls, 'export-data')[1]).toEqual({
    destinationPath: 'D:\\backups\\custom.wordie-backup.zip',
  });

  h.state.failExport = true;
  fireEvent.click(screen.getByRole('button', { name: 'Export Backup' }));
  await waitFor(() => {
    expect(screen.getByTestId('data-settings-error').textContent).toContain('Disk full');
  });
  expect(
    screen.getAllByRole('alert').some((el) => el.textContent.includes('FS_ARCHIVE_ERROR')),
  ).toBe(true);
});

it('DATA-1: validates archivePath, guards import behind ConfirmDialog, renders restored counts, and refreshes stats', async () => {
  const h = await openDataTab();
  const statsBefore = countCalls(h.calls, 'get-dashboard-stats');

  fireEvent.click(screen.getByRole('button', { name: 'Import Backup' }));
  expect(screen.getByTestId('data-settings-error').textContent).toContain('required');
  expect(screen.queryByRole('alertdialog')).toBeNull();
  expect(payloadsFor(h.calls, 'import-data')).toHaveLength(0);

  fireEvent.change(screen.getByLabelText('Backup archive path'), {
    target: { value: 'D:\\backups\\v3.wordie-backup.zip' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Import Backup' }));

  const firstDialog = screen.getByRole('alertdialog');
  expect(payloadsFor(h.calls, 'import-data')).toHaveLength(0);
  fireEvent.click(within(firstDialog).getByRole('button', { name: 'Cancel' }));
  expect(screen.queryByRole('alertdialog')).toBeNull();
  expect(payloadsFor(h.calls, 'import-data')).toHaveLength(0);

  h.state.failImport = true;
  fireEvent.click(screen.getByRole('button', { name: 'Import Backup' }));
  fireEvent.click(
    within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Import Backup' }),
  );
  await waitFor(() => {
    expect(screen.getByTestId('data-settings-error').textContent).toContain(
      'Incompatible backup archive.',
    );
  });
  expect(screen.getByRole('alertdialog')).toBeTruthy();

  h.state.failImport = false;
  fireEvent.click(
    within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Import Backup' }),
  );

  const resultEl = await screen.findByTestId('import-backup-result');
  expect(screen.queryByRole('alertdialog')).toBeNull();
  expect(resultEl.textContent).toContain('42 cards');
  expect(resultEl.textContent).toContain('18 tags');
  expect(resultEl.textContent).toContain('9 review logs');
  expect(resultEl.textContent).toContain('5 images');
  expect(payloadsFor(h.calls, 'import-data')).toEqual([
    { archivePath: 'D:\\backups\\v3.wordie-backup.zip' },
    { archivePath: 'D:\\backups\\v3.wordie-backup.zip' },
  ]);
  await waitFor(() => {
    expect(countCalls(h.calls, 'get-dashboard-stats')).toBeGreaterThan(statsBefore);
  });
});

it('DATA-1: supports native Browse... pickers and drag-and-drop for backup archives', async () => {
  const h = await openDataTab();

  fireEvent.click(screen.getByRole('button', { name: 'Browse export path' }));
  await waitFor(() => {
    expect(
      screen.getByLabelText<HTMLInputElement>('Destination archive path (optional)').value,
    ).toBe('D:\\picked\\save.wordie-backup.zip');
  });
  expect(payloadsFor(h.calls, 'pick-file')[0]).toEqual({ mode: 'save-backup' });

  h.state.pickedExportPath = null;
  fireEvent.click(screen.getByRole('button', { name: 'Browse export path' }));
  await waitFor(() => {
    expect(payloadsFor(h.calls, 'pick-file')).toHaveLength(2);
  });
  expect(screen.getByLabelText<HTMLInputElement>('Destination archive path (optional)').value).toBe(
    'D:\\picked\\save.wordie-backup.zip',
  );

  fireEvent.click(screen.getByRole('button', { name: 'Browse backup archive' }));
  await waitFor(() => {
    expect(screen.getByLabelText<HTMLInputElement>('Backup archive path').value).toBe(
      'D:\\picked\\restore.wordie-backup.zip',
    );
  });
  expect(payloadsFor(h.calls, 'pick-file')[2]).toEqual({ mode: 'open-backup' });

  const dropzone = screen.getByTestId('import-backup-dropzone');
  const invalidFile = new File(['{}'], 'cards_backup.json', { type: 'application/json' });
  h.state.droppedPaths.set('cards_backup.json', 'D:\\legacy\\cards_backup.json');
  fireEvent.drop(dropzone, { dataTransfer: { files: [invalidFile] } });
  expect(screen.getByTestId('data-settings-error').textContent).toContain(
    'Drop a .wordie-backup.zip archive file.',
  );

  const validFile = new File(['zip'], 'fresh.wordie-backup.zip', { type: 'application/zip' });
  h.state.droppedPaths.set('fresh.wordie-backup.zip', 'D:\\drops\\fresh.wordie-backup.zip');
  const pathInput = screen.getByLabelText<HTMLInputElement>('Backup archive path');
  const dragPayload = { dataTransfer: { files: [validFile], types: ['Files'] } };
  fireEvent.dragEnter(dropzone, dragPayload);
  expect(dropzone.textContent).toContain('Release to import backup archive');
  fireEvent.dragEnter(pathInput, dragPayload);
  fireEvent.dragLeave(dropzone);
  expect(dropzone.textContent).toContain('Release to import backup archive');
  fireEvent.drop(dropzone, { dataTransfer: { files: [validFile] } });
  expect(pathInput.value).toBe('D:\\drops\\fresh.wordie-backup.zip');
  expect(screen.queryByTestId('data-settings-error')).toBeNull();
  const confirmDialog = screen.getByRole('alertdialog');
  expect(confirmDialog.textContent).toContain('Import Backup Archive?');
  fireEvent.click(within(confirmDialog).getByRole('button', { name: 'Cancel' }));
  expect(screen.queryByRole('alertdialog')).toBeNull();
  expect(pathInput.value).toBe('D:\\drops\\fresh.wordie-backup.zip');
});

it('DATA-1: omits manual legacy v2 archive import UI from Settings Data tab', async () => {
  await openDataTab();
  expect(screen.queryByRole('button', { name: 'Import v2 Archive' })).toBeNull();
});

it('DATA-1: clears data strictly behind ConfirmDialog, retains dialog on error, and refreshes stats', async () => {
  const h = await openDataTab();
  const statsBefore = countCalls(h.calls, 'get-dashboard-stats');

  fireEvent.click(screen.getByRole('button', { name: 'Clear All Data' }));
  const firstDialog = screen.getByRole('alertdialog');
  expect(payloadsFor(h.calls, 'clear-data')).toHaveLength(0);
  fireEvent.click(within(firstDialog).getByRole('button', { name: 'Cancel' }));
  expect(screen.queryByRole('alertdialog')).toBeNull();

  h.state.failClear = true;
  fireEvent.click(screen.getByRole('button', { name: 'Clear All Data' }));
  fireEvent.click(
    within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Clear All Data' }),
  );
  await waitFor(() => {
    expect(screen.getByTestId('data-settings-error').textContent).toContain('Database busy');
  });
  expect(screen.getByRole('alertdialog')).toBeTruthy();

  h.state.failClear = false;
  fireEvent.click(
    within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Clear All Data' }),
  );
  await waitFor(() => {
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });
  expect(payloadsFor(h.calls, 'clear-data')).toEqual([{ confirm: true }, { confirm: true }]);
  await waitFor(() => {
    expect(countCalls(h.calls, 'get-dashboard-stats')).toBeGreaterThan(statsBefore);
  });
  expect(screen.getByText('All local vocabulary data cleared.')).toBeTruthy();
});
