import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { App } from '../../src/renderer/App';
import type { IpcClient } from '../../src/renderer/boundary/ipc-client';
import type { DashboardStats } from '../../src/renderer/shell/types';
import { renderWorkspacePage } from '../../src/renderer/shell/workspaceRouter';
import type { UsefulExpressionCard } from '../../src/shared/contracts/cards';
import type {
  IpcChannel,
  IpcChannelMap,
  PracticeRewriteResponse,
} from '../../src/shared/contracts/ipc';
import { err, ok, type Result } from '../../src/shared/contracts/result';
import type {
  ProbeRewriteCardResponse,
  RewritePipelineTrace,
} from '../../src/shared/contracts/rewrite-trace';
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
const makeSettings = (practiceUsageCount: number): AppSettings => ({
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
  practiceUsageCount,
  customPrompts: {},
  customShortcuts: DEFAULT_SHORTCUTS,
});
const ALPHA_CARD: UsefulExpressionCard = {
  id: 101,
  languagePair: 'zh-en',
  expression: 'alpha idiom',
  meaning: 'synthetic meaning',
  encounterCount: 4,
  useCount: 2,
  manualReviewCount: 1,
  state: 0,
  repetitions: 0,
  intervalDays: 0,
  easeFactor: 2.5,
  lapses: 0,
  nextReviewDate: '2026-12-01T00:00:00.000Z',
  createdAt: '2026-11-01T00:00:00.000Z',
  updatedAt: '2026-11-01T00:00:00.000Z',
  kind: 'useful_expression',
  definition: 'To start talks smoothly',
  nuance: 'Friendly',
  style: 'Informal',
};
const K = { total: 1, due: 1, reviewedToday: 0 };
const STATS: DashboardStats = {
  dueCount: 4,
  reviewedTodayCount: 2,
  nextDueAt: null,
  retentionRate: 0.875,
  totalCards: 4,
  byKind: { useful_expression: K, daily_word: K, glossary: K, ready_version: K },
};
const SIM_CARD = { ...ALPHA_CARD, id: 103, expression: 'gamma term' };
const SAMPLE_TRACE: RewritePipelineTrace = {
  passA: {
    model: 'gemini-3.8-flash',
    latencyMs: 120,
    tokensUsed: 410,
    attempts: 1,
    isCustomPrompt: false,
    intents: [
      {
        span: 'start talks',
        plainMeaning: 'initiate a discussion',
        synonyms: ['alpha idiom'],
        status: 'kept',
        spanLemmas: ['start', 'talk'],
      },
    ],
  },
  retrieval: {
    limits: { rewriteMaxCandidates: 137, rewriteMinSimilarity: 35 },
    mode: 'p2_union_synonyms',
    bankSize: 4,
    bankByKind: { useful_expression: 4, daily_word: 0, glossary: 0, ready_version: 0 },
    latencyMs: 15,
    perQueryTopMatches: [
      {
        queryIndex: 0,
        querySpan: 'start talks',
        embeddedText: 'initiate a discussion',
        synonyms: ['alpha idiom'],
        excludedByOverlapCount: 0,
        topMatches: [
          {
            id: 101,
            kind: 'useful_expression',
            expression: 'alpha idiom',
            meaning: 'synthetic meaning',
            score: 0.8921,
            matchesSynonym: true,
            selectedInFinalPool: true,
            finalPoolRank: 1,
          },
        ],
      },
    ],
    candidates: [
      {
        rank: 1,
        channel: 'dense_top20',
        id: 101,
        kind: 'useful_expression',
        expression: 'alpha idiom',
        meaning: 'synthetic meaning',
        bestScore: 0.8921,
        bestQueryIndex: 0,
        bestQuerySpan: 'start talks',
        matchesSynonym: true,
        cardLemmas: ['alpha', 'idiom'],
      },
    ],
  },
  passB: {
    skipped: false,
    llm: {
      model: 'gemini-3.8-flash',
      latencyMs: 180,
      tokensUsed: 620,
      attempts: 1,
      isCustomPrompt: false,
    },
    rawEdits: [
      {
        span: 'start talks',
        replacement: 'use an alpha idiom',
        cardId: 101,
        explanation: 'Saved',
      },
    ],
  },
  validation: {
    decisions: [
      {
        edit: {
          span: 'start talks',
          replacement: 'use an alpha idiom',
          cardId: 101,
          explanation: 'Saved',
        },
        cardExpression: 'alpha idiom',
        accepted: true,
        spanLemmas: ['start', 'talk'],
        replacementLemmas: ['use', 'alpha', 'idiom'],
        cardLemmas: ['alpha', 'idiom'],
      },
    ],
  },
};
const PROBE_OK: ProbeRewriteCardResponse = {
  mode: 'p2_union_synonyms',
  bankSize: 4,
  totalMatchedInBank: 1,
  items: [
    {
      id: 101,
      kind: 'useful_expression',
      expression: 'alpha idiom',
      meaning: 'synthetic meaning',
      cardLemmas: ['alpha', 'idiom'],
      fate: 'accepted',
      globalEligibleRank: 1,
      totalEligibleCards: 4,
      finalPoolRank: 1,
      channel: 'dense_top20',
      bestScore: 0.8921,
      bestQuerySpan: 'start talks',
      bestQueryEmbeddedText: 'initiate a discussion',
      matchesSynonym: true,
      matchedSynonyms: ['alpha idiom'],
      excludedQuerySpans: [],
    },
  ],
};
const REWRITE_OK: PracticeRewriteResponse = {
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
      replacement: 'use an alpha idiom',
      cardId: 101,
      explanation: 'Saved',
    },
  ],
  diagnostics: {
    candidateCount: 3,
    rejectedByValidator: {
      rw21aSpanMissing: 0,
      rw21bNoOp: 0,
      rw21cCardMismatch: 0,
      rw22AlreadyUsed: 0,
      overlappingSpan: 0,
    },
  },
  trace: SAMPLE_TRACE,
};
const STATIC_HANDLERS: Partial<Record<IpcChannel, Result<unknown>>> = {
  ping: ok('pong'),
  'get-dashboard-stats': ok(STATS),
  'window-control': ok({ isMaximized: false }),
  'get-card': ok(ALPHA_CARD),
  'practice-essentials': ok({
    correctedText: 'Teams meet often.',
    issues: [],
  }),
  'practice-ai-version': ok({
    rewrittenText: 'Teams convene regularly.',
    keyImprovements: [{ original: 'start talks', improved: 'open talks', reason: 'Register' }],
  }),
  'find-similar-cards': ok([{ card: SIM_CARD, similarity: 0.87 }]),
  'increment-card-counter': ok({ ...ALPHA_CARD, useCount: 3 }),
  'generate-expression': ok({ definition: 'Generated def', style: 'Formal' }),
  'create-card': ok({ ...ALPHA_CARD, id: 200 }),
  'probe-rewrite-card': ok(PROBE_OK),
};

