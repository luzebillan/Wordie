import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { App } from '../../src/renderer/App';
import type { IpcClient } from '../../src/renderer/boundary/ipc-client';
import type { DashboardStats } from '../../src/renderer/shell/types';
import { renderWorkspacePage } from '../../src/renderer/shell/workspaceRouter';
import type { UsefulExpressionCard } from '../../src/shared/contracts/cards';
import type { IpcChannel, IpcChannelMap } from '../../src/shared/contracts/ipc';
import { err, ok, type Result } from '../../src/shared/contracts/result';
import type { AppSettings, PromptId, ShortcutId } from '../../src/shared/contracts/settings';

const DEFAULT_SHORTCUTS: Record<ShortcutId, string> = {
  'nav.newCards': 'Ctrl+1',
  'nav.library': 'Ctrl+2',
  'nav.revision': 'Ctrl+3',
  'nav.practice': 'Ctrl+4',
  'nav.search': 'Ctrl+K',
  'nav.settings': 'Ctrl+,',
  'modal.close': 'Escape',
  'card.submit': 'Ctrl+Enter',
  'card.clear': 'Ctrl+L',
  'card.new': 'Ctrl+N',
  'practice.clear': 'Ctrl+Q',
  'revision.flip': 'Space',
  'revision.forget': 'F',
  'revision.hard': 'H',
  'revision.easy': 'E',
  'revision.undo': 'Ctrl+Z',
  'revision.shuffle': 'Ctrl+Tab',
  'revision.edit': 'Ctrl+E',
  'revision.save': 'Ctrl+S',
  'revision.cancel': 'Escape',
  'tab.usefulExpressions': 'Alt+1',
  'tab.dailyWords': 'Alt+2',
  'tab.glossary': 'Alt+3',
  'tab.readyVersions': 'Alt+4',
};
const DEFAULT_PROMPTS: Record<PromptId, string> = {
  'generate-expression': '',
  'generate-daily-word': '',
  'generate-glossary': '',
  'generate-ready-version': '',
  'generate-revision-exercise': '',
  'practice-essentials': '',
  'practice-ai-version': '',
  'rewrite-pass-a': '',
  'refine-draft-matches': '',
  'rewrite-pass-b': '',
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
  practiceUsageCount: 0,
  customPrompts: {},
  customShortcuts: DEFAULT_SHORTCUTS,
};
const K = { total: 9, due: 3, reviewedToday: 2 };
const STATS: DashboardStats = {
  dueCount: 15,
  reviewedTodayCount: 10,
  nextDueAt: null,
  retentionRate: 0.875,
  totalCards: 40,
  byKind: {
    useful_expression: { total: 15, due: 5, reviewedToday: 4 },
    daily_word: { total: 10, due: 4, reviewedToday: 3 },
    glossary: K,
    ready_version: K,
  },
};
const RANDOM_CARD: UsefulExpressionCard = {
  id: 10,
  languagePair: 'zh-en',
  expression: 'sample random phrase',
  meaning: 'Random sample',
  encounterCount: 2,
  useCount: 1,
  manualReviewCount: 3,
  state: 0,
  repetitions: 0,
  intervalDays: 0,
  easeFactor: 2.5,
  lapses: 0,
  nextReviewDate: '2026-12-01T00:00:00.000Z',
  createdAt: '2026-11-01T00:00:00.000Z',
  updatedAt: '2026-11-01T00:00:00.000Z',
  kind: 'useful_expression',
  definition: 'Random sample',
  style: 'General',
};
const SIM: UsefulExpressionCard = {
  ...RANDOM_CARD,
  id: 20,
  expression: 'break new ground',
  meaning: 'Pioneer',
  encounterCount: 4,
  manualReviewCount: 2,
};
const STATIC: Partial<Record<IpcChannel, Result<unknown>>> = {
  ping: ok('pong'),
  'get-settings': ok({
    settings: SETTINGS,
    defaultPrompts: DEFAULT_PROMPTS,
    defaultShortcuts: DEFAULT_SHORTCUTS,
  }),
  'get-dashboard-stats': ok(STATS),
  'get-taxonomy-counts': ok([]),
  'window-control': ok({ isMaximized: false }),
  'get-random-cards': ok([RANDOM_CARD]),
  'get-cards': ok([]),
  'generate-expression': ok({
    definition: 'Do something innovative',
    nuance: 'Positive',
  }),
  'generate-daily-word': ok({
    candidates: [
      { expression: 'commute', nuance: 'Daily trip' },
      { expression: 'daily trek', nuance: 'Informal' },
    ],
  }),
  'upload-local-image': ok({ imageFilename: 'img_1730000000000_deadbeef.png' }),
  'download-image': ok({ imageFilename: 'img_1730000000001_cafebabe.webp' }),
  'create-card': ok({ ...RANDOM_CARD, id: 99, expression: 'saved' }),
};

