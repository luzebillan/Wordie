import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../src/renderer/App';
import type { IpcClient } from '../../src/renderer/boundary/ipc-client';
import { matchesShortcutEvent, parseShortcutChord } from '../../src/renderer/shell/shortcuts';
import type { DashboardStats } from '../../src/renderer/shell/types';
import type {
  IpcChannel,
  IpcChannelMap,
  UpdaterEvent,
  WindowMaximizedEvent,
} from '../../src/shared/contracts/ipc';
import { err, ok, type Result } from '../../src/shared/contracts/result';
import type { AppSettings, PromptId, ShortcutId } from '../../src/shared/contracts/settings';

const SHORTCUTS = {
  'nav.newCards': 'Ctrl+1',
  'nav.library': 'Ctrl+2',
  'nav.revision': 'Ctrl+3',
  'nav.practice': 'Ctrl+4',
  'nav.search': 'Ctrl+K',
  'nav.settings': 'Ctrl+,',
  'modal.close': 'Escape',
} as Record<ShortcutId, string>;

const STATS: DashboardStats = {
  dueCount: 14,
  reviewedTodayCount: 9,
  nextDueAt: null,
  retentionRate: 0.875,
  totalCards: 120,
  byKind: {
    useful_expression: { total: 40, due: 5, reviewedToday: 3 },
    daily_word: { total: 30, due: 4, reviewedToday: 2 },
    glossary: { total: 30, due: 3, reviewedToday: 2 },
    ready_version: { total: 20, due: 2, reviewedToday: 2 },
  },
};

type HarnessOpts = Readonly<{
  settings?: Partial<AppSettings>;
  pingResult?: Result<'pong'>;
  statsResult?: Result<DashboardStats>;
}>;

const makeSettings = (overrides?: Partial<AppSettings>): AppSettings => ({
  skipSplashScreen: false,
  theme: 'dark',
  themeColor: 'indigo',
  autoDownloadUpdates: false,
  sketchEngineUrl: 'https://api.sketchengine.eu/bonito/run.cgi',
  sketchEngineKey: '',
  sketchEngineValidUntil: '',
  sketchEnabled: true,
  allowAiOnlyFallback: false,
  srsIntervalModifier: 1,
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
  customShortcuts: SHORTCUTS,
  ...overrides,
});

function resolveChannel(
  ch: IpcChannel,
  payload: unknown,
  st: { maximized: boolean },
  settings: AppSettings,
  opts?: HarnessOpts,
): Result<unknown> {
  if (ch === 'ping') return opts?.pingResult ?? ok('pong');
  if (ch === 'get-settings')
    return ok({
      settings,
      defaultPrompts: {} as Record<PromptId, string>,
      defaultShortcuts: SHORTCUTS,
    });
  if (ch === 'get-dashboard-stats') return opts?.statsResult ?? ok(STATS);
  if (ch === 'window-control') {
    if ((payload as IpcChannelMap['window-control']['req']).action === 'toggle-maximize')
      st.maximized = !st.maximized;
    return ok({ isMaximized: st.maximized });
  }
  if (ch === 'updater-control') return ok({ version: '3.0.0', updateAvailable: false });
  return err({ code: 'NOT_FOUND', entity: 'card', id: ch, message: `Unhandled ${ch}` });
}

function createHarness(opts?: HarnessOpts) {
  const calls: Array<{ channel: IpcChannel; payload: unknown }> = [];
  const winSubs = new Set<(ev: WindowMaximizedEvent) => void>();
  const updSubs = new Set<(ev: UpdaterEvent) => void>();
  const st = { maximized: false };
  const settings = makeSettings(opts?.settings);
  const client: IpcClient = {
    invoke: <C extends IpcChannel>(
      channel: C,
      ...args: [undefined] extends [IpcChannelMap[C]['req']]
        ? []
        : [payload: IpcChannelMap[C]['req']]
    ) => {
      const payload: unknown = args.length > 0 ? args[0] : undefined;
      calls.push({ channel, payload });
      return Promise.resolve(
        resolveChannel(channel, payload, st, settings, opts) as Result<IpcChannelMap[C]['res']>,
      );
    },
    onWindowMaximized: (fn) => (winSubs.add(fn), () => void winSubs.delete(fn)),
    onUpdaterEvent: (fn) => (updSubs.add(fn), () => void updSubs.delete(fn)),
    onRevisionClozeEvent: () => () => undefined,
  };
  const emit = <T,>(subs: Set<(ev: T) => void>, ev: T) => {
    act(() => {
      subs.forEach((fn) => {
        fn(ev);
      });
    });
  };
  return {
    client,
    calls,
    emitMaximized: (ev: WindowMaximizedEvent) => {
      emit(winSubs, ev);
    },
    emitUpdater: (ev: UpdaterEvent) => {
      emit(updSubs, ev);
    },
  };
}

