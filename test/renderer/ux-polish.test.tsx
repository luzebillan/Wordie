import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { App } from '../../src/renderer/App';
import type { IpcClient } from '../../src/renderer/boundary/ipc-client';
import { CardPreviewModal } from '../../src/renderer/components/CardPreviewModal';
import { ConfirmDialog } from '../../src/renderer/components/ConfirmDialog';
import { NewCardModal } from '../../src/renderer/components/NewCardModal';
import { renderSettingsModal } from '../../src/renderer/components/SettingsModal';
import { Titlebar } from '../../src/renderer/components/Titlebar';
import { ToastBanner } from '../../src/renderer/components/ToastBanner';
import { CardEditForm } from '../../src/renderer/library/CardEditForm';
import { SplashScreen } from '../../src/renderer/pages/SplashScreen';
import type { DashboardStats } from '../../src/renderer/shell/types';
import { useAppShell } from '../../src/renderer/shell/useAppShell';
import type { UsefulExpressionCard } from '../../src/shared/contracts/cards';
import type { IpcChannel, IpcChannelMap, UpdaterEvent } from '../../src/shared/contracts/ipc';
import { err, ok, type Result } from '../../src/shared/contracts/result';
import type { AppSettings, PromptId, ShortcutId } from '../../src/shared/contracts/settings';

const SHORTCUTS = Object.fromEntries(
  'nav.newCards=Ctrl+1|nav.library=Ctrl+2|nav.revision=Ctrl+3|nav.practice=Ctrl+4|nav.search=Ctrl+K|nav.settings=Ctrl+,|modal.close=Escape|card.submit=Ctrl+Enter'
    .split('|')
    .map((e) => e.split('=')),
) as Record<ShortcutId, string>;
const Z = { total: 0, due: 0, reviewedToday: 0 };
const STATS: DashboardStats = {
  dueCount: 3,
  reviewedTodayCount: 1,
  nextDueAt: null,
  retentionRate: 0.875,
  totalCards: 10,
  byKind: { useful_expression: Z, daily_word: Z, glossary: Z, ready_version: Z },
};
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
  aiKey: '',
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
const C1 = { id: 1, languagePair: 'zh-en' as const, encounterCount: 2, useCount: 1 };
const C2 = { manualReviewCount: 0, state: 0 as const, repetitions: 0, intervalDays: 0 };
const C3 = { easeFactor: 2.5, lapses: 0, nextReviewDate: ISO, createdAt: ISO, updatedAt: ISO };
const CARD: UsefulExpressionCard = {
  ...C1,
  ...C2,
  ...C3,
  kind: 'useful_expression',
  expression: 'in the nick of time',
  meaning: 'just before it is too late',
  definition: 'just before it is too late',
  style: 'Informal',
};

function createHarness() {
  const updSubs = new Set<(ev: UpdaterEvent) => void>();
  const replies: Partial<Record<IpcChannel, Result<unknown>>> = {
    ping: ok('pong'),
    'window-control': ok({ isMaximized: false }),
    'get-dashboard-stats': ok(STATS),
    'get-settings': ok({
      settings: SETTINGS,
      defaultPrompts: {} as Record<PromptId, string>,
      defaultShortcuts: SHORTCUTS,
    }),
    'find-similar-cards': ok([]),
  };
  const invoke: IpcClient['invoke'] = (ch, ...args) => {
    const r =
      replies[ch] ??
      err({ code: 'NOT_FOUND', entity: 'card', id: ch, message: `${ch}:${String(args.length)}` });
    return Promise.resolve(r as Result<IpcChannelMap[typeof ch]['res']>);
  };
  const noop = () => () => undefined;
  const client: IpcClient = {
    invoke,
    onWindowMaximized: noop,
    onUpdaterEvent: (fn) => (updSubs.add(fn), () => void updSubs.delete(fn)),
    onRevisionClozeEvent: noop,
  };
  return {
    client,
    emitUpdater: (ev: UpdaterEvent) => {
      act(() => {
        for (const fn of updSubs) fn(ev);
      });
    },
  };
}

function ToastHarness({ client }: Readonly<{ client: IpcClient }>) {
  const shell = useAppShell(client);
  const trigger = (kind: 'info' | 'error' | 'degraded') => {
    if (kind === 'info') shell.notify('info', 'Saved changes');
    else if (kind === 'error') shell.notify('error', 'Network timeout', 'LLM_UNREACHABLE');
    else shell.reportResult(ok(null, ['embedder_unavailable']));
  };
  return (
    <div>
      {(['info', 'error', 'degraded'] as const).map((k) => (
        <button
          key={k}
          type="button"
          onClick={() => {
            trigger(k);
          }}
        >
          {`Emit ${k}`}
        </button>
      ))}
      <Titlebar
        isMaximized={shell.isMaximized}
        updater={shell.updater}
        onWindowAction={() => undefined}
      />
      <ToastBanner shell={shell} />
    </div>
  );
}

