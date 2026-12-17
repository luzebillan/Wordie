import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { validateCreateCardInput } from '../../src/domain/cards';
import { App } from '../../src/renderer/App';
import type { IpcClient } from '../../src/renderer/boundary/ipc-client';
import type { DashboardStats } from '../../src/renderer/shell/types';
import { renderWorkspacePage } from '../../src/renderer/shell/workspaceRouter';
import type { CardEntity, TaxonomyTag, UpdateCardInput } from '../../src/shared/contracts/cards';
import type { IpcChannel, IpcChannelMap } from '../../src/shared/contracts/ipc';
import { err, ok, type Result } from '../../src/shared/contracts/result';
import { mockQueryLibraryCards } from './library-query-mock';
import type { AppSettings, PromptId, ShortcutId } from '../../src/shared/contracts/settings';

type Call = Readonly<{ channel: IpcChannel; payload: unknown }>;
type Opts = Readonly<{ submitShortcut?: string; failNext?: boolean; deferUpdate?: boolean }>;
const mapOf = (csv: string) => Object.fromEntries(csv.split(',').map((k) => [k, '']));
const PROMPTS = {} as Record<PromptId, string>;
const S_KEYS =
  'nav.newCards,nav.library,nav.revision,nav.practice,nav.search,nav.settings,modal.close';
