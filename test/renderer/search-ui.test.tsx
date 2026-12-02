import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { matchesTagFilters, parseSearchQuery } from '../../src/domain/search';
import { App } from '../../src/renderer/App';
import type { IpcClient } from '../../src/renderer/boundary/ipc-client';
import type { DashboardStats } from '../../src/renderer/shell/types';
import { renderWorkspacePage } from '../../src/renderer/shell/workspaceRouter';
import type { CardEntity } from '../../src/shared/contracts/cards';
import type { IpcChannel, IpcChannelMap } from '../../src/shared/contracts/ipc';
import { err, ok, type DegradedReason, type Result } from '../../src/shared/contracts/result';
import type { AppSettings, PromptId, ShortcutId } from '../../src/shared/contracts/settings';

const SHORTCUTS = {
  'nav.newCards': '',
  'nav.library': '',
  'nav.revision': '',
  'nav.practice': '',
  'nav.settings': '',
  'nav.search': 'Ctrl+K',
  'modal.close': 'Escape',
} as Record<ShortcutId, string>;
const SETTINGS: AppSettings = {
  skipSplashScreen: true,
  theme: 'light',
  themeColor: 'indigo',
  autoDownloadUpdates: false,
  sketchEngineUrl: 'https://api.sketchengine.eu/bonito/run.cgi',
  sketchEngineKey: '',
  sketchEngineValidUntil: '',
  aiUrl: 'https://bboluo.com/v1',
  aiKey: 'k',
  aiModel: 'gemini-3.8-flash',
  semanticMatchDistance: 1.4,
  rewriteDivider: 20,
  practiceUsageCount: 0,
  customPrompts: {},
  customShortcuts: SHORTCUTS,
};
const NOW = '2026-12-02T00:00:00.000Z';
const base = (id: number, state: 0 | 1 | 2 | 3, due: boolean) => ({
  id,
  languagePair: 'zh-en' as const,
  encounterCount: 1,
  useCount: 2,
  manualReviewCount: 0,
  state,
  repetitions: state === 0 ? 0 : 2,
  intervalDays: state === 0 ? 0 : 5,
  easeFactor: 2.5,
  lapses: 0,
  nextReviewDate: due ? '2026-12-01T00:00:00.000Z' : '2026-12-10T00:00:00.000Z',
  createdAt: NOW,
  updatedAt: NOW,
});
const SEED: readonly CardEntity[] = [
  {
    ...base(1, 2, true),
    kind: 'useful_expression',
    expression: 'break new ground',
    meaning: 'Pioneer a fresh approach',
    definition: 'Pioneer a fresh approach',
    examples: ['They broke new ground.'],
    style: 'Formal',
  },
  {
    ...base(2, 1, false),
    kind: 'daily_word',
    expression: 'crisp / brisk',
    meaning: '清凉',
    promptZh: '清凉',
    candidates: ['crisp', 'brisk'],
  },
  {
    ...base(3, 2, true),
    kind: 'glossary',
    expression: 'yield curve',
    meaning: 'Bond return across maturities',
    termCn: '收益率曲线',
    termEn: 'yield curve',
    defCn: '不同期限债券收益',
    defEn: 'Bond return across maturities',
    tags: [{ domain: 'Finance', field: 'Markets' }],
  },
];
type Opts = Readonly<{
  seed?: readonly CardEntity[];
  failSearch?: boolean;
  degraded?: readonly DegradedReason[];
}>;

function queryCards(cards: readonly CardEntity[], raw: string, limit?: number) {
  const q = parseSearchQuery(raw);
  const needle = q.text.toLowerCase();
  const out = cards.filter(
    (c) =>
      (q.kind === undefined || c.kind === q.kind) &&
      (!q.isDue || c.nextReviewDate <= NOW) &&
      matchesTagFilters(c, q.tags) &&
      (needle === '' ||
        c.expression.toLowerCase().includes(needle) ||
        c.meaning.toLowerCase().includes(needle)),
  );
  return limit !== undefined ? out.slice(0, limit) : out;
}

function makeStats(cards: readonly CardEntity[]): DashboardStats {
  const z = { total: 0, due: 0, reviewedToday: 0 };
  return {
    dueCount: cards.filter((c) => c.nextReviewDate <= NOW).length,
    reviewedTodayCount: 0,
    totalCards: cards.length,
    byKind: { useful_expression: z, daily_word: z, glossary: z, ready_version: z },
  };
}