type Opts = Readonly<{
  inspector?: boolean;
  usageCount?: number;
  rewrite?: Result<PracticeRewriteResponse>;
}>;

function createHarness(opts?: Opts) {
  const calls: Array<{ channel: IpcChannel; payload: unknown }> = [];
  let settings = {
    ...makeSettings(opts?.usageCount ?? 0),
    developerMode: opts?.inspector === true,
    showPipelineInspector: opts?.inspector === true,
  };
  const sub = () => () => undefined;
  const dispatch = (ch: IpcChannel, p: unknown): Result<unknown> => {
    if (ch === 'get-settings')
      return ok({ settings, defaultPrompts: DEFAULT_PROMPTS, defaultShortcuts: DEFAULT_SHORTCUTS });
    if (ch === 'save-settings') {
      settings = { ...settings, ...(p as Partial<AppSettings>) };
      return ok(settings);
    }
    if (ch === 'practice-rewrite') return opts?.rewrite ?? ok(REWRITE_OK);
    return STATIC_HANDLERS[ch] ?? err({ code: 'NOT_FOUND', entity: 'card', id: ch, message: ch });
  };
  const client: IpcClient = {
    invoke: <C extends IpcChannel>(
      channel: C,
      ...args: [undefined] extends [IpcChannelMap[C]['req']] ? [] : [IpcChannelMap[C]['req']]
    ) => {
      calls.push({ channel, payload: args[0] });
      return Promise.resolve(dispatch(channel, args[0]) as Result<IpcChannelMap[C]['res']>);
    },
    onWindowMaximized: sub,
    onUpdaterEvent: sub,
    onRevisionClozeEvent: sub,
  };
  return { client, calls };
}

const findId = (id: string) => screen.findByTestId(id);
const queryId = (id: string) => screen.queryByTestId(id);
const clickBtn = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const clickTab = (name: string) => fireEvent.click(screen.getByRole('tab', { name }));
const setDraft = (value: string) =>
  fireEvent.change(screen.getByRole('textbox', { name: 'Practice draft' }), { target: { value } });
const runRewrite = (draft: string) => {
  setDraft(draft);
  clickBtn('Run Rewrite');
};

async function openPractice(opts?: Opts) {
  const h = createHarness(opts);
  render(<App client={h.client} renderPage={renderWorkspacePage} />);
  await screen.findByRole('navigation', { name: 'Views' });
  clickBtn('Practice');
  await screen.findByRole('textbox', { name: 'Practice draft' });
  return h;
}

