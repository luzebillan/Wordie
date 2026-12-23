import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { App } from '../../src/renderer/App';
import type { IpcClient } from '../../src/renderer/boundary/ipc-client';
import { TaxonomyTagBadge } from '../../src/renderer/components/TaxonomyTagBadge';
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
const K = { total: 5, due: 2, reviewedToday: 1 };
const STATS: DashboardStats = {
  dueCount: 8,
  reviewedTodayCount: 4,
  nextDueAt: null,
  retentionRate: 0.875,
  totalCards: 20,
  byKind: { useful_expression: K, daily_word: K, glossary: K, ready_version: K },
};
const BASE: UsefulExpressionCard = {
  id: 11,
  languagePair: 'zh-en',
  expression: 'baseline card',
  meaning: 'Baseline',
  encounterCount: 1,
  useCount: 0,
  manualReviewCount: 0,
  state: 0,
  repetitions: 0,
  intervalDays: 0,
  easeFactor: 2.5,
  lapses: 0,
  nextReviewDate: '2026-12-01T00:00:00.000Z',
  createdAt: '2026-11-01T00:00:00.000Z',
  updatedAt: '2026-11-01T00:00:00.000Z',
  kind: 'useful_expression',
  definition: 'Baseline',
  style: 'General',
};
const STATIC: Partial<Record<IpcChannel, Result<unknown>>> = {
  ping: ok('pong'),
  'get-settings': ok({
    settings: SETTINGS,
    defaultPrompts: DEFAULT_PROMPTS,
    defaultShortcuts: DEFAULT_SHORTCUTS,
  }),
  'get-dashboard-stats': ok(STATS),
  'window-control': ok({ isMaximized: false }),
  'get-random-cards': ok([BASE]),
  'match-draft': ok([
    { exact: false, card: { ...BASE, id: 22, expression: 'match' }, similarity: 0.91 },
  ]),
  'get-taxonomy-counts': ok([
    { domain: 'Finance', field: 'Markets', sortOrder: 0, cardCount: 3 },
    { domain: 'Law', field: 'IP', sortOrder: 1, cardCount: 1 },
  ]),
  'generate-glossary': ok({
    termCn: '量化宽松',
    termEn: 'QE',
    defCn: '央行购债',
    defEn: 'QE buys',
    suggestedTags: [{ domain: 'Finance', field: 'Policy' }],
  }),
  'generate-ready-version': ok({
    sourceZh: '循序渐进',
    translationsEn: ['step by step', 'gradually'],
    syntacticCategory: 'Verb Phrase' as const,
  }),
  'create-card': ok({ ...BASE, id: 88, expression: 'saved card' }),
};

type Opts = Readonly<{ failLlm?: boolean; failFirstUpsert?: boolean }>;
type Call = Readonly<{ channel: IpcChannel; payload: unknown }>;
const LLM_ERR = err({
  code: 'LLM_UNREACHABLE' as const,
  endpoint: 'https://bboluo.com/v1',
  statusCode: 503,
  message: 'Offline',
});

function createHarness(opts?: Opts) {
  const calls: Call[] = [];
  let upserts = 0;
  const noop = () => () => undefined;
  const resolve = (ch: IpcChannel, p: unknown): Result<unknown> => {
    if (opts?.failLlm === true && (ch === 'generate-glossary' || ch === 'generate-ready-version')) {
      return LLM_ERR;
    }
    if (ch === 'upsert-taxonomy-field') {
      upserts += 1;
      return opts?.failFirstUpsert === true && upserts === 1
        ? err({ code: 'DB_ERROR', action: 'upsert-taxonomy-field', message: 'Failed' })
        : ok(p as IpcChannelMap['upsert-taxonomy-field']['res']);
    }
    return STATIC[ch] ?? err({ code: 'NOT_FOUND', entity: 'card', id: ch, message: ch });
  };
  const invoke: IpcClient['invoke'] = (ch, ...args) => {
    calls.push({ channel: ch, payload: args[0] });
    return Promise.resolve(resolve(ch, args[0]) as Result<IpcChannelMap[typeof ch]['res']>);
  };
  return {
    client: { invoke, onWindowMaximized: noop, onUpdaterEvent: noop, onRevisionClozeEvent: noop },
    calls,
  };
}

const fill = (l: string, v: string) =>
  fireEvent.change(screen.getByLabelText(l), { target: { value: v } });
