import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { App } from '../../src/renderer/App';
import type { IpcClient } from '../../src/renderer/boundary/ipc-client';
import type { DashboardStats } from '../../src/renderer/shell/types';
import { renderWorkspacePage } from '../../src/renderer/shell/workspaceRouter';
import type { CardEntity, DailyWordCard, GlossaryCard } from '../../src/shared/contracts/cards';
import type {
  IpcChannel,
  IpcChannelMap,
  PracticeRewriteResponse,
} from '../../src/shared/contracts/ipc';
import { err, ok, type Result } from '../../src/shared/contracts/result';
import { mockQueryLibraryCards } from './library-query-mock';
import type { AppSettings, PromptId, ShortcutId } from '../../src/shared/contracts/settings';

const ISO = '2026-11-01T00:00:00.000Z';
const SHORTCUTS = {
  'nav.newCards': 'Ctrl+1',
  'nav.library': 'Ctrl+2',
  'nav.revision': 'Ctrl+3',
  'nav.practice': 'Ctrl+4',
  'nav.search': 'Ctrl+K',
  'nav.settings': 'Ctrl+,',
  'modal.close': 'Escape',
  'practice.clear': 'Ctrl+Q',
  'card.new': 'Ctrl+N',
  'revision.flip': 'Space',
  'revision.forget': 'F',
  'revision.hard': 'H',
  'revision.easy': 'E',
  'revision.undo': 'Ctrl+Z',
  'revision.shuffle': 'Ctrl+Tab',
  'revision.edit': 'Ctrl+E',
  'revision.save': 'Ctrl+S',
  'revision.cancel': 'Escape',
} as Record<ShortcutId, string>;

const SETTINGS: AppSettings = {
  skipSplashScreen: true,
  theme: 'light',
  themeColor: 'monochrome',
  autoDownloadUpdates: false,
  sketchEngineUrl: '',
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
  aiKey: 'k',
  aiModel: 'gemini-3.8-flash',
  semanticMatchDistance: 1.4,
  rewriteMaxCandidates: 100,
  rewriteMinSimilarity: null,
  developerMode: false,
  showPipelineInspector: false,
  llmRefinement: false,
  practiceUsageCount: 2,
  customPrompts: {},
  customShortcuts: SHORTCUTS,
};

const BASE = {
  languagePair: 'zh-en' as const,
  encounterCount: 1,
  useCount: 0,
  manualReviewCount: 0,
  state: 0 as const,
  repetitions: 0,
  intervalDays: 0,
  easeFactor: 2.5,
  lapses: 0,
  nextReviewDate: ISO,
  createdAt: ISO,
  updatedAt: ISO,
};

const CARD_1: DailyWordCard = {
  ...BASE,
  id: 1,
  kind: 'daily_word',
  expression: 'commute',
  meaning: '通勤',
  promptZh: '通勤',
  candidates: ['commute'],
};

const CARD_2: GlossaryCard = {
  ...BASE,
  id: 2,
  kind: 'glossary',
  expression: 'yield curve',
  meaning: '收益率曲线',
  termCn: '收益率曲线',
  termEn: 'yield curve',
  defCn: '不同期限利率曲线',
  defEn: 'Interest rates across maturities',
  tags: [{ domain: 'Finance', field: 'Markets' }],
};

const REWRITE_RES: PracticeRewriteResponse = {
  originalDraft: 'Team meet often to start talks.',
  correctedDraft: 'Teams meet often to start talks.',
  corrections: [
    {
      kind: 'correction',
      span: 'Team meet',
      start: 0,
      end: 9,
      replacement: 'Teams meet',
      explanation: 'Agreement',
    },
  ],
  vocabularyEdits: [
    {
      kind: 'vocabulary',
      span: 'start talks',
      start: 20,
      end: 31,
      replacement: 'get on the same page',
      cardId: 1,
      explanation: 'idiomatic',
    },
  ],
  diagnostics: {
    candidateCount: 1,
    rejectedByValidator: {
      rw21aSpanMissing: 0,
      rw21bNoOp: 0,
      rw21cCardMismatch: 0,
      rw22AlreadyUsed: 0,
      overlappingSpan: 0,
    },
  },
};

function makeStats(total: number, due: number): DashboardStats {
  const z = { total: 0, due: 0, reviewedToday: 0 };
  return {
    totalCards: total,
    dueCount: due,
    reviewedTodayCount: 0,
    nextDueAt: null,
    retentionRate: null,
    byKind: { useful_expression: z, daily_word: z, glossary: z, ready_version: z },
  };
}

