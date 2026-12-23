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
import { mockQueryLibraryCards } from './library-query-mock';

const SHORTCUTS = {
  ...Object.fromEntries(
    'nav.newCards,nav.library,nav.revision,nav.practice,nav.settings'
      .split(',')
      .map((k) => [k, '']),
  ),
  'nav.search': 'Ctrl+K',
  'modal.close': 'Escape',
} as Record<ShortcutId, string>;
const S1 = { skipSplashScreen: true, theme: 'light' as const, themeColor: 'indigo' };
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
const NOW = '2026-12-02T00:00:00.000Z';
const B0 = { languagePair: 'zh-en' as const, encounterCount: 1, useCount: 2, manualReviewCount: 0 };
const B1 = { easeFactor: 2.5, lapses: 0, createdAt: NOW, updatedAt: NOW };
const base = (id: number, state: 0 | 1 | 2 | 3, due: boolean) => ({
  ...B0,
  ...B1,
  id,
  state,
  repetitions: state === 0 ? 0 : 2,
  intervalDays: state === 0 ? 0 : 5,
  nextReviewDate: due ? '2026-12-01T00:00:00.000Z' : '2026-12-10T00:00:00.000Z',
});
const SEED: readonly CardEntity[] = [
  {
    ...base(1, 2, true),
    kind: 'useful_expression',
    expression: 'break new ground',
    meaning: 'Pioneer a fresh approach',
    definition: 'Pioneer a fresh approach',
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
    nextDueAt: null,
    retentionRate: null,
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
    'get-taxonomy-counts': ok([]),
    'get-settings': ok({
      settings: SETTINGS,
      defaultPrompts: {} as Record<PromptId, string>,
      defaultShortcuts: SHORTCUTS,
    }),
  };
  const rpc: Partial<Record<IpcChannel, (p: unknown) => Result<unknown>>> = {
    'get-dashboard-stats': () => ok(makeStats(cards)),
    'get-cards': () => ok([...cards]),
    'query-library-cards': (p) => {
      const req = p as IpcChannelMap['query-library-cards']['req'];
      const hasSearch = (req.query ?? '').trim() !== '' || req.dueOnly === true;
      if (opts?.failSearch === true && hasSearch) {
        return err({
          code: 'DB_ERROR',
          action: 'query-library-cards',
          message: 'FTS index offline',
        });
      }
      return ok(mockQueryLibraryCards(cards, req, NOW), hasSearch ? opts?.degraded : undefined);
    },
    'get-random-cards': () => ok(cards.slice(0, 2)),
    'find-similar-cards': () =>
      ok(cards[0] !== undefined ? [{ card: cards[0], similarity: 0.91 }] : []),
    'search-cards': (p) => {
      if (opts?.failSearch === true)
        return err({ code: 'DB_ERROR', action: 'search-cards', message: 'FTS index offline' });
      const req = p as IpcChannelMap['search-cards']['req'];
      return ok(queryCards(cards, req.query, req.limit), opts?.degraded);
    },
    'reset-cards-progress': (p) => {
      const { ids } = p as IpcChannelMap['reset-cards-progress']['req'];
      cards = cards.map((c) => (ids.includes(c.id) ? { ...c, state: 0, repetitions: 0 } : c));
      return ok({ resetCount: ids.length });
    },
    'delete-cards': (p) => {
      const { ids } = p as IpcChannelMap['delete-cards']['req'];
      const before = cards.length;
      cards = cards.filter((c) => !ids.includes(c.id));
      return ok({ deletedCount: before - cards.length });
    },
  };
  const invoke: IpcClient['invoke'] = (channel, ...args) => {
    calls.push({ channel, payload: args[0] });
    const res =
      rpc[channel]?.(args[0]) ??
      fixed[channel] ??
      err({ code: 'NOT_FOUND', entity: 'card', id: channel, message: channel });
    return Promise.resolve(res as Result<IpcChannelMap[typeof channel]['res']>);
  };
  return {
    client: { invoke, onWindowMaximized: noop, onUpdaterEvent: noop, onRevisionClozeEvent: noop },
    calls,
  };
}

const clickBtn = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const btnIn = (el: HTMLElement, name: string) =>
  fireEvent.click(within(el).getByRole('button', { name }));
const submitInput = (el: HTMLElement, value: string) => {
  fireEvent.change(el, { target: { value } });
  fireEvent.submit(el.closest('form') as HTMLFormElement);
};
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
    expect(await screen.findByRole('region', { name: 'Library' })).toBeTruthy();
    expect(await screen.findByTestId('library-card-101')).toBeTruthy();
  });
});

describe('SRCH-2: Library unified search, Due only, operators, degraded notice, and errors', () => {
  it('supports Due only, operators, clean Library nav reset, degraded notice, and errors', async () => {
    await mountApp({ degraded: ['embedder_unavailable'] });
    clickBtn('Library');
    await screen.findByTestId('library-grid');
    clickBtn('Due only');
    await screen.findByTestId('library-card-1');
    expect(screen.getByTestId('library-card-3')).toBeTruthy();
    expect(screen.queryByTestId('library-card-2')).toBeNull();
    expect(screen.getByText(/embedder_unavailable/)).toBeTruthy();
    const input = screen.getByLabelText('Filter library text');
    submitInput(input, 'type:glossary');
    await waitFor(() => {
      expect(screen.queryByTestId('library-card-1')).toBeNull();
    });
    expect(screen.getByTestId('library-card-3').textContent).toContain('Finance / Markets');
    submitInput(input, 'tag:Finance');
    await screen.findByTestId('library-card-3');
    submitInput(screen.getByRole('searchbox', { name: 'Quick search' }), 'yield');
    await screen.findByTestId('library-card-3');
    expect(screen.queryByTestId('library-card-2')).toBeNull();
    clickBtn('Library');
    await screen.findByTestId('library-card-2');
    cleanup();
    await mountApp({ failSearch: true });
    const qErr = screen.getByRole('searchbox', { name: 'Quick search' });
    fireEvent.focus(qErr);
    fireEvent.change(qErr, { target: { value: 'yield' } });
    expect(
      await within(await screen.findByTestId('quick-search-popup')).findByRole('alert'),
    ).toBeTruthy();
    clickBtn('Library');
    clickBtn('Due only');
    const alerts = await screen.findAllByRole('alert');
    expect(alerts.some((el) => el.textContent.includes('[DB_ERROR] FTS index offline'))).toBe(true);
  });
});

describe('SRCH-3: Library searched results preview, batch SRS reset, and confirmed delete', () => {
  it('previews cards, resets selected SRS, and guards batch delete with ConfirmDialog', async () => {
    const h = await mountApp();
    clickBtn('Library');
    await screen.findByTestId('library-grid');
    clickBtn('Due only');
    await waitFor(() => {
      expect(screen.queryByTestId('library-card-2')).toBeNull();
    });
    await screen.findByTestId('library-card-1');
    clickBtn('Preview yield curve');
    expect((await screen.findByRole('dialog', { name: 'Card preview' })).textContent).toContain(
      'Bond return across maturities',
    );
    fireEvent.keyDown(window, { key: 'Escape' });
    fireEvent.click(screen.getByLabelText('Select break new ground'));
    fireEvent.click(screen.getByLabelText('Select yield curve'));
    const bar = screen.getByRole('toolbar', { name: 'Batch actions' });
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
      expect(screen.queryByTestId('library-card-1')).toBeNull();
    });
    expect(h.calls).toContainEqual({ channel: 'delete-cards', payload: { ids: [1] } });
    expect(screen.getByText(/Deleted 1 card/)).toBeTruthy();
  });
});