const pick = (l: string, option: string) => {
  fireEvent.click(screen.getByLabelText(l));
  fireEvent.click(screen.getByRole('option', { name: option }));
};
const click = (n: string) => fireEvent.click(screen.getByRole('button', { name: n }));
const btn = (n: string) => screen.findByRole('button', { name: n });
const pressed = (el: HTMLElement) => el.getAttribute('aria-pressed');
const errText = (id = 'new-card-form-error') => screen.getByTestId(id).textContent;
const findErr = async (id = 'new-card-form-error') => (await screen.findByTestId(id)).textContent;
const ctrl = (el: HTMLElement, key: string) => fireEvent.keyDown(el, { key, ctrlKey: true });
const glos = (termCn: string, termEn: string, defCn: string, defEn: string, d: string, f: string) =>
  ({ kind: 'glossary', termCn, termEn, defCn, defEn, tags: [{ domain: d, field: f }] }) as const;
const rv = (sourceZh: string, translationsEn: readonly string[], syntacticCategory: string) =>
  ({ kind: 'ready_version', sourceZh, translationsEn, syntacticCategory }) as const;
const created = (calls: readonly Call[], payload: unknown) =>
  waitFor(() => {
    expect(calls).toContainEqual({ channel: 'create-card', payload });
  });
async function openTab(key: '3' | '4', opts?: Opts) {
  const h = createHarness(opts);
  // Flush boot effects so the shortcut listener is installed before sending Alt+3/4.
  await act(() => {
    render(<App client={h.client} renderPage={renderWorkspacePage} />);
    return Promise.resolve();
  });
  await screen.findByText('Start typing to check for similar cards.');
  fireEvent.keyDown(window, { key, altKey: true });
  await screen.findByRole('tab', {
    name: key === '3' ? 'Glossary' : 'Ready Versions',
    selected: true,
  });
  return h;
}
afterEach(cleanup);

describe('GLOS-2: TaxonomyTagBadge and GlossaryTaxonomySelector', () => {
  it('loads counts, toggles tags, and handles inline upsert validation/error/success', async () => {
    render(<TaxonomyTagBadge tag={{ domain: 'Tech', field: 'AI' }} active />);
    expect(screen.getByText('Tech / AI').tagName).toBe('SPAN');
    cleanup();
    const { calls } = await openTab('3', { failFirstUpsert: true });
    const markets = await btn('Markets');
    expect(pressed(markets)).toBe('false');
    fireEvent.click(markets);
    expect(pressed(markets)).toBe('true');
    expect(screen.getByText('Finance / Markets')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Remove Finance / Markets' }));
    expect(pressed(markets)).toBe('false');
    click('Field');
    const newField = screen.getByLabelText('New taxonomy field');
    fireEvent.change(newField, { target: { value: 'Credit' } });
    fireEvent.keyDown(newField, { key: 'Enter' });
    expect(await findErr('taxonomy-selector-error')).toContain('[DB_ERROR] Failed');
    fireEvent.keyDown(newField, { key: 'Enter' });
    expect(pressed(await btn('Credit'))).toBe('true');
    const p = { domain: 'Finance', field: 'Credit' };
    expect(calls).toContainEqual({ channel: 'upsert-taxonomy-field', payload: p });
  });
});

describe('GLOS-1: GlossaryForm AI assist, validation, shortcuts, and LLM error survival', () => {
  it('AI-fills, validates, syncs FuzzyMatchList, saves/clears, and survives LLM error', async () => {
    const { calls } = await openTab('3');
    await btn('Markets');
    fill('Chinese term', '量化宽松');
    fill('Context', 'macro');
    fireEvent.click(screen.getByRole('button', { name: /^Back Side/ }));
    expect(await screen.findByDisplayValue('QE')).toBeTruthy();
    const aiTag = screen.getByRole('button', { name: 'Policy' });
    expect(pressed(aiTag)).toBe('true');
    expect(screen.getByTestId('new-tag-badge').textContent).toBe('New');
    expect(await screen.findByText('match')).toBeTruthy();
    fireEvent.click(aiTag);
    fireEvent.click(screen.getByRole('button', { name: /^Save Card/ }));
    expect(errText()).toContain('taxonomy tag');
    fireEvent.click(aiTag);
    const termEn = screen.getByLabelText<HTMLInputElement>('English term');
    ctrl(termEn, 'Enter');
    await created(calls, glos('量化宽松', 'QE', '央行购债', 'QE buys', 'Finance', 'Policy'));
    expect(termEn.value).toBe('');
    fill('English term', 'hedging');
    ctrl(termEn, 'l');
    expect(termEn.value).toBe('');
    cleanup();
    const h2 = await openTab('3', { failLlm: true });
    await btn('Markets');
    pick('Category', 'Law');
    const law = await btn('IP');
    fill('English term', 'patent');
    fireEvent.click(screen.getByRole('button', { name: /^Back Side/ }));
    expect(await findErr()).toContain('LLM_UNREACHABLE');
    fill('Chinese term', '专利');
    fill('Chinese definition', '排他权');
    fill('English definition', 'Exclusive right');
    fireEvent.click(law);
    fireEvent.click(screen.getByRole('button', { name: /^Save Card/ }));
    await created(h2.calls, glos('专利', 'patent', '排他权', 'Exclusive right', 'Law', 'IP'));
  });

  it('preserves user-selected tags when AI returns suggestedTags', async () => {
    const { calls } = await openTab('3');
    const markets = await btn('Markets');
    fireEvent.click(markets);
    expect(pressed(markets)).toBe('true');
    expect(screen.queryByTestId('new-tag-badge')).toBeNull();
    fill('Chinese term', '量化宽松');
    fireEvent.click(screen.getByRole('button', { name: /^Back Side/ }));
    expect(await screen.findByDisplayValue('QE')).toBeTruthy();
    expect(calls.find((c) => c.channel === 'generate-glossary')?.payload).toMatchObject({
      context: 'Taxonomy: Finance / Markets',
    });
    expect(screen.queryByRole('button', { name: 'Policy' })).toBeNull();
    expect(screen.queryByTestId('new-tag-badge')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /^Save Card/ }));
    await created(calls, glos('量化宽松', 'QE', '央行购债', 'QE buys', 'Finance', 'Markets'));
  });
});

