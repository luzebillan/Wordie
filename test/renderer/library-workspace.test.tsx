import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { matchesTagFilters, parseSearchQuery } from '../../src/domain/search';
import { App } from '../../src/renderer/App';
import type { IpcClient } from '../../src/renderer/boundary/ipc-client';
import { computeVirtualWindow } from '../../src/renderer/library/useVirtualRows';
import type { DashboardStats } from '../../src/renderer/shell/types';
import { renderWorkspacePage } from '../../src/renderer/shell/workspaceRouter';
import type { CardEntity, DailyWordCard } from '../../src/shared/contracts/cards';
import type { IpcChannel, IpcChannelMap } from '../../src/shared/contracts/ipc';
import { err, ok, type Result } from '../../src/shared/contracts/result';
import type { AppSettings, PromptId, ShortcutId } from '../../src/shared/contracts/settings';
import { mockQueryLibraryCards } from './library-query-mock';

const mapEmpty = (csv: string) => Object.fromEntries(csv.split(',').map((k) => [k, '']));
const SHORTCUTS = {
  ...(mapEmpty(
    'nav.newCards,nav.library,nav.revision,nav.practice,nav.search,nav.settings,modal.close',
  ) as Record<ShortcutId, string>),
  'nav.library': 'Ctrl+2',
  'modal.close': 'Escape',
};
const PROMPTS = {} as Record<PromptId, string>;
const S1 = { skipSplashScreen: true, theme: 'light' as const, themeColor: 'monochrome' };
const S2 = { autoDownloadUpdates: false, sketchEngineUrl: '', sketchEngineKey: '' };
const S3 = {
  sketchEngineValidUntil: '',
  sketchEnabled: true,
  allowAiOnlyFallback: false,
  srsIntervalModifier: 1,
  clozeLookahead: 3,
  clozeConcurrency: 2,
  sketchExcerptCount: 1,
  sketchCheckedAt: '',
  aiUrl: 'https://bboluo.com/v1',
  aiKey: 'k',
};
const S4 = {
  aiModel: 'gemini-3.8-flash',
  semanticMatchDistance: 1.4,
  rewriteMaxCandidates: 100,
  rewriteMinSimilarity: null,
  developerMode: false,
  showPipelineInspector: false,
  llmRefinement: false,
};
const S5 = { practiceUsageCount: 0, customPrompts: {}, customShortcuts: SHORTCUTS };
const SETTINGS: AppSettings = { ...S1, ...S2, ...S3, ...S4, ...S5 };
const ISO = '2026-11-01T00:00:00.000Z';
const B1 = { languagePair: 'zh-en' as const, encounterCount: 2, useCount: 1, manualReviewCount: 0 };
const B2 = { repetitions: 1, intervalDays: 3, easeFactor: 2.5, lapses: 0 };
const BASE = {
  ...B1,
  ...B2,
  nextReviewDate: '2026-12-05T00:00:00.000Z',
  createdAt: ISO,
  updatedAt: ISO,
};
const mk = <T extends object>(id: number, state: 0 | 1 | 2 | 3, extra: T) => ({
  ...BASE,
  id,
  state,
  ...extra,
});
const NOW = '2026-12-06T00:00:00.000Z';
const CARD_DW: DailyWordCard = mk(2, 1, {
  kind: 'daily_word' as const,
  expression: 'brisk / crisp',
  meaning: '清凉',
  promptZh: '清凉',
  candidates: ['brisk', 'crisp'] as readonly [string, ...string[]],
  useCount: 5,
  nextReviewDate: '2026-12-20T00:00:00.000Z',
});
const SEED: readonly CardEntity[] = [
  mk(1, 0, {
    kind: 'useful_expression' as const,
    expression: 'alpha idiom',
    meaning: 'Open a dialogue',
    definition: 'Open a dialogue',
    style: 'Informal' as const,
  }),
  CARD_DW,
  mk(3, 2, {
    kind: 'glossary' as const,
    expression: 'liquidity trap',
    meaning: 'Low rates fail to spur spending',
    termCn: '流动性陷阱',
    termEn: 'liquidity trap',
    defCn: '低利率失效',
    defEn: 'Low rates fail to spur spending',
    useCount: 3,
    tags: [{ domain: 'Finance', field: 'Markets' }],
  }),
  mk(4, 3, {
    kind: 'ready_version' as const,
    expression: 'step by step',
    meaning: '循序渐进',
    sourceZh: '循序渐进',
    translationsEn: ['step by step'] as readonly [string, ...string[]],
    syntacticCategory: 'Verb Phrase' as const,
  }),
];
const TAX = [
  { domain: 'Finance', field: 'Markets', sortOrder: 0, cardCount: 1 },
  { domain: 'Life Science', field: 'Biology', sortOrder: 1, cardCount: 0 },
] as const;
type Call = Readonly<{ channel: IpcChannel; payload: unknown }>;
type Opts = Readonly<{ failGetCards?: boolean }>;
const buildStats = (cards: readonly CardEntity[]): DashboardStats => {
  const c = (k: CardEntity['kind']) => {
    const t = cards.filter((item) => item.kind === k).length;
    return { total: t, due: t, reviewedToday: 0 };
  };
  const byKind = {
    useful_expression: c('useful_expression'),
    daily_word: c('daily_word'),
    glossary: c('glossary'),
    ready_version: c('ready_version'),
  };
  return {
    dueCount: cards.length,
    reviewedTodayCount: 0,
    nextDueAt: null,
    retentionRate: null,
    totalCards: cards.length,
    byKind,
  };
};
const searchSeed = (cards: readonly CardEntity[], raw: string, limit?: number) => {
  const q = parseSearchQuery(raw);
  const needle = q.text.toLowerCase();
  const hit = (c: CardEntity) =>
    (q.kind === undefined || c.kind === q.kind) &&
    (q.state === undefined || c.state === q.state) &&
    (!q.isDue || c.nextReviewDate <= NOW) &&
    matchesTagFilters(c, q.tags) &&
    (needle === '' || `${c.expression}\0${c.meaning}`.toLowerCase().includes(needle));
  const out = cards.filter(hit);
  return limit !== undefined ? out.slice(0, limit) : out;
};
function createHarness(opts?: Opts) {
  let cards: CardEntity[] = [...SEED];
  const calls: Call[] = [];
  const noop = () => () => undefined;
  const staticRes: Partial<Record<IpcChannel, Result<unknown>>> = {
    ping: ok('pong'),
    'window-control': ok({ isMaximized: false }),
    'get-settings': ok({
      settings: SETTINGS,
      defaultPrompts: PROMPTS,
      defaultShortcuts: SHORTCUTS,
    }),
    'get-taxonomy-counts': ok(TAX),
    'find-similar-cards': ok([{ card: CARD_DW, similarity: 0.88 }]),
  };
  const rpc: Partial<Record<IpcChannel, (p: unknown) => Result<unknown>>> = {
    'get-dashboard-stats': () => ok(buildStats(cards)),
    'get-cards': () =>
      opts?.failGetCards === true
        ? err({ code: 'DB_ERROR', action: 'get-cards', message: 'Disk offline' })
        : ok([...cards]),
    'query-library-cards': (p) =>
      opts?.failGetCards === true
        ? err({ code: 'DB_ERROR', action: 'query-library-cards', message: 'Disk offline' })
        : ok(mockQueryLibraryCards(cards, p as IpcChannelMap['query-library-cards']['req'], NOW)),
    'search-cards': (p) => {
      const req = p as IpcChannelMap['search-cards']['req'];
      return ok(searchSeed(cards, req.query, req.limit));
    },
    'delete-cards': (p) => {
      const { ids } = p as IpcChannelMap['delete-cards']['req'];
      const before = cards.length;
      cards = cards.filter((item) => !ids.includes(item.id));
      return ok({ deletedCount: before - cards.length });
    },
    'reset-cards-progress': (p) => {
      const { ids } = p as IpcChannelMap['reset-cards-progress']['req'];
      let resetCount = 0;
      cards = cards.map((item) => {
        if (!ids.includes(item.id)) return item;
        resetCount += 1;
        return { ...item, state: 0, repetitions: 0, intervalDays: 0, lapses: 0, easeFactor: 2.5 };
      });
      return ok({ resetCount });
    },
  };
  const invoke: IpcClient['invoke'] = (channel, ...args) => {
    calls.push({ channel, payload: args[0] });
    const res =
      rpc[channel]?.(args[0]) ??
      staticRes[channel] ??
      err({ code: 'NOT_FOUND', entity: 'card', id: channel, message: channel });
    return Promise.resolve(res as Result<IpcChannelMap[typeof channel]['res']>);
  };
  return {
    client: { invoke, onWindowMaximized: noop, onUpdaterEvent: noop, onRevisionClozeEvent: noop },
    calls,
  };
}

