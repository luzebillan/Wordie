import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { App } from '../../src/renderer/App';
import type { IpcClient } from '../../src/renderer/boundary/ipc-client';
import type { DashboardStats } from '../../src/renderer/shell/types';
import type * as ipc from '../../src/shared/contracts/ipc';
import { err, ok, type Result } from '../../src/shared/contracts/result';
import type {
  AppSettings,
  PromptId,
  ShortcutId,
  V2ImportReport,
} from '../../src/shared/contracts/settings';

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
  dueCount: 3,
  reviewedTodayCount: 0,
  nextDueAt: null,
  retentionRate: null,
  totalCards: 1064,
  byKind: {
    useful_expression: { total: 360, due: 3, reviewedToday: 0 },
    daily_word: ZERO_KIND,
    glossary: ZERO_KIND,
    ready_version: ZERO_KIND,
  },
};

const SETTINGS: AppSettings = {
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
  aiKey: 'sk-preserved',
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

const REPORT: V2ImportReport = {
  sourceCardCount: 1066,
  importedCardCount: 1064,
  skippedCards: [{ id: 11, reason: 'image_only_missing_asset' }],
  normalizedNewlineCardIds: [413],
  untaggedGlossaryIds: [867],
  clearedImageRefs: [11],
  importedTagCount: 598,
  importedReviewLogCount: 2,
  skippedReviewLogIds: [3],
};

function createUpgradeHarness(statuses: ipc.StartupUpgradeStatus[]) {
  const queue = [...statuses];
  let current: ipc.StartupUpgradeStatus = queue[0] ?? { status: 'idle' };
  const calls: Array<readonly [ipc.IpcChannel, unknown]> = [];
  const noop = () => () => undefined;

  const client: IpcClient = {
    invoke: (channel, ...args) => {
      calls.push([channel, args[0]]);
      let res: Result<unknown>;
      if (channel === 'get-startup-upgrade-status') {
        if (queue.length > 0) current = queue.shift() ?? current;
        res = ok(current);
      } else if (channel === 'retry-startup-upgrade') {
        current = queue.shift() ?? { status: 'upgrading' };
        res = ok(current);
      } else if (channel === 'ping') {
        res = ok('pong');
      } else if (channel === 'window-control') {
        res = ok({ isMaximized: false });
      } else if (channel === 'get-dashboard-stats') {
        res = ok(STATS);
      } else if (channel === 'get-settings') {
        res = ok({
          settings: SETTINGS,
          defaultPrompts: DEFAULT_PROMPTS,
          defaultShortcuts: DEFAULT_SHORTCUTS,
        });
      } else {
        res = err({ code: 'NOT_FOUND', entity: 'card', id: channel, message: channel });
      }
      return Promise.resolve(res as Result<ipc.IpcChannelMap[typeof channel]['res']>);
    },
    onWindowMaximized: noop,
    onUpdaterEvent: noop,
    onRevisionClozeEvent: noop,
  };
  return { client, calls };
}

afterEach(cleanup);

it('MIG-1: shows upgrading progress, handles failure + retry, displays report, and enters Dashboard', async () => {
  const h = createUpgradeHarness([
    { status: 'upgrading' },
    {
      status: 'failed',
      error: {
        code: 'EMBEDDER_ERROR',
        modelId: 'M1',
        cause: 'offline',
        message: 'Model cache missing',
      },
    },
    { status: 'upgrading' },
    { status: 'completed', report: REPORT, backupDir: 'C:\\userData\\v2-backup-2026' },
  ]);

  render(<App client={h.client} startupMode="upgrade-v2" />);
  expect(screen.getByTestId('startup-upgrade-progress')).toBeTruthy();

  const errEl = await screen.findByTestId('startup-upgrade-error');
  expect(errEl.textContent).toContain('EMBEDDER_ERROR');
  expect(errEl.textContent).toContain('Model cache missing');

  fireEvent.click(screen.getByRole('button', { name: 'Retry Upgrade' }));
  const reportEl = await screen.findByTestId('startup-upgrade-report');
  expect(reportEl.textContent).toContain('1064');
  expect(reportEl.textContent).toContain('Card #11: image_only_missing_asset');
  expect(reportEl.textContent).toContain('v2-backup-2026');

  fireEvent.click(screen.getByRole('button', { name: 'Continue to Wordie' }));
  await waitFor(() => {
    expect(screen.getByRole('navigation', { name: 'Views' })).toBeTruthy();
  });
  expect(h.calls.map(([ch]) => ch)).toContain('retry-startup-upgrade');
});