type Opts = Readonly<{
  genExpr?: Result<IpcChannelMap['generate-expression']['res']>;
  genExprPromise?: Promise<Result<IpcChannelMap['generate-expression']['res']>>;
  refinePromise?: Promise<Result<readonly number[]>>;
  degraded?: boolean;
}>;
type Call = Readonly<{ channel: IpcChannel; payload: unknown }>;

function createHarness(opts?: Opts) {
  const calls: Call[] = [];
  let sim = SIM;
  const noop = () => () => undefined;
  const resolve = (ch: IpcChannel, p: unknown): Result<unknown> => {
    if (ch === 'generate-expression' && opts?.genExpr !== undefined) return opts.genExpr;
    if (ch === 'save-settings') return ok({ ...SETTINGS, ...(p as Partial<AppSettings>) });
    if (ch === 'refine-draft-matches')
      return ok((p as { ids: number[] }).ids, ['refinement_unavailable']);

    if (ch === 'match-draft') {
      const req = p as IpcChannelMap['match-draft']['req'];
      const items = [
        {
          card: sim,
          exact: req.terms.includes(sim.expression),
          similarity: req.semantic ? 0.84 : null,
        },
      ];
      return opts?.degraded === true ? ok(items, ['embedder_unavailable']) : ok(items);
    }
    if (ch === 'increment-card-counter') {
      const { counter } = p as IpcChannelMap['increment-card-counter']['req'];
      return ok((sim = { ...sim, [counter]: sim[counter] + 1 }));
    }
    return STATIC[ch] ?? err({ code: 'NOT_FOUND', entity: 'card', id: ch, message: ch });
  };
  const invoke: IpcClient['invoke'] = (ch, ...args) => {
    calls.push({ channel: ch, payload: args[0] });
    if (ch === 'refine-draft-matches' && opts?.refinePromise !== undefined)
      return opts.refinePromise;
    if (ch === 'generate-expression' && opts?.genExprPromise !== undefined) {
      return opts.genExprPromise;
    }
    return Promise.resolve(resolve(ch, args[0]) as Result<IpcChannelMap[typeof ch]['res']>);
  };
  return {
    client: { invoke, onWindowMaximized: noop, onUpdaterEvent: noop, onRevisionClozeEvent: noop },
    calls,
  };
}

const fill = (l: string, v: string) =>
  fireEvent.change(screen.getByLabelText(l), { target: { value: v } });
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const byId = (id: string) => screen.getByTestId(id);
const findId = (id: string) => screen.findByTestId(id);
const altTab = (key: string) => fireEvent.keyDown(window, { key, altKey: true });
const expectCreated = (calls: readonly Call[], payload: unknown) =>
  waitFor(() => {
    expect(calls).toContainEqual({ channel: 'create-card', payload });
  });
async function openNewCards(opts?: Opts) {
  const h = createHarness(opts);
  render(<App client={h.client} renderPage={renderWorkspacePage} />);
  await screen.findByText('Start typing to check for similar cards.');
  return h;
}
afterEach(cleanup);