function createHarness(opts?: Opts) {
  let cards: CardEntity[] = [...(opts?.seed ?? SEED)];
  const calls: Array<{ channel: IpcChannel; payload: unknown }> = [];
  const noop = () => () => undefined;
  const fixed: Partial<Record<IpcChannel, Result<unknown>>> = {
    ping: ok('pong'),
    'window-control': ok({ isMaximized: false }),
    'get-settings': ok({
      settings: SETTINGS,
      defaultPrompts: {} as Record<PromptId, string>,
      defaultShortcuts: SHORTCUTS,
    }),
  };
  const dispatch = (ch: IpcChannel, p: unknown): Result<unknown> => {
    if (ch === 'get-dashboard-stats') return ok(makeStats(cards));
    if (ch === 'get-random-cards') return ok(cards.slice(0, 2));
    if (ch === 'find-similar-cards')
      return ok(cards[0] !== undefined ? [{ card: cards[0], similarity: 0.91 }] : []);
    if (ch === 'search-cards') {
      if (opts?.failSearch === true)
        return err({ code: 'DB_ERROR', action: 'search-cards', message: 'FTS index offline' });
      const req = p as IpcChannelMap['search-cards']['req'];
      return ok(queryCards(cards, req.query, req.limit), opts?.degraded);
    }
    if (ch === 'reset-cards-progress') {
      const { ids } = p as IpcChannelMap['reset-cards-progress']['req'];
      cards = cards.map((c) => (ids.includes(c.id) ? { ...c, state: 0, repetitions: 0 } : c));
      return ok({ resetCount: ids.length });
    }
    if (ch === 'delete-cards') {
      const { ids } = p as IpcChannelMap['delete-cards']['req'];
      const before = cards.length;
      cards = cards.filter((c) => !ids.includes(c.id));
      return ok({ deletedCount: before - cards.length });
    }
    return fixed[ch] ?? err({ code: 'NOT_FOUND', entity: 'card', id: ch, message: ch });
  };
  const invoke: IpcClient['invoke'] = (channel, ...args) => {
    calls.push({ channel, payload: args[0] });
    return Promise.resolve(
      dispatch(channel, args[0]) as Result<IpcChannelMap[typeof channel]['res']>,
    );
  };
  return {
    client: { invoke, onWindowMaximized: noop, onUpdaterEvent: noop, onRevisionClozeEvent: noop },
    calls,
  };
}

const clickBtn = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const btnIn = (el: HTMLElement, name: string) =>
  fireEvent.click(within(el).getByRole('button', { name }));
async function mountApp(opts?: Opts) {
  const h = createHarness(opts);
  render(<App client={h.client} renderPage={renderWorkspacePage} />);
  await screen.findByRole('navigation', { name: 'Views' });
  return h;
}

afterEach(cleanup);

describe('SRCH-1: global Ctrl+K quick-search popup', () => {
  it('focuses on Ctrl+K without empty search, caps at 15, previews, escapes, and submits', async () => {
    const many: CardEntity[] = Array.from({ length: 18 }, (_, i) => ({
      ...base(100 + i, 0, true),
      kind: 'useful_expression',
      expression: `item phrase ${String(i + 1)}`,
      meaning: `Meaning ${String(i + 1)}`,
      definition: `Meaning ${String(i + 1)}`,
      examples: [],
      style: 'General',
    }));
    const h = await mountApp({ seed: many });
    const search = screen.getByRole('searchbox', { name: 'Quick search' });
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    expect(document.activeElement).toBe(search);
    expect(h.calls.some((c) => c.channel === 'search-cards')).toBe(false);
    fireEvent.change(search, { target: { value: 'item' } });
    const popup = await screen.findByTestId('quick-search-popup');
    await waitFor(() => {
      expect(within(popup).getAllByTestId(/^quick-search-item-/)).toHaveLength(15);
    });
    expect(h.calls).toContainEqual({
      channel: 'search-cards',
      payload: { query: 'item', limit: 15 },
    });
    expect(popup.textContent).toContain('Useful Expression');
    expect(popup.textContent).toContain('Meaning 1');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByTestId('quick-search-popup')).toBeNull();
    fireEvent.change(search, { target: { value: 'item phrase 2' } });
    const hit = await within(await screen.findByTestId('quick-search-popup')).findByTestId(
      'quick-search-item-101',
    );
    fireEvent.click(hit);
    expect(screen.queryByTestId('quick-search-popup')).toBeNull();
    expect(await screen.findByRole('dialog', { name: 'Card preview' })).toBeTruthy();
    fireEvent.keyDown(window, { key: 'Escape' });
    fireEvent.focus(search);
    await screen.findByTestId('quick-search-popup');
    fireEvent.mouseDown(document.body);
    expect(screen.queryByTestId('quick-search-popup')).toBeNull();
    fireEvent.focus(search);
    fireEvent.submit(search.closest('form') as HTMLFormElement);
    expect(await screen.findByRole('region', { name: 'Search Results' })).toBeTruthy();
    expect(await screen.findByTestId('search-result-101')).toBeTruthy();
  });
});