afterEach(() => {
  cleanup();
});

describe('APP-2 & APP-5: boot sequence, theme attributes, and SplashScreen', () => {
  it('boots via IPC, applies theme attributes, displays SplashScreen stats, and continues', async () => {
    const h = createHarness();
    render(<App client={h.client} now={() => new Date(2026, 11, 1, 9, 30)} />);
    expect(await screen.findByText('Good morning')).toBeTruthy();
    expect(screen.getByTestId('splash-date').textContent).toContain('December 1, 2026');
    expect(screen.getByTestId('splash-due-count').textContent).toBe('14');
    expect(screen.getByTestId('splash-reviewed-count').textContent).toBe('9');
    expect(screen.getByTestId('app-shell').getAttribute('data-theme')).toBe('dark');
    expect(screen.getByTestId('app-shell').getAttribute('data-theme-color')).toBe('indigo');
    expect(h.calls.map((c) => c.channel)).toEqual([
      'ping',
      'get-settings',
      'get-dashboard-stats',
      'window-control',
    ]);
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(screen.getByRole('navigation', { name: 'Views' })).toBeTruthy();
  });

  it('skips SplashScreen when configured and shows error toast when ping fails', async () => {
    const h = createHarness({
      settings: { skipSplashScreen: true, theme: 'light', themeColor: 'emerald' },
      pingResult: err({ code: 'DB_ERROR', action: 'ping', message: 'IPC ping failed' }),
    });
    render(<App client={h.client} />);
    expect(await screen.findByRole('navigation', { name: 'Views' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Continue' })).toBeNull();
    expect(screen.getByRole('alert').textContent).toContain('IPC ping failed');
  });
});

describe('APP-1 & APP-4: Titlebar controls and updater pill', () => {
  it('dispatches window-control actions, syncs onWindowMaximized, and hides pill when idle', async () => {
    const h = createHarness({ settings: { skipSplashScreen: true } });
    render(<App client={h.client} />);
    await screen.findByRole('navigation', { name: 'Views' });
    expect(screen.queryByTestId('updater-pill')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Minimize window' }));
    const maxBtn = screen.getByRole('button', { name: 'Maximize window' });
    expect(maxBtn.querySelector('path')?.getAttribute('d')).toBe('M0 0h10v10H0V0zm1 1v8h8V1H1z');
    fireEvent.click(maxBtn);
    await waitFor(() => {
      const restoreBtn = screen.getByRole('button', { name: 'Restore window' });
      expect(restoreBtn.querySelector('path')?.getAttribute('d')).toBe(
        'M2 0h8v8H8v2H0V2h2V0zM1 3v6h6V3H1zM3 1v1h5v5h1V1H3z',
      );
    });
    h.emitMaximized({ isMaximized: false });
    expect(screen.getByRole('button', { name: 'Maximize window' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Close window' }));
    await waitFor(() => {
      expect(h.calls).toContainEqual({ channel: 'window-control', payload: { action: 'close' } });
    });
  });

  it('transitions titlebar pill across available, downloading progress, downloaded, and error toast', async () => {
    const h = createHarness({ settings: { skipSplashScreen: true } });
    render(<App client={h.client} />);
    await screen.findByRole('navigation', { name: 'Views' });
    h.emitUpdater({ type: 'update-available', version: '3.1.0' });
    fireEvent.click(screen.getByRole('button', { name: 'v3.1.0 available' }));
    h.emitUpdater({ type: 'download-progress', version: '3.1.0', percent: 42 });
    const progress = screen.getByRole('progressbar', { name: 'Download progress' });
    expect(progress.getAttribute('value')).toBe('42');
    fireEvent.click(screen.getByTestId('updater-pill'));
    h.emitUpdater({ type: 'update-downloaded', version: '3.1.0' });
    fireEvent.click(screen.getByRole('button', { name: 'Restart & Update' }));
    await waitFor(() => {
      const actions = h.calls.filter((c) => c.channel === 'updater-control').map((c) => c.payload);
      expect(actions).toEqual([
        { action: 'start-download' },
        { action: 'cancel-download' },
        { action: 'quit-and-install' },
      ]);
    });
    h.emitUpdater({
      type: 'update-error',
      error: { code: 'UPDATER_ERROR', stage: 'download', message: 'Checksum mismatch' },
    });
    expect(screen.queryByTestId('updater-pill')).toBeNull();
    expect(screen.getByRole('alert').textContent).toContain('Checksum mismatch');
  });
});

describe('APP-3 & ADR-0008: routing, slots, and declared degraded banners', () => {
  it('routes views via Sidebar/search, mounts slots, and renders degraded banners', async () => {
    const h = createHarness({
      settings: { skipSplashScreen: true },
      statsResult: ok(STATS, ['embedder_unavailable']),
    });
    render(
      <App
        client={h.client}
        renderPage={(p) => (
          <div>
            <span data-testid="page-slot">
              {p.view}:{p.searchQuery}
            </span>
            <button
              type="button"
              onClick={() => {
                p.onReportResult(ok([], ['intent_extraction_empty']));
              }}
            >
              Trigger Fallback
            </button>
          </div>
        )}
        renderSettings={(s) => <div data-testid="settings-slot">{s.settings.aiModel}</div>}
      />,
    );
    expect((await screen.findByTestId('page-slot')).textContent).toBe('new-cards:');
    expect(screen.getByText(/embedder_unavailable/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Trigger Fallback' }));
    expect(screen.getByText(/intent_extraction_empty/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss embedder_unavailable notice' }));
    expect(screen.queryByText(/embedder_unavailable/)).toBeNull();
    const nav = screen.getByRole('navigation', { name: 'Views' });
    expect(within(nav).getAllByRole('button')).toHaveLength(4);
    expect(
      within(nav)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['New Cards', 'Revision (14)', 'Practice', 'Library']);
    expect(screen.getByText('Retention Rate')).toBeTruthy();
    expect(screen.getByText('87.5%')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Search Results' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Practice' }));
    expect(screen.getByTestId('page-slot').textContent).toBe('practice:');
    const search = screen.getByRole('searchbox', { name: 'Quick search' });
    fireEvent.change(search, { target: { value: 'idiom' } });
    fireEvent.submit(search.closest('form') as HTMLFormElement);
    expect(screen.getByTestId('page-slot').textContent).toBe('library:idiom');
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    expect(screen.getByTestId('settings-slot').textContent).toBe('gemini-3.8-flash');
  });
});

describe('APP-3 & SET-5: global shortcut dispatcher', () => {
  it('dispatches customShortcuts, skips bare keys in inputs, and allows Ctrl/Alt & Escape', async () => {
    const h = createHarness({
      settings: {
        skipSplashScreen: true,
        customShortcuts: { ...SHORTCUTS, 'nav.library': 'L', 'nav.revision': 'Alt+9' },
      },
    });
    render(<App client={h.client} />);
    await screen.findByRole('navigation', { name: 'Views' });
    const chord = parseShortcutChord('Ctrl+,');
    expect(chord).toEqual({ ctrl: true, alt: false, shift: false, meta: false, key: ',' });
    expect(
      chord !== null &&
        matchesShortcutEvent(chord, new KeyboardEvent('keydown', { key: ',', ctrlKey: true })),
    ).toBe(true);
    const search = screen.getByRole('searchbox', { name: 'Quick search' });
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    expect(document.activeElement).toBe(search);
    fireEvent.keyDown(search, { key: 'l' });
    expect(screen.getByRole('main').getAttribute('data-view')).toBe('new-cards');
    fireEvent.keyDown(search, { key: '9', altKey: true });
    expect(screen.getByRole('main').getAttribute('data-view')).toBe('revision');
    fireEvent.keyDown(window, { key: 'l' });
    expect(screen.getByRole('main').getAttribute('data-view')).toBe('library');
    fireEvent.keyDown(search, { key: ',', ctrlKey: true });
    expect(screen.getByRole('dialog', { name: 'Settings' })).toBeTruthy();
    fireEvent.keyDown(search, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Settings' })).toBeNull();
  });
});

it('refreshes once at 03:00 while open and shows a dash before grading', async () => {
  vi.useFakeTimers();
  try {
    vi.setSystemTime(new Date(2026, 5, 16, 2, 59, 59));
    const opts = { settings: { skipSplashScreen: true }, statsResult: ok(STATS) };
    const h = createHarness(opts);
    await act(async () => {
      render(<App client={h.client} />);
      await Promise.resolve();
    });
    expect(screen.getByText('87.5%')).toBeTruthy();
    const tomorrow = { ...STATS, retentionRate: null, reviewedTodayCount: 0 };
    opts.statsResult = ok({ ...tomorrow, nextDueAt: new Date(Date.now() + 61000).toISOString() });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(screen.getByText('Retention Rate').parentElement?.textContent).toContain('\u2014');
    expect(h.calls.filter((c) => c.channel === 'get-dashboard-stats')).toHaveLength(2);
    opts.statsResult = ok({ ...tomorrow, dueCount: 15 });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60000);
    });
    expect(screen.getByText('Revision (15)')).toBeTruthy();
    expect(h.calls.filter((c) => c.channel === 'get-dashboard-stats')).toHaveLength(3);
  } finally {
    cleanup();
    vi.useRealTimers();
  }
});