afterEach(cleanup);

function captureClipboard() {
  const copied: string[] = [];
  Object.defineProperty(globalThis.navigator, 'clipboard', {
    configurable: true,
    value: {
      writeText: (text: string) => {
        copied.push(text);
        return Promise.resolve();
      },
    },
  });
  return copied;
}
describe('RW-25: complete rewrite, inline comparison and manual counters', () => {
  it('copies only the revised text and counts uses only on explicit request', async () => {
    const copied = captureClipboard();
    const h = await openPractice();
    runRewrite(REWRITE_OK.originalDraft);
    const text = await findId('rewrite-preview-text');
    const clean = 'Teams meet often to use an alpha idiom.';
    expect(text.textContent).toBe(clean);
    expect(queryId('pipeline-inspector-toggle')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Apply' })).toBeNull();
    clickBtn('Compare');
    expect(text.querySelector('del')?.textContent).toBe('Team meet');
    expect(text.textContent).toContain('start talks');
    clickBtn('Copy');
    await waitFor(() => {
      expect(copied).toEqual([clean]);
    });
    clickBtn('Compare');
    expect(text.textContent).toBe(clean);
    const chip = screen.getByRole('button', { name: 'use an alpha idiom' });
    expect(chip.getAttribute('data-edit-kind')).toBe('vocabulary');
    expect(chip.getAttribute('title')).toBe('start talks');
    fireEvent.click(chip);
    expect(await screen.findByRole('dialog', { name: 'Card preview' })).toBeTruthy();
    expect(await screen.findByText(/To start talks smoothly/)).toBeTruthy();
    expect(await screen.findByText(/gamma term/)).toBeTruthy();
    expect(h.calls.filter((c) => c.channel === 'increment-card-counter')).toHaveLength(0);
    clickBtn('Uses +1');
    await waitFor(() => {
      expect(screen.getByTestId('card-preview-counters').textContent).toContain('Uses: 3');
    });
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Card preview' })).toBeNull();
    const inc = { id: 101, counter: 'useCount' };
    expect(h.calls).toContainEqual({ channel: 'increment-card-counter', payload: inc });
  });
});

it('groups overlapping grammar and vocabulary edits without losing repeated text or line breaks', async () => {
  const response: PracticeRewriteResponse = {
    ...REWRITE_OK,
    originalDraft: 'Team meet often.\n\nTeams meet often.',
    correctedDraft: 'Teams meet often.\n\nTeams meet often.',
    vocabularyEdits: [
      {
        kind: 'vocabulary',
        start: 0,
        end: 16,
        span: 'Teams meet often',
        replacement: 'Teams convene regularly',
        cardId: 101,
        explanation: 'Register',
      },
    ],
  };
  await openPractice({ rewrite: ok(response) });
  runRewrite(response.originalDraft);
  const text = await findId('rewrite-preview-text');
  expect(text.textContent).toBe('Teams convene regularly.\n\nTeams meet often.');
  expect(screen.getByRole('button', { name: 'Teams convene regularly' }).title).toBe(
    'Team meet often',
  );
  clickBtn('Compare');
  expect(text.querySelectorAll('del')).toHaveLength(1);
  expect(text.querySelector('del')?.textContent).toBe('Team meet often');
});

describe('RW-23 & RW-24: Empty-fit, degraded banner, and explicit errors', () => {
  it('explains the Useful Expressions requirement when the eligible bank is empty', async () => {
    const trace: RewritePipelineTrace = {
      ...SAMPLE_TRACE,
      retrieval: {
        limits: SAMPLE_TRACE.retrieval.limits,
        mode: 'empty_bank',
        bankSize: 0,
        latencyMs: 0,
        bankByKind: { useful_expression: 0, daily_word: 0, glossary: 0, ready_version: 0 },
        perQueryTopMatches: [],
        candidates: [],
      },
      passB: { skipped: true, rawEdits: [] },
      validation: { decisions: [] },
    };
    await openPractice({
      rewrite: ok({
        ...REWRITE_OK,
        vocabularyEdits: [],
        trace,
        emptyReason: 'no_matching_cards_in_bank',
        diagnostics: { ...REWRITE_OK.diagnostics, candidateCount: 0 },
      }),
    });
    runRewrite('Draft A.');
    expect((await findId('rewrite-empty-fit')).textContent).toContain(
      'Add a card to Useful Expressions',
    );
  });

  it('separates empty-fit + degraded banner from errors without saving usage', async () => {
    const empty = ok(
      { ...REWRITE_OK, vocabularyEdits: [], emptyReason: 'no_matching_cards_in_bank' as const },
      ['intent_extraction_empty'],
    );
    await openPractice({ rewrite: empty });
    runRewrite('Draft A.');
    expect((await findId('rewrite-empty-fit')).textContent).toContain('No expressions');
    expect(queryId('rewrite-error')).toBeNull();
    expect(screen.getByText(/intent_extraction_empty/)).toBeTruthy();
    cleanup();
    const fail = err({
      code: 'LLM_SCHEMA_INVALID' as const,
      promptId: 'rewrite-pass-b',
      attempts: 2 as const,
      validationError: 'bad',
      isCustomPrompt: true,
      message: 'Schema invalid',
    });
    const h = await openPractice({ usageCount: 3, rewrite: fail });
    runRewrite('Draft B.');
    expect((await findId('rewrite-error')).textContent).toMatch(/LLM_SCHEMA_INVALID.*custom/);
    expect(queryId('rewrite-empty-fit')).toBeNull();
    expect(h.calls.some((c) => c.channel === 'save-settings')).toBe(false);
  });
});

describe('PRAC-1..4 & workspaceRouter: Companion modes, milestone, shortcuts, NewCardModal', () => {
  it('runs companion modes, 50 milestone, Ctrl+Q clear, Ctrl+N modal, and router', async () => {
    const copied = captureClipboard();
    const h = await openPractice({ usageCount: 49 });
    const box = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Practice draft' });
    setDraft('Teams meet often.');
    clickTab('Essentials');
    clickBtn('Run Essentials');
    expect((await findId('essentials-result')).textContent).toContain('Teams meet often.');
    expect(await screen.findByText(/1 milestone reached/)).toBeTruthy();
    const target = screen.getByTestId('practice-milestone').getAttribute('data-milestone-target');
    expect(target).toBe('100');
    clickTab('AI Version');
    clickBtn('Run AI Version');
    const ai = await findId('ai-version-result');
    expect(ai.querySelector('details')?.open).toBe(false);
    expect(ai.textContent).toContain('open talks');
    clickBtn('Copy');
    await waitFor(() => {
      expect(copied).toEqual(['Teams convene regularly.']);
    });
    fireEvent.keyDown(box, { key: 'q', ctrlKey: true });
    expect([box.value, queryId('ai-version-result')]).toEqual(['', null]);
    clickTab('Essentials');
    expect(queryId('essentials-result')).toBeNull();
    fireEvent.keyDown(window, { key: 'n', ctrlKey: true });
    fireEvent.change(screen.getByLabelText('Front Side'), { target: { value: 'alpha idiom' } });
    clickBtn('Back Side');
    expect(await screen.findByDisplayValue('Generated def')).toBeTruthy();
    clickBtn('Save Card');
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'New expression card' })).toBeNull();
    });
    expect(h.calls.some((c) => c.channel === 'create-card')).toBe(true);
    clickBtn('Library');
    expect(screen.getByRole('region', { name: 'Library' }).textContent).toContain('Total cards: 4');
  });
});