const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const hasCard = (id: number) => screen.queryByTestId(`library-card-${String(id)}`) !== null;
const btnIn = (el: HTMLElement, name: string) =>
  fireEvent.click(within(el).getByRole('button', { name }));
const expectStage = (name: string) =>
  waitFor(() => {
    expect(screen.getByRole('button', { name })).toBeTruthy();
  });
const getAlert = () => screen.getByRole('alertdialog');

async function openLibrary(opts?: Opts) {
  const h = createHarness(opts);
  render(<App client={h.client} renderPage={renderWorkspacePage} />);
  await screen.findByRole('navigation', { name: 'Views' });
  click('Library');
  expect(screen.getByRole('region', { name: 'Library' }).textContent).toContain('Total cards: 4');
  if (opts?.failGetCards !== true) await screen.findByTestId('library-grid');
  return h;
}

afterEach(cleanup);

describe('LIB-1, LIB-2 & LIB-4: Grid/Table, filters, and CardPreviewModal', () => {
  it('toggles Grid/Table across 4 kinds, filters cleanly, and previews via modal', async () => {
    await openLibrary();
    const grid = screen.getByTestId('library-grid');
    for (const t of ['alpha idiom', 'brisk / crisp', 'liquidity trap', 'step by step'])
      expect(within(grid).getByText(t)).toBeTruthy();
    expect(within(grid).getByText('Finance / Markets')).toBeTruthy();
    click('Table');
    const table = screen.getByTestId('library-table');
    expect(screen.getByRole('button', { name: 'Table' }).getAttribute('aria-pressed')).toBe('true');
    expect(within(table).getAllByRole('row')).toHaveLength(5);
    expect(within(table).getByText('Useful Expression')).toBeTruthy();
    expect(within(table).getByText('Ready Version')).toBeTruthy();
    click('Grid');
    click('Preview liquidity trap');
    const dialog = await screen.findByRole('dialog', { name: 'Card preview' });
    expect(dialog.textContent).toContain('Low rates fail to spur spending');
    expect(await within(dialog).findByText(/brisk \/ crisp/)).toBeTruthy();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Card preview' })).toBeNull();
    for (const b of ['New (1)', 'Learning (1)', 'Review (1)', 'Relearning (1)'])
      expect(screen.getByRole('button', { name: b })).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Filter by card kind'));
    fireEvent.click(screen.getByRole('option', { name: 'Glossary' }));
    await waitFor(() => {
      expect([hasCard(1), hasCard(3)]).toEqual([false, true]);
    });
    expect(screen.getByRole('button', { name: 'New (0)' })).toBeTruthy();
    click('Clear Filters');
    await waitFor(() => {
      expect(hasCard(1)).toBe(true);
    });
    click('Relearning (1)');
    await waitFor(() => {
      expect([hasCard(2), hasCard(4)]).toEqual([false, true]);
    });
    click('Relearning (1)');
    await waitFor(() => {
      expect(hasCard(2)).toBe(true);
    });
    fireEvent.click(screen.getByLabelText('Filter by domain'));
    expect(screen.queryByRole('option', { name: /Life Science/ })).toBeNull();
    fireEvent.click(screen.getByRole('option', { name: 'Finance (1)' }));
    await waitFor(() => {
      expect([hasCard(3), hasCard(4)]).toEqual([true, false]);
    });
    fireEvent.click(screen.getByLabelText('Filter by field'));
    fireEvent.click(screen.getByRole('option', { name: 'Markets (1)' }));
    await waitFor(() => {
      expect([hasCard(3), hasCard(4)]).toEqual([true, false]);
    });
    click('Clear Filters');
    await waitFor(() => {
      expect(hasCard(1)).toBe(true);
    });
    fireEvent.click(screen.getByLabelText('Filter by card kind'));
    fireEvent.click(screen.getByRole('option', { name: 'Useful Expressions' }));
    expect(screen.queryByLabelText('Filter by domain')).toBeNull();
    fireEvent.click(screen.getByLabelText('Filter by style'));
    fireEvent.click(screen.getByRole('option', { name: 'Formal' }));
    await waitFor(() => {
      expect(hasCard(1)).toBe(false);
    });
    click('Clear Filters');
    await waitFor(() => {
      expect(hasCard(2)).toBe(true);
    });
    fireEvent.click(screen.getByLabelText('Filter by card kind'));
    fireEvent.click(screen.getByRole('option', { name: 'Daily Words' }));
    click('With image');
    await waitFor(() => {
      expect(hasCard(2)).toBe(false);
    });
    click('Clear Filters');
    await waitFor(() => {
      expect(hasCard(1)).toBe(true);
    });
    click('Due only');
    expect(screen.getByRole('button', { name: 'Due only' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
    await waitFor(() => {
      expect([hasCard(1), hasCard(2), hasCard(3)]).toEqual([true, false, true]);
    });
    click('Due only');
    await screen.findByTestId('library-card-2');
    const q = screen.getByLabelText('Filter library text');
    fireEvent.change(q, { target: { value: '清凉' } });
    await waitFor(() => {
      expect([hasCard(1), hasCard(2)]).toEqual([false, true]);
    });
    fireEvent.change(q, { target: { value: 'zzz' } });
    expect((await screen.findByTestId('library-empty')).textContent).toContain('match');
  });
});

describe('LIB-3 & ConfirmDialog: Row/batch delete, SRS reset, and load errors', () => {
  it('guards deletes with ConfirmDialog, resets SRS, refreshes stats, and reports errors', async () => {
    const h = await openLibrary();
    click('Delete alpha idiom');
    expect(getAlert()).toBeTruthy();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(h.calls.some((c) => c.channel === 'delete-cards')).toBe(false);
    click('Delete alpha idiom');
    btnIn(getAlert(), 'Delete');
    await waitFor(() => {
      expect(hasCard(1)).toBe(false);
    });
    expect(h.calls).toContainEqual({ channel: 'delete-cards', payload: { ids: [1] } });
    expect(screen.getByRole('region', { name: 'Library' }).textContent).toContain('Total cards: 3');
    click('Reset SRS for liquidity trap');
    await expectStage('New (1)');
    expect(h.calls).toContainEqual({ channel: 'reset-cards-progress', payload: { ids: [3] } });
    fireEvent.click(screen.getByLabelText('Select brisk / crisp'));
    fireEvent.click(screen.getByLabelText('Select step by step'));
    const bar = screen.getByRole('toolbar', { name: 'Batch actions' });
    expect(bar.textContent).toContain('2 selected');
    btnIn(bar, 'Reset Selected SRS');
    await expectStage('New (3)');
    expect(h.calls).toContainEqual({ channel: 'reset-cards-progress', payload: { ids: [2, 4] } });
    expect(screen.queryByRole('button', { name: 'Select Visible' })).toBeNull();
    fireEvent.click(screen.getByLabelText('Select brisk / crisp'));
    fireEvent.click(screen.getByLabelText('Select liquidity trap'));
    fireEvent.click(screen.getByLabelText('Select step by step'));
    click('Delete Selected');
    expect(getAlert().textContent).toContain('Delete 3 cards?');
    btnIn(getAlert(), 'Cancel');
    expect(screen.queryByRole('alertdialog')).toBeNull();
    click('Delete Selected');
    btnIn(getAlert(), 'Delete');
    await waitFor(() => {
      expect(screen.getByTestId('library-empty').textContent).toContain('No cards in your library');
    });
    expect(h.calls).toContainEqual({ channel: 'delete-cards', payload: { ids: [2, 3, 4] } });
    cleanup();
    await openLibrary({ failGetCards: true });
    const alerts = await screen.findAllByRole('alert');
    expect(alerts.some((el) => el.textContent.includes('[DB_ERROR] Disk offline'))).toBe(true);
  });

  it('defaults to newest first, supports icon sort dropdown, and virtualizes large row counts', async () => {
    await openLibrary();
    const cardIds = () =>
      screen
        .getAllByTestId(/^library-card-/)
        .map((el) => Number(el.getAttribute('data-testid')?.replace('library-card-', '')));
    expect(cardIds()).toEqual([4, 3, 2, 1]);
    fireEvent.click(screen.getByLabelText('Sort cards'));
    fireEvent.click(screen.getByRole('option', { name: 'Oldest first' }));
    await waitFor(() => {
      expect(cardIds()).toEqual([1, 2, 3, 4]);
    });
    fireEvent.click(screen.getByLabelText('Sort cards'));
    fireEvent.click(screen.getByRole('option', { name: 'Used Most' }));
    await waitFor(() => {
      expect(cardIds()).toEqual([2, 3, 4, 1]);
    });
    const win = computeVirtualWindow(2500, new Map(), 268, 4, {
      scrollTop: 53600,
      viewportHeight: 800,
      listOffset: 0,
    });
    expect(win.endIndex - win.startIndex).toBeLessThan(20);
    expect(win.topSpacer).toBeGreaterThan(0);
    expect(win.bottomSpacer).toBeGreaterThan(0);
  });
});