const advance = (ms: number) => {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
};
const pointerTap = (down: HTMLElement, up: HTMLElement) => {
  fireEvent.pointerDown(down);
  fireEvent.pointerUp(up);
};
const clickBackdrop = (el: HTMLElement) => {
  pointerTap(el, el);
  fireEvent.click(el);
};
const clickBtn = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it('auto-dismisses info (3s) and error (5s) toasts, clears timers on dismiss/unmount, and keeps degraded/updater banners persistent', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 5, 16, 10));
  const h = createHarness();
  const { unmount } = render(<ToastHarness client={h.client} />);
  await act(async () => {
    await Promise.resolve();
  });

  // The dashboard clock stays scheduled until the shell unmounts.
  expect(vi.getTimerCount()).toBe(1);
  clickBtn('Emit info');
  expect(screen.getByText('Saved changes')).toBeTruthy();
  advance(2999);
  expect(screen.getByText('Saved changes')).toBeTruthy();
  advance(1);
  expect(screen.queryByText('Saved changes')).toBeNull();

  clickBtn('Emit error');
  expect(screen.getByRole('alert').textContent).toContain('Network timeout');
  advance(4999);
  expect(screen.getByRole('alert').textContent).toContain('Network timeout');
  advance(1);
  expect(screen.queryByRole('alert')).toBeNull();

  clickBtn('Emit info');
  expect(vi.getTimerCount()).toBe(2);
  clickBtn('Dismiss notification');
  expect(screen.queryByText('Saved changes')).toBeNull();
  expect(vi.getTimerCount()).toBe(1);

  clickBtn('Emit degraded');
  h.emitUpdater({ type: 'update-available', version: '3.1.0' });
  advance(60_000);
  expect(screen.getByText(/embedder_unavailable/)).toBeTruthy();
  expect(screen.getByTestId('updater-pill').textContent).toContain('v3.1.0 available');

  clickBtn('Emit error');
  expect(vi.getTimerCount()).toBe(2);
  unmount();
  expect(vi.getTimerCount()).toBe(0);
});

it('dismisses SettingsModal only on complete backdrop pointerdown+pointerup while preserving Escape and Close button', async () => {
  const h = createHarness();
  render(<App client={h.client} renderSettings={renderSettingsModal} />);
  await screen.findByRole('navigation', { name: 'Views' });
  clickBtn('Settings');
  const modal = await screen.findByTestId('settings-modal');
  const backdrop = modal.parentElement as HTMLElement;
  pointerTap(modal, backdrop);
  fireEvent.click(backdrop);
  expect(screen.getByTestId('settings-modal')).toBeTruthy();
  pointerTap(backdrop, backdrop);
  expect(screen.queryByTestId('settings-modal')).toBeNull();
  clickBtn('Settings');
  await screen.findByTestId('settings-modal');
  fireEvent.keyDown(window, { key: 'Escape' });
  expect(screen.queryByTestId('settings-modal')).toBeNull();
  clickBtn('Settings');
  const reopened = await screen.findByTestId('settings-modal');
  fireEvent.click(within(reopened).getByRole('button', { name: 'Close' }));
  expect(screen.queryByTestId('settings-modal')).toBeNull();
});