describe('Pipeline Inspector: funnel trace, single-card probe, and Copy JSON', () => {
  it('expands funnel stages, probes a card in bank, and copies full trace JSON', async () => {
    const copied = captureClipboard();
    const h = await openPractice({ inspector: true });
    runRewrite(REWRITE_OK.originalDraft);
    const toggle = await findId('pipeline-inspector-toggle');
    expect(toggle.textContent).toContain('1/1 intents');
    expect(queryId('pipeline-inspector-body')).toBeNull();

    fireEvent.click(toggle);
    expect(await findId('trace-stage-pass-a')).toBeTruthy();
    expect((await findId('trace-stage-retrieval')).textContent).toContain('4 Useful Expressions');
    expect((await findId('trace-stage-retrieval')).textContent).toContain('Top-137');
    expect((await findId('trace-stage-retrieval')).textContent).toContain('35%');
    expect(await findId('trace-stage-pass-b')).toBeTruthy();

    const probeInput = screen.getByRole('textbox', { name: 'Probe card in bank' });
    fireEvent.change(probeInput, { target: { value: 'alpha' } });
    clickBtn('Probe');
    const probeCard = await findId('probe-result-card-101');
    expect(probeCard.textContent).toContain('Accepted');
    expect(h.calls.find((c) => c.channel === 'probe-rewrite-card')?.payload).toMatchObject({
      limits: SAMPLE_TRACE.retrieval.limits,
    });

    fireEvent.click(screen.getByTestId('pipeline-copy-json'));
    await waitFor(() => {
      expect(copied).toHaveLength(1);
    });
    expect(copied[0]).toContain('"probedQueries"');
    expect(copied[0]).toContain('"p2_union_synonyms"');
  });
});