function createHarness(opts?: {
  cards?: CardEntity[];
  dueCards?: CardEntity[];
  rewritePromise?: () => Promise<Result<PracticeRewriteResponse>>;
}) {
  let cards: CardEntity[] = opts?.cards ?? [CARD_1, CARD_2];
  let dueCards: CardEntity[] = opts?.dueCards ?? [CARD_1, CARD_2];
  let usageCount = SETTINGS.practiceUsageCount;
  let dueFetches = 0;
  let cardFetches = 0;

  const handlers: Partial<Record<IpcChannel, (payload: unknown) => Promise<Result<unknown>>>> = {
    ping: () => Promise.resolve(ok('pong')),
    'window-control': () => Promise.resolve(ok({ isMaximized: false })),
    'get-settings': () =>
      Promise.resolve(
        ok({
          settings: { ...SETTINGS, practiceUsageCount: usageCount },
          defaultPrompts: {} as Record<PromptId, string>,
          defaultShortcuts: SHORTCUTS,
        }),
      ),
    'save-settings': (payload) => {
      const patch = payload as IpcChannelMap['save-settings']['req'];
      if (patch.practiceUsageCount !== undefined) usageCount = patch.practiceUsageCount;
      return Promise.resolve(ok({ ...SETTINGS, practiceUsageCount: usageCount }));
    },
    'get-dashboard-stats': () => Promise.resolve(ok(makeStats(cards.length, dueCards.length))),
    'get-cards': () => {
      cardFetches += 1;
      return Promise.resolve(ok(cards));
    },
    'query-library-cards': (payload) => {
      cardFetches += 1;
      return Promise.resolve(
        ok(
          mockQueryLibraryCards(
            cards,
            payload as IpcChannelMap['query-library-cards']['req'],
            '2099-01-01T00:00:00.000Z',
          ),
        ),
      );
    },
    'get-taxonomy-counts': () =>
      Promise.resolve(ok([{ domain: 'Finance', field: 'Markets', cardCount: 1 }])),
    'search-cards': () => Promise.resolve(ok(cards)),
    'get-due-cards': () => {
      dueFetches += 1;
      return Promise.resolve(ok(dueCards));
    },
    'sync-revision-prefetch': () => Promise.resolve(ok({ entries: [], circuitPaused: false })),
    'review-card': (payload) => {
      const req = payload as IpcChannelMap['review-card']['req'];
      const card = dueCards.find((c) => c.id === req.id) ?? CARD_1;
      const requeueInSession = req.rating === 'forgot';
      if (!requeueInSession) dueCards = dueCards.filter((c) => c.id !== req.id);
      return Promise.resolve(ok({ card, reviewLogId: 99, requeueInSession }));
    },
    'practice-rewrite': () =>
      opts?.rewritePromise !== undefined ? opts.rewritePromise() : Promise.resolve(ok(REWRITE_RES)),
  };

  const client: IpcClient = {
    invoke: <C extends IpcChannel>(
      channel: C,
      ...args: [undefined] extends [IpcChannelMap[C]['req']]
        ? []
        : [payload: IpcChannelMap[C]['req']]
    ) => {
      const fn = handlers[channel];
      if (fn !== undefined) return fn(args[0]) as Promise<Result<IpcChannelMap[C]['res']>>;
      return Promise.resolve(
        err({ code: 'NOT_FOUND', entity: 'card', id: channel, message: channel }),
      );
    },
    onWindowMaximized: () => () => undefined,
    onUpdaterEvent: () => () => undefined,
    onRevisionClozeEvent: () => () => undefined,
  };

  return {
    client,
    setCards: (next: CardEntity[]) => {
      cards = next;
    },
    setDueCards: (next: CardEntity[]) => {
      dueCards = next;
    },
    getDueFetches: () => dueFetches,
    getCardFetches: () => cardFetches,
  };
}