describe('NEW-1 & NEW-2: tabs, shortcuts, and UsefulExpressionsForm', () => {
  it('shows counts, switches tabs, AI-fills, clears, saves via Ctrl+Enter, and survives LLM error', async () => {
    const { calls } = await openNewCards();
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual([
      'Useful Expressions',
      'Glossary',
      'Daily Words',
      'Ready Versions',
    ]);
    expect(screen.queryByLabelText(/Examples/)).toBeNull();
    altTab('3');
    expect(screen.getByRole('tab', { name: /Glossary/ }).getAttribute('aria-selected')).toBe(
      'true',
    );
    altTab('4');
    expect(screen.getByRole('tab', { name: /Ready Versions/ }).getAttribute('aria-selected')).toBe(
      'true',
    );
    altTab('1');
    const expr = screen.getByLabelText<HTMLInputElement>('Front Side');
    fireEvent.click(screen.getByRole('radio', { name: 'Formal' }));
    fill('Front Side', 'break new ground');
    expect(screen.getByLabelText('Context').getAttribute('placeholder')).toMatch(/^\(Optional\) /);
    expect(screen.getByLabelText('Nuance').getAttribute('placeholder')).toMatch(/^\(Optional\) /);
    fill('Context', 'research');
    fireEvent.keyDown(expr, { key: 'Enter', ctrlKey: true });
    expect(await screen.findByDisplayValue('Do something innovative')).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'Formal' }).getAttribute('aria-checked')).toBe('true');
    fireEvent.keyDown(expr, { key: 'l', ctrlKey: true });
    expect(expr.value).toBe('');
    fill('Front Side', 'cut corners');
    fill('Back Side', 'Skip steps');
    fireEvent.keyDown(expr, { key: 'Enter', ctrlKey: true });
    const usefulCard = {
      kind: 'useful_expression',
      expression: 'cut corners',
      definition: 'Skip steps',
      style: 'General',
    };
    await expectCreated(calls, usefulCard);
    expect(expr.value).toBe('');
    cleanup();
    const fail = err({
      code: 'LLM_UNREACHABLE' as const,
      endpoint: 'https://bboluo.com/v1',
      statusCode: 503,
      message: 'Offline',
    });
    const h2 = await openNewCards({ genExpr: fail });
    fill('Front Side', 'hand in hand');
    fireEvent.click(screen.getByRole('button', { name: /^Back Side/ }));
    expect((await findId('new-card-form-error')).textContent).toContain('LLM_UNREACHABLE');
    fill('Back Side', 'Linked');
    fireEvent.click(screen.getByRole('radio', { name: 'Informal' }));
    fireEvent.click(screen.getByRole('button', { name: /^Save Card/ }));
    const manualCard = {
      kind: 'useful_expression',
      expression: 'hand in hand',
      definition: 'Linked',
      style: 'Informal',
    };
    await expectCreated(h2.calls, manualCard);
  });
});

describe('DW-1..2 & NEW-3..4: DailyWordsForm and FuzzyMatchList', () => {
  it('handles candidates, images, local matching, preview, degraded banner, and Encounter +1', async () => {
    const { calls } = await openNewCards({ degraded: true });
    expect(calls.some((c) => c.channel === 'get-random-cards')).toBe(false);
    expect(screen.queryByText('Random Cards')).toBeNull();
    fill('Front Side', 'break new ground');
    expect(await screen.findByText('break new ground')).toBeTruthy();
    expect(screen.getByText(/embedder_unavailable/)).toBeTruthy();
    expect(screen.getByText('Exact match')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Use \+1 for/ })).toBeNull();
    click('Preview break new ground');
    expect(await screen.findByRole('dialog', { name: 'Card preview' })).toBeTruthy();
    click('Close');
    click('Encounter +1 for break new ground');
    expect(await screen.findByText('Encounter 5 +1')).toBeTruthy();
    const bumped = calls
      .filter((c) => c.channel === 'increment-card-counter')
      .map((c) => c.payload);
    const inc = (counter: string) => ({ id: 20, counter });
    expect(bumped).toEqual([inc('encounterCount')]);
    altTab('2');
    expect(screen.getByRole('group', { name: 'English' })).toBeTruthy();
    expect(screen.getByRole('group', { name: 'Image' })).toBeTruthy();
    fill('Chinese', '通勤');
    fireEvent.click(screen.getByRole('button', { name: /^Back Side/ }));
    expect(await screen.findByDisplayValue('commute')).toBeTruthy();
    expect(screen.getByText('Daily trip')).toBeTruthy();
    click('Add Candidate');
    fill('Candidate 2', 'work trip');
    fireEvent.click(screen.getByRole('button', { name: /daily trek/ }));
    expect(screen.getByLabelText<HTMLInputElement>('Candidate 1').value).toBe('daily trek');
    fireEvent.click(screen.getByRole('button', { name: /commute/ }));
    click('Add Candidate');
    click('Remove candidate 3');
    fill('Local image path', 'C:\\photos\\train.png');
    click('Upload Local Image');
    expect((await findId('daily-word-image')).textContent).toContain('deadbeef.png');
    expect(
      screen.getByAltText<HTMLImageElement>('Daily word visual').getAttribute('src'),
    ).toContain('local-asset://');
    click('Clear Image');
    expect(screen.queryByTestId('daily-word-image')).toBeNull();
    fill('Remote image URL', 'https://example.com/train.webp');
    click('Download Image');
    expect((await findId('daily-word-image')).textContent).toContain('cafebabe.webp');
    fireEvent.click(screen.getByRole('button', { name: /^Save Card/ }));
    const dailyCard = {
      kind: 'daily_word',
      promptZh: '通勤',
      candidates: ['commute', 'work trip'],
      imageFilename: 'img_1730000000001_cafebabe.webp',
    };
    await expectCreated(calls, dailyCard);
  });
});