describe('RV-1 & RV-2: ReadyVersionsForm and FuzzyMatchList sync', () => {
  it('AI-drafts pairs, edits discrete items, validates, syncs FuzzyMatchList, saves/clears', async () => {
    const { calls } = await openTab('4');
    fireEvent.click(screen.getByRole('button', { name: /^Save Card/ }));
    expect(errText()).toContain('Chinese text is required.');
    expect(screen.getByRole('group', { name: 'English' })).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'Noun Phrase' }).getAttribute('aria-checked')).toBe(
      'true',
    );
    const src = screen.getByLabelText<HTMLTextAreaElement>('Chinese');
    fill('Chinese', '循序渐进');
    fireEvent.click(screen.getByRole('button', { name: /^Back Side/ }));
    expect(await screen.findByDisplayValue('step by step')).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'Noun Phrase' }).getAttribute('aria-checked')).toBe(
      'true',
    );
    expect(await screen.findByText('match')).toBeTruthy();
    click('Add Translation');
    fill('Translation 3', 'bit by bit');
    click('Remove translation 2');
    fireEvent.click(screen.getByRole('radio', { name: 'Adjective Phrase' }));
    ctrl(src, 'Enter');
    await created(calls, rv('循序渐进', ['step by step', 'bit by bit'], 'Adjective Phrase'));
    expect(src.value).toBe('');
    fill('Chinese', '再接再厉');
    fill('Translation 1', 'keep it up');
    click('Add Translation');
    fill('Translation 2', 'Keep It Up');
    fireEvent.click(screen.getByRole('button', { name: /^Save Card/ }));
    expect(errText()).toContain('distinct');
    ctrl(src, 'l');
    expect(src.value).toBe('');
    cleanup();
    const h2 = await openTab('4', { failLlm: true });
    fill('Chinese', '一目了然');
    fireEvent.click(screen.getByRole('button', { name: /^Back Side/ }));
    expect(await findErr()).toContain('LLM_UNREACHABLE');
    fill('Translation 1', 'clear at a glance');
    fireEvent.click(screen.getByRole('radio', { name: 'Sentence' }));
    fireEvent.click(screen.getByRole('button', { name: /^Save Card/ }));
    await created(h2.calls, rv('一目了然', ['clear at a glance'], 'Sentence'));
  });
});