const mkSettings = (submit = 'Ctrl+Enter'): AppSettings => ({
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
  customShortcuts: {
    ...(mapOf(S_KEYS) as Record<ShortcutId, string>),
    'nav.library': 'Ctrl+2',
    'modal.close': 'Escape',
    'card.submit': submit,
  },
});
const ISO = '2026-11-01T00:00:00.000Z';
const META = {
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
const seed = (id: number, patch: UpdateCardInput['patch']): CardEntity => {
  const v = validateCreateCardInput(patch);
  if (!v.ok) throw new Error(v.error.message);
  return { ...META, id, ...v.value };
};
const SEED: readonly CardEntity[] = [
  seed(1, {
    kind: 'useful_expression',
    expression: 'alpha idiom',
    definition: 'Open a dialogue',
    style: 'Informal',
  }),
  seed(2, { kind: 'daily_word', promptZh: '清凉', candidates: ['brisk', 'crisp'] }),
  seed(3, {
    kind: 'glossary',
    termCn: '流动性陷阱',
    termEn: 'liquidity trap',
    defCn: '低利率失效',
    defEn: 'Low rates fail',
    tags: [{ domain: 'Finance', field: 'Markets' }],
  }),
  seed(4, {
    kind: 'ready_version',
    sourceZh: '循序渐进',
    translationsEn: ['step by step'],
    syntacticCategory: 'Verb Phrase',
  }),
];
const ONE = { total: 1, due: 1, reviewedToday: 0 };
const STATS: DashboardStats = {
  dueCount: 4,
  reviewedTodayCount: 0,
  nextDueAt: null,
  retentionRate: null,
  totalCards: 4,
  byKind: { useful_expression: ONE, daily_word: ONE, glossary: ONE, ready_version: ONE },
};
function createHarness(opts: Opts = {}) {
  let cards: CardEntity[] = [...SEED];
  let failOnce = opts.failNext === true;
  let deferOnce = opts.deferUpdate === true;
  let release: (() => void) | null = null;
  const tax = [{ domain: 'Finance', field: 'Markets', sortOrder: 0, cardCount: 1 }];
  const calls: Call[] = [];
  const settings = mkSettings(opts.submitShortcut);
  const noop = () => () => undefined;
  const applyUpdate = (req: UpdateCardInput): Result<CardEntity> => {
    if (failOnce) {
      failOnce = false;
      return err({ code: 'DB_ERROR', action: 'update-card', message: 'Write locked' });
    }
    const v = validateCreateCardInput(req.patch);
    if (!v.ok) return v;
    const updated: CardEntity = { ...META, id: req.id, ...v.value };
    cards = cards.map((c) => (c.id === req.id ? updated : c));
    return ok(updated);
  };
  const reply = (ch: IpcChannel, p: unknown): Result<unknown> => {
    if (ch === 'ping') return ok('pong');
    if (ch === 'window-control') return ok({ isMaximized: false });
    if (ch === 'get-settings')
      return ok({ settings, defaultPrompts: PROMPTS, defaultShortcuts: settings.customShortcuts });
    if (ch === 'get-dashboard-stats') return ok(STATS);
    if (ch === 'get-cards') return ok([...cards]);
    if (ch === 'query-library-cards') {
      return ok(
        mockQueryLibraryCards(
          cards,
          p as IpcChannelMap['query-library-cards']['req'],
          '2099-01-01T00:00:00.000Z',
        ),
      );
    }
    if (ch === 'get-taxonomy-counts') return ok([...tax]);
    if (ch === 'upsert-taxonomy-field') {
      const tag = p as TaxonomyTag;
      tax.push({ ...tag, sortOrder: tax.length, cardCount: 0 });
      return ok(tag);
    }
    return ch === 'update-card'
      ? applyUpdate(p as UpdateCardInput)
      : err({ code: 'NOT_FOUND', entity: 'card', id: ch, message: ch });
  };
  const invoke: IpcClient['invoke'] = (ch, ...args) => {
    calls.push({ channel: ch, payload: args[0] });
    if (ch === 'update-card' && deferOnce) {
      deferOnce = false;
      return new Promise((r) => {
        release = () => {
          r(applyUpdate(args[0] as UpdateCardInput));
        };
      });
    }
    return Promise.resolve(reply(ch, args[0]) as Result<IpcChannelMap[typeof ch]['res']>);
  };
  return {
    client: { invoke, onWindowMaximized: noop, onUpdaterEvent: noop, onRevisionClozeEvent: noop },
    calls,
    resolveDeferred: () => {
      release?.();
    },
  };
}
const fill = (el: HTMLElement, entries: Record<string, string>) => {
  for (const [k, v] of Object.entries(entries))
    fireEvent.change(within(el).getByLabelText(k), { target: { value: v } });
};
const pick = (el: HTMLElement, label: string, option: string) => {
  fireEvent.click(within(el).getByLabelText(label));
  fireEvent.click(screen.getByRole('option', { name: option }));
};
const hit = (el: HTMLElement, name: string) =>
  fireEvent.click(within(el).getByRole('button', { name }));
const openEdit = (expr: string) => {
  fireEvent.click(screen.getByRole('button', { name: `Edit ${expr}` }));
  return screen.getByTestId('card-edit-dialog');
};
const waitClosed = () =>
  waitFor(() => {
    expect(screen.queryByTestId('card-edit-dialog')).toBeNull();
  });
const badSave = (dlg: HTMLElement, entries: Record<string, string>, msg: string) => {
  fill(dlg, entries);
  hit(dlg, 'Save Changes');
  expect(screen.getByTestId('card-edit-error').textContent).toContain(msg);
};
const updates = (calls: readonly Call[]) =>
  calls.filter((c) => c.channel === 'update-card').map((c) => c.payload as UpdateCardInput);
const patchOf = (calls: readonly Call[], id: number) =>
  updates(calls).find((u) => u.id === id)?.patch;
async function openLibrary(opts?: Opts) {
  const h = createHarness(opts);
  render(<App client={h.client} renderPage={renderWorkspacePage} />);
  await screen.findByRole('navigation', { name: 'Views' });
  fireEvent.click(screen.getByRole('button', { name: 'Library' }));
  await screen.findByTestId('library-grid');
  return h;
}
afterEach(cleanup);

describe('LIB-5: UsefulExpression & DailyWord editing', () => {
  it('opens from Grid/Table, validates BANK-3, and submits UsefulExpression via Ctrl+Enter', async () => {
    const h = await openLibrary();
    openEdit('alpha idiom');
    expect(screen.getByRole('dialog', { name: 'Edit Useful Expression' })).toBeTruthy();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByTestId('card-edit-dialog')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Table' }));
    const dlg = openEdit('alpha idiom');
    badSave(dlg, { Expression: '   ' }, 'VALIDATION_ERROR');
    expect(updates(h.calls)).toHaveLength(0);
    fill(dlg, {
      Expression: 'break the ice',
      Definition: 'Ease tension',
      'Nuance (optional)': 'Warm',
    });
    pick(dlg, 'Register style', 'Formal');
    fireEvent.keyDown(window, { key: 'Enter', ctrlKey: true });
    await waitClosed();
    expect(patchOf(h.calls, 1)).toEqual({
      kind: 'useful_expression',
      languagePair: 'zh-en',
      expression: 'break the ice',
      definition: 'Ease tension',
      nuance: 'Warm',
      style: 'Formal',
    });
    expect(screen.getByText('break the ice')).toBeTruthy();
  });

  it('edits DailyWord discrete candidates and enforces BANK-3 rules', async () => {
    const h = await openLibrary();
    const dlg = openEdit('brisk / crisp');
    badSave(dlg, { 'Chinese concept prompt': '[Image Only]' }, 'Placeholder');
    badSave(dlg, { 'Chinese concept prompt': '' }, 'promptZh');
    badSave(dlg, { 'Image filename (optional)': 'bad.gif' }, 'Invalid image filename');
    badSave(
      dlg,
      { 'Image filename (optional)': 'img_1700000000000_deadbeef.png', 'Candidate 2': 'BRISK' },
      'distinct',
    );
    expect(updates(h.calls)).toHaveLength(0);
    hit(dlg, 'Remove candidate 2');
    hit(dlg, 'Add Candidate');
    fill(dlg, { 'Candidate 2': 'fresh' });
    hit(dlg, 'Save Changes');
    await waitClosed();
    expect(patchOf(h.calls, 2)).toEqual({
      kind: 'daily_word',
      languagePair: 'zh-en',
      candidates: ['brisk', 'fresh'],
      imageFilename: 'img_1700000000000_deadbeef.png',
    });
    expect(screen.getByText('brisk / fresh')).toBeTruthy();
  });
});

describe('LIB-5: Glossary & ReadyVersion editing', () => {
  it('edits Glossary via GlossaryTaxonomySelector & ReadyVersion via custom shortcut with saving guard', async () => {
    const h = await openLibrary({ submitShortcut: 'Alt+S', failNext: true, deferUpdate: true });
    const gDlg = openEdit('liquidity trap');
    await within(gDlg).findByRole('button', { name: 'Markets' });
    badSave(gDlg, { 'English term': '' }, 'VALIDATION_ERROR');
    fill(gDlg, {
      'English term': 'credit crunch',
      'Chinese term': '信贷紧缩',
    });
    hit(gDlg, 'Field');
    const newFieldInput = within(gDlg).getByLabelText('New taxonomy field');
    fireEvent.change(newFieldInput, { target: { value: 'Policy' } });
    fireEvent.keyDown(newFieldInput, { key: 'Enter' });
    await within(gDlg).findByRole('button', { name: 'Policy' });
    hit(gDlg, 'Markets');
    hit(gDlg, 'Save Changes');
    const saveBtn = within(gDlg).getByRole('button', { name: 'Saving...' });
    expect(saveBtn.hasAttribute('disabled')).toBe(true);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.getByTestId('card-edit-dialog')).toBeTruthy();
    h.resolveDeferred();
    expect((await screen.findByTestId('card-edit-error')).textContent).toContain('[DB_ERROR]');
    hit(gDlg, 'Save Changes');
    await waitClosed();
    const rDlg = openEdit('step by step');
    hit(rDlg, 'Add Translation');
    fill(rDlg, { 'Translation 2': 'bit by bit' });
    pick(rDlg, 'Syntactic category', 'Sentence');
    fireEvent.keyDown(window, { key: 's', altKey: true });
    await waitClosed();
    expect(patchOf(h.calls, 3)).toEqual({
      kind: 'glossary',
      languagePair: 'zh-en',
      termCn: '信贷紧缩',
      termEn: 'credit crunch',
      defCn: '低利率失效',
      defEn: 'Low rates fail',
      tags: [{ domain: 'Finance', field: 'Policy' }],
    });
    expect(patchOf(h.calls, 4)).toEqual({
      kind: 'ready_version',
      languagePair: 'zh-en',
      sourceZh: '循序渐进',
      translationsEn: ['step by step', 'bit by bit'],
      syntacticCategory: 'Sentence',
    });
    for (const t of ['credit crunch', 'step by step / bit by bit'])
      expect(screen.getByText(t)).toBeTruthy();
  });
});