describe('SRCH-2: SearchResultsPage operators, tag helper, degraded notice, and errors', () => {
  it('supports operator chips, tag helper, degraded notice, and explicit search errors', async () => {
    await mountApp({ degraded: ['embedder_unavailable'] });
    clickBtn('Search Results');
    expect(screen.getByTestId('search-empty').textContent).toContain('keyword or operator');
    clickBtn('is:due');
    await screen.findByTestId('search-result-1');
    expect(screen.getByTestId('search-result-3')).toBeTruthy();
    expect(screen.queryByTestId('search-result-2')).toBeNull();
    expect(screen.getByText(/embedder_unavailable/)).toBeTruthy();
    clickBtn('type:glossary');
    await waitFor(() => {
      expect(screen.queryByTestId('search-result-1')).toBeNull();
    });
    expect(screen.getByTestId('search-result-3').textContent).toContain('Finance / Markets');
    clickBtn('tag:');
    const input = screen.getByRole('searchbox', { name: 'Search cards query' });
    expect(document.activeElement).toBe(input);
    fireEvent.change(input, { target: { value: 'tag:Finance' } });
    clickBtn('Search');
    await screen.findByTestId('search-result-3');
    cleanup();
    await mountApp({ failSearch: true });
    const quick = screen.getByRole('searchbox', { name: 'Quick search' });
    fireEvent.focus(quick);
    fireEvent.change(quick, { target: { value: 'yield' } });
    const popup = await screen.findByTestId('quick-search-popup');
    expect(await within(popup).findByRole('alert')).toBeTruthy();
    clickBtn('Search Results');
    clickBtn('is:due');
    const alerts = await screen.findAllByRole('alert');
    expect(alerts.some((el) => el.textContent.includes('[DB_ERROR] FTS index offline'))).toBe(true);
  });
});

describe('SRCH-3: SearchResultsPage preview, batch SRS reset, and confirmed delete', () => {
  it('previews cards, resets selected SRS, and guards batch delete with ConfirmDialog', async () => {
    const h = await mountApp();
    clickBtn('Search Results');
    clickBtn('is:due');
    await screen.findByTestId('search-result-1');
    clickBtn('Preview yield curve');
    const preview = await screen.findByRole('dialog', { name: 'Card preview' });
    expect(preview.textContent).toContain('Bond return across maturities');
    fireEvent.keyDown(window, { key: 'Escape' });
    clickBtn('Select All');
    const bar = screen.getByRole('toolbar', { name: 'Search batch actions' });
    expect(bar.textContent).toContain('2 selected');
    btnIn(bar, 'Reset Selected SRS');
    await waitFor(() => {
      expect(h.calls).toContainEqual({ channel: 'reset-cards-progress', payload: { ids: [1, 3] } });
    });
    expect(screen.getByText(/Reset SRS progress for 2 card/)).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Select break new ground'));
    clickBtn('Delete Selected');
    btnIn(screen.getByRole('alertdialog'), 'Cancel');
    expect(h.calls.some((c) => c.channel === 'delete-cards')).toBe(false);
    clickBtn('Delete Selected');
    btnIn(screen.getByRole('alertdialog'), 'Delete');
    await waitFor(() => {
      expect(screen.queryByTestId('search-result-1')).toBeNull();
    });
    expect(h.calls).toContainEqual({ channel: 'delete-cards', payload: { ids: [1] } });
    expect(screen.getByText(/Deleted 1 card/)).toBeTruthy();
  });
});