describe('NEW-5: draft persistence across tabs, views, and in-flight AI requests', () => {
  it('preserves drafts and active tab across view/tab switches, shows draft dots, and resets per tab', async () => {
    const { calls } = await openNewCards();
    expect(screen.queryByTestId('nav-new-cards-draft-dot')).toBeNull();
    expect(screen.queryByTestId('tab-draft-dot-useful_expression')).toBeNull();

    fill('Front Side', 'on the same page');
    fill('Back Side', 'Sharing the same understanding');
    expect(byId('tab-draft-dot-useful_expression')).toBeTruthy();
    expect(byId('nav-new-cards-draft-dot')).toBeTruthy();

    altTab('2');
    fill('Chinese', '通勤');
    fill('Candidate 1', 'commute');
    click('Add Candidate');
    fill('Candidate 2', 'daily trip');
    expect(byId('tab-draft-dot-useful_expression')).toBeTruthy();
    expect(byId('tab-draft-dot-daily_word')).toBeTruthy();

    click('Library');
    expect(screen.queryByLabelText('Chinese')).toBeNull();
    expect(byId('nav-new-cards-draft-dot')).toBeTruthy();

    click('New Cards');
    expect(screen.getByRole('tab', { name: /Daily Words/ }).getAttribute('aria-selected')).toBe(
      'true',
    );
    expect(screen.getByLabelText<HTMLInputElement>('Chinese').value).toBe('通勤');
    expect(screen.getByLabelText<HTMLInputElement>('Candidate 1').value).toBe('commute');
    expect(screen.getByLabelText<HTMLInputElement>('Candidate 2').value).toBe('daily trip');
    click('Add Candidate');
    fill('Candidate 3', 'work run');

    altTab('1');
    expect(screen.getByLabelText<HTMLInputElement>('Front Side').value).toBe('on the same page');
    expect(screen.getByLabelText<HTMLTextAreaElement>('Back Side').value).toBe(
      'Sharing the same understanding',
    );

    click('Clear');
    expect(screen.queryByTestId('tab-draft-dot-useful_expression')).toBeNull();
    expect(byId('tab-draft-dot-daily_word')).toBeTruthy();
    expect(byId('nav-new-cards-draft-dot')).toBeTruthy();

    altTab('2');
    fireEvent.click(screen.getByRole('button', { name: /^Save Card/ }));
    await expectCreated(calls, {
      kind: 'daily_word',
      promptZh: '通勤',
      candidates: ['commute', 'daily trip', 'work run'],
    });
    expect(screen.queryByTestId('tab-draft-dot-daily_word')).toBeNull();
    expect(screen.queryByTestId('nav-new-cards-draft-dot')).toBeNull();
  });

  it('keeps in-flight AI Assist state and populates draft if resolved while away', async () => {
    let resolveAi!: (res: Result<IpcChannelMap['generate-expression']['res']>) => void;
    const genExprPromise = new Promise<Result<IpcChannelMap['generate-expression']['res']>>(
      (resolve) => {
        resolveAi = resolve;
      },
    );
    await openNewCards({ genExprPromise });
    fill('Front Side', 'break new ground');
    fireEvent.click(screen.getByRole('button', { name: /^Back Side/ }));
    expect(screen.getByRole('button', { name: 'Generating...' }).hasAttribute('disabled')).toBe(
      true,
    );

    click('Library');
    click('New Cards');
    expect(screen.getByRole('button', { name: 'Generating...' }).hasAttribute('disabled')).toBe(
      true,
    );

    click('Library');
    resolveAi(
      ok({
        definition: 'Innovate meaningfully',
        nuance: 'Positive',
      }),
    );
    await Promise.resolve();
    click('New Cards');
    expect(await screen.findByDisplayValue('Innovate meaningfully')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Back Side' })).toBeTruthy();
  });
});

it('generates from an image alone, submits only the first recommendation, and accepts text with an image', async () => {
  const { calls } = await openNewCards();
  altTab('2');
  fill('Local image path', 'train.png');
  click('Upload Local Image');
  await findId('daily-word-image');
  const imageFilename = 'img_1730000000000_deadbeef.png';
  const submit = () => fireEvent.keyDown(window, { key: 'Enter', ctrlKey: true });
  submit();
  await screen.findByDisplayValue('commute');
  expect(calls).toContainEqual({
    channel: 'generate-daily-word',
    payload: { promptZh: '', imageFilename },
  });
  expect(screen.queryByLabelText('Candidate 2')).toBeNull();
  fill('Chinese', 'train');
  fireEvent.click(screen.getByRole('button', { name: /^Back Side/ }));
  await waitFor(() => {
    expect(calls).toContainEqual({
      channel: 'generate-daily-word',
      payload: { promptZh: 'train', imageFilename },
    });
  });
  fill('Chinese', '');
  submit();
  await expectCreated(calls, { kind: 'daily_word', imageFilename, candidates: ['commute'] });
});

it('keeps refinement opt-in, runs once per generation and preserves local matches on failure', async () => {
  const { calls } = await openNewCards();
  const toggle = screen.getByRole<HTMLInputElement>('switch', { name: 'LLM Refinement' });
  const requests = () => calls.filter((c) => c.channel === 'refine-draft-matches');
  expect(toggle.checked).toBe(false);
  fill('Front Side', 'pioneer');
  await findId('fuzzy-card-20');
  expect(calls.find((c) => c.channel === 'match-draft')?.payload).toMatchObject({
    semantic: false,
  });
  fireEvent.click(toggle);
  await screen.findByText(/Refinement unavailable/);
  expect(requests()).toHaveLength(1);
  expect(calls).toContainEqual({ channel: 'save-settings', payload: { llmRefinement: true } });
  expect(byId('fuzzy-card-20')).toBeTruthy();
  fill('Front Side', 'pioneering');
  await findId('fuzzy-card-20');
  expect(requests()).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: /^Back Side/ }));
  await screen.findByText(/Refinement unavailable/);
  expect(requests()).toHaveLength(2);
  expect(calls.filter((c) => c.channel === 'match-draft').at(-1)?.payload).toMatchObject({
    semantic: true,
  });
  fill('Front Side', 'break new ground');
  await screen.findByText('Exact match');
  fireEvent.click(toggle);
  await waitFor(() => {
    expect(toggle.checked).toBe(false);
  });
  fireEvent.click(toggle);
  await waitFor(() => {
    expect(toggle.checked).toBe(true);
  });
  expect(requests()).toHaveLength(2);
  fireEvent.click(screen.getByRole('button', { name: /^Save Card/ }));
  await screen.findByText('Start typing to check for similar cards.');
  expect(calls.some((c) => c.channel === 'get-random-cards')).toBe(false);
});

it('ignores late refinement after editing the draft', async () => {
  let release!: (v: Result<readonly number[]>) => void;
  const refinePromise = new Promise<Result<readonly number[]>>((resolve) => {
    release = resolve;
  });
  const { calls } = await openNewCards({ refinePromise });
  fill('Front Side', 'pioneer');
  await findId('fuzzy-card-20');
  fireEvent.click(screen.getByRole('switch', { name: 'LLM Refinement' }));
  await screen.findByRole('status', { name: 'Refining' });
  fill('Front Side', 'pioneers');
  await findId('fuzzy-card-20');
  await act(async () => {
    release(ok([20], ['refinement_unavailable']));
    await refinePromise;
  });
  expect(screen.queryByText(/Refinement unavailable/)).toBeNull();
  expect(calls.filter((c) => c.channel === 'refine-draft-matches')).toHaveLength(1);
});