const nav = (label: string) => {
  fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${label}`) }));
};

afterEach(cleanup);

describe('Cross-view state persistence', () => {
  it('preserves Practice draft, active tab, Rewrite result, and in-flight LLM request with sidebar indicator', async () => {
    let resolveRewrite!: (res: Result<PracticeRewriteResponse>) => void;
    const pending = new Promise<Result<PracticeRewriteResponse>>((resolve) => {
      resolveRewrite = resolve;
    });
    const h = createHarness({ rewritePromise: () => pending });
    render(<App client={h.client} renderPage={renderWorkspacePage} />);
    await screen.findByRole('navigation', { name: 'Views' });

    expect(screen.queryByTestId('nav-practice-draft-dot')).toBeNull();
    expect(screen.queryByTestId('nav-practice-running-dot')).toBeNull();

    nav('Practice');
    const draftBox = await screen.findByRole<HTMLTextAreaElement>('textbox', {
      name: 'Practice draft',
    });
    fireEvent.change(draftBox, { target: { value: 'We need to align the plan.' } });
    expect(screen.getByTestId('nav-practice-draft-dot')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Run Rewrite' }));
    expect(screen.getByTestId('nav-practice-running-dot')).toBeTruthy();

    nav('Library');
    await screen.findByTestId('library-grid');
    expect(screen.getByTestId('nav-practice-running-dot')).toBeTruthy();

    await act(async () => {
      resolveRewrite(ok(REWRITE_RES));
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(screen.queryByTestId('nav-practice-running-dot')).toBeNull();
    });
    expect(screen.getByTestId('nav-practice-draft-dot')).toBeTruthy();

    nav('Practice');
    expect(
      (await screen.findByRole<HTMLTextAreaElement>('textbox', { name: 'Practice draft' })).value,
    ).toBe('We need to align the plan.');
    expect(screen.getAllByText(/get on the same page/).length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(screen.queryByTestId('nav-practice-draft-dot')).toBeNull();
  });

  it('preserves Library layout and filters across navigation while refreshing card data on return', async () => {
    const h = createHarness({ cards: [CARD_1, CARD_2] });
    render(<App client={h.client} renderPage={renderWorkspacePage} />);
    await screen.findByRole('navigation', { name: 'Views' });

    nav('Library');
    await screen.findByTestId('library-grid');
    fireEvent.click(screen.getByRole('button', { name: 'Table' }));
    await screen.findByTestId('library-table');
    fireEvent.click(screen.getByLabelText('Filter by card kind'));
    fireEvent.click(screen.getByRole('option', { name: 'Glossary' }));
    await waitFor(() => {
      expect(screen.queryByText('commute')).toBeNull();
    });
    expect(screen.getByText('yield curve')).toBeTruthy();
    const fetchesBefore = h.getCardFetches();

    const CARD_3: GlossaryCard = {
      ...CARD_2,
      id: 3,
      expression: 'bond spread',
      termEn: 'bond spread',
    };
    h.setCards([CARD_1, CARD_2, CARD_3]);

    nav('Practice');
    await screen.findByRole('textbox', { name: 'Practice draft' });
    nav('Library');

    expect(await screen.findByTestId('library-table')).toBeTruthy();
    expect(await screen.findByText('bond spread')).toBeTruthy();
    expect(screen.queryByText('commute')).toBeNull();
    expect(h.getCardFetches()).toBeGreaterThan(fetchesBefore);
  });

  it('preserves active Revision session (including requeued cards) and reloads when returning to an empty queue', async () => {
    const h = createHarness({ dueCards: [CARD_1, CARD_2] });
    render(<App client={h.client} renderPage={renderWorkspacePage} />);
    await screen.findByRole('navigation', { name: 'Views' });

    nav('Revision');
    await screen.findByTestId('revision-card-1');
    expect(h.getDueFetches()).toBe(1);

    fireEvent.keyDown(window, { key: ' ' });
    await screen.findByTestId('revision-answer');
    fireEvent.keyDown(window, { key: 'f' });
    await screen.findByTestId('revision-card-2');

    nav('Practice');
    await screen.findByRole('textbox', { name: 'Practice draft' });
    nav('Revision');

    expect(await screen.findByTestId('revision-card-2')).toBeTruthy();
    expect(h.getDueFetches()).toBe(1);
    expect(screen.getByTestId('revision-remaining').textContent).toBe('Remaining: 2');

    // Finish both remaining cards so queue becomes empty
    fireEvent.keyDown(window, { key: ' ' });
    fireEvent.keyDown(window, { key: ' ' });
    await screen.findByTestId('revision-card-1');
    fireEvent.keyDown(window, { key: ' ' });
    fireEvent.keyDown(window, { key: ' ' });
    await screen.findByTestId('revision-empty');

    // Leaving an empty queue and returning reloads newly due cards
    h.setDueCards([CARD_2]);
    nav('Practice');
    await screen.findByRole('textbox', { name: 'Practice draft' });
    nav('Revision');

    expect(await screen.findByTestId('revision-card-2')).toBeTruthy();
    expect(h.getDueFetches()).toBe(2);
  });
});