it('allows backdrop dismiss on pristine NewCardModal and CardEditForm but blocks it when dirty', () => {
  const h = createHarness();
  const [onCloseNew, onCloseEdit, noopAsync] = [vi.fn(), vi.fn(), vi.fn(() => Promise.resolve())];
  render(
    <NewCardModal
      client={h.client}
      onClose={onCloseNew}
      onReportResult={vi.fn()}
      onNotify={vi.fn()}
      onRefreshStats={noopAsync}
    />,
  );
  const newBack = screen.getByRole('dialog', { name: 'New expression card' });
  const exprInput = screen.getByPlaceholderText('Enter target word or phrase');
  pointerTap(exprInput, newBack);
  expect(onCloseNew).not.toHaveBeenCalled();
  clickBackdrop(newBack);
  expect(onCloseNew).toHaveBeenCalledTimes(1);
  fireEvent.change(exprInput, { target: { value: 'break the ice' } });
  clickBackdrop(newBack);
  expect(onCloseNew).toHaveBeenCalledTimes(1);
  fireEvent.change(exprInput, { target: { value: '' } });
  clickBackdrop(newBack);
  expect(onCloseNew).toHaveBeenCalledTimes(2);
  clickBtn('Close');
  fireEvent.keyDown(window, { key: 'Escape' });
  expect(onCloseNew).toHaveBeenCalledTimes(4);
  cleanup();

  render(
    <CardEditForm
      card={CARD}
      client={h.client}
      settings={SETTINGS}
      onReportResult={vi.fn()}
      onSaved={noopAsync}
      onClose={onCloseEdit}
    />,
  );
  const editBack = screen.getByTestId('card-edit-dialog');
  const editExpr = screen.getByDisplayValue('in the nick of time');
  pointerTap(editExpr, editBack);
  expect(onCloseEdit).not.toHaveBeenCalled();
  clickBackdrop(editBack);
  expect(onCloseEdit).toHaveBeenCalledTimes(1);
  fireEvent.change(editExpr, { target: { value: 'in the nick of time!' } });
  clickBackdrop(editBack);
  expect(onCloseEdit).toHaveBeenCalledTimes(1);
  fireEvent.change(editExpr, { target: { value: 'in the nick of time' } });
  clickBackdrop(editBack);
  expect(onCloseEdit).toHaveBeenCalledTimes(2);
  clickBtn('Close');
  fireEvent.keyDown(window, { key: 'Escape' });
  expect(onCloseEdit).toHaveBeenCalledTimes(4);
});

it('requires complete backdrop pointerdown+pointerup on CardPreviewModal and ConfirmDialog', () => {
  const h = createHarness();
  const [onClosePreview, onCancelConfirm] = [vi.fn(), vi.fn()];
  render(
    <CardPreviewModal
      client={h.client}
      card={CARD}
      onClose={onClosePreview}
      onReportResult={vi.fn()}
    />,
  );
  const pBack = screen.getByRole('dialog', { name: 'Card preview' });
  const pInner = screen.getByText('in the nick of time');
  pointerTap(pInner, pBack);
  fireEvent.click(pBack);
  pointerTap(pBack, pInner);
  expect(onClosePreview).not.toHaveBeenCalled();
  pointerTap(pBack, pBack);
  expect(onClosePreview).toHaveBeenCalledTimes(1);
  cleanup();

  const baseProps = {
    title: 'Delete card',
    description: 'Cannot undo.',
    onConfirm: vi.fn(),
    onCancel: onCancelConfirm,
  };
  const { rerender } = render(<ConfirmDialog {...baseProps} />);
  const cBack = screen.getByRole('alertdialog');
  pointerTap(screen.getByText('Cannot undo.'), cBack);
  fireEvent.click(cBack);
  expect(onCancelConfirm).not.toHaveBeenCalled();
  pointerTap(cBack, cBack);
  expect(onCancelConfirm).toHaveBeenCalledTimes(1);
  rerender(<ConfirmDialog {...baseProps} busy />);
  pointerTap(cBack, cBack);
  expect(onCancelConfirm).toHaveBeenCalledTimes(1);
});

it('auto-advances SplashScreen after ~2.5s and dismisses immediately on click without firing twice', () => {
  vi.useFakeTimers();
  const [onAuto, onClick, onUnmount] = [vi.fn(), vi.fn(), vi.fn()];
  render(<SplashScreen stats={STATS} now={new Date(2026, 11, 1, 9, 0)} onContinue={onAuto} />);
  const section = screen.getByLabelText('Welcome splash');
  expect(section.className).toContain('opacity-100');
  advance(2199);
  expect(section.className).toContain('opacity-100');
  expect(onAuto).not.toHaveBeenCalled();
  advance(1);
  expect(section.className).toContain('opacity-0');
  expect(onAuto).not.toHaveBeenCalled();
  advance(300);
  expect(onAuto).toHaveBeenCalledTimes(1);
  fireEvent.click(section);
  expect(onAuto).toHaveBeenCalledTimes(1);
  cleanup();

  render(<SplashScreen stats={STATS} now={new Date(2026, 11, 1, 14, 0)} onContinue={onClick} />);
  const continueBtn = screen.getByRole('button', { name: 'Continue' });
  expect(continueBtn.textContent).toBe('Click anywhere to continue');
  fireEvent.click(screen.getByLabelText('Welcome splash'));
  expect(onClick).toHaveBeenCalledTimes(1);
  fireEvent.click(continueBtn);
  advance(5000);
  expect(onClick).toHaveBeenCalledTimes(1);
  cleanup();

  const { unmount } = render(
    <SplashScreen stats={STATS} now={new Date(2026, 11, 1, 20, 0)} onContinue={onUnmount} />,
  );
  advance(1000);
  unmount();
  advance(5000);
  expect(onUnmount).not.toHaveBeenCalled();
});
