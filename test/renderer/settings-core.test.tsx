import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { App } from '../../src/renderer/App';
import type { IpcClient } from '../../src/renderer/boundary/ipc-client';
import { renderSettingsModal } from '../../src/renderer/components/SettingsModal';
import type { DashboardStats } from '../../src/renderer/shell/types';
import type * as ipc from '../../src/shared/contracts/ipc';
import { err, ok, type Result } from '../../src/shared/contracts/result';
import type { AppSettings, PromptId, ShortcutId } from '../../src/shared/contracts/settings';

const DEFAULT_SHORTCUTS = Object.fromEntries(
  'nav.newCards=Ctrl+1|nav.library=Ctrl+2|nav.revision=Ctrl+3|nav.practice=Ctrl+4|nav.search=Ctrl+K|nav.settings=Ctrl+,|modal.close=Escape|card.submit=Ctrl+Enter|card.clear=Ctrl+L|card.new=Ctrl+N|practice.clear=Ctrl+Q|revision.flip=Space|revision.forget=F|revision.hard=H|revision.easy=E|revision.undo=Ctrl+Z|revision.shuffle=Ctrl+Tab|revision.edit=Ctrl+E|revision.save=Ctrl+S|revision.cancel=Escape|tab.usefulExpressions=Alt+1|tab.dailyWords=Alt+2|tab.glossary=Alt+3|tab.readyVersions=Alt+4'
    .split('|')
    .map((e) => e.split('=')),
) as Record<ShortcutId, string>;
const DEFAULT_PROMPTS = Object.fromEntries(
  'generate-expression|generate-daily-word|generate-glossary|generate-ready-version|generate-revision-exercise|practice-essentials|practice-ai-version|rewrite-pass-a|rewrite-pass-b|refine-draft-matches'
    .split('|')
    .map((id) => [id, `Default ${id} template`]),
) as Record<PromptId, string>;
const Z = { total: 0, due: 0, reviewedToday: 0 };
const STATS: DashboardStats = {
  dueCount: 0,
  reviewedTodayCount: 0,
  nextDueAt: null,
  retentionRate: null,
  totalCards: 0,
  byKind: { useful_expression: Z, daily_word: Z, glossary: Z, ready_version: Z },
};
const S1 = { skipSplashScreen: true, theme: 'light' as const, themeColor: 'monochrome' };
const S2 = {
  autoDownloadUpdates: false,
  sketchEngineUrl: 'https://api.sketchengine.eu/bonito/run.cgi',
};
const S3 = {
  sketchEngineKey: '',
  sketchEngineValidUntil: '',
  sketchEnabled: true,
  allowAiOnlyFallback: false,
  srsIntervalModifier: 1,
  clozeLookahead: 3,
  clozeConcurrency: 2,
  sketchExcerptCount: 1,
  sketchCheckedAt: '',
  aiUrl: 'https://bak.cabo.lol/v1',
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
  practiceUsageCount: 0,
};
const BASE: AppSettings = {
  ...S1,
  ...S2,
  ...S3,
  ...S4,
  customPrompts: {},
  customShortcuts: { ...DEFAULT_SHORTCUTS },
};

function mergeSettings(base: AppSettings, patch: Partial<AppSettings>): AppSettings {
  const nextPrompts: Partial<Record<PromptId, string>> = { ...base.customPrompts };
  for (const [k, v] of Object.entries(patch.customPrompts ?? {})) {
    const id = k as PromptId;
    if (v.trim().length === 0) Reflect.deleteProperty(nextPrompts, id);
    else nextPrompts[id] = v;
  }
  const customShortcuts =
    patch.customShortcuts !== undefined
      ? { ...base.customShortcuts, ...patch.customShortcuts }
      : base.customShortcuts;
  return { ...base, ...patch, customPrompts: nextPrompts, customShortcuts };
}

function createHarness() {
  const calls: Array<{ channel: ipc.IpcChannel; payload: unknown }> = [];
  const state = {
    settings: { ...BASE },
    failAi: false,
    failModels: false,
    models: ['claude-sonnet-4', 'gemini-3.8-flash', 'gpt-4o-mini'] as readonly string[],
  };
  const handlers: Partial<Record<ipc.IpcChannel, (p: unknown) => Result<unknown>>> = {
    ping: () => ok('pong'),
    'window-control': () => ok({ isMaximized: false }),
    'get-dashboard-stats': () => ok(STATS),
    'get-settings': () =>
      ok({
        settings: state.settings,
        defaultPrompts: DEFAULT_PROMPTS,
        defaultShortcuts: DEFAULT_SHORTCUTS,
      }),
    'save-settings': (p) =>
      ok((state.settings = mergeSettings(state.settings, p as Partial<AppSettings>))),
    'validate-sketch-engine': () => ok({ checkedAt: '2027-03-15T00:00:00.000Z' }),
    'validate-ai-api': (p) =>
      state.failAi
        ? err({ code: 'LLM_UNREACHABLE', endpoint: 'https://bak.cabo.lol/v1', message: 'API down' })
        : ok({ model: (p as { model: string }).model, latencyMs: 142 }),
    'check-ai-balance': () => ok({ remaining: 21.75 }),
    'list-ai-models': () =>
      state.failModels
        ? err({
            code: 'LLM_UNREACHABLE',
            endpoint: 'https://bak.cabo.lol/v1/models',
            statusCode: 404,
            message: 'LLM HTTP 404',
          })
        : ok({ models: state.models }),
    'open-logs': () => ok({ opened: true }),
    'get-app-info': () =>
      ok({
        appVersion: '3.8.1',
        isPackaged: true,
        platform: 'win32',
        arch: 'x64',
        versions: { electron: '45.4.1', chrome: '134.0.0', node: '22.20.5' },
        dataVersion: 3,
        embedderModel: 'Xenova/paraphrase-multilingual-MiniLM-L12-v2',
        logs: { fileCount: 2, totalBytes: 2048, retentionDays: 14 },
      }),
    'updater-control': (p) => {
      const action = (p as ipc.IpcChannelMap['updater-control']['req']).action;
      return action === 'get-version'
        ? ok({ version: '3.8.1' })
        : ok({ version: '3.8.1', updateAvailable: false });
    },
  };
  const noop = () => () => undefined;
  const client: IpcClient = {
    invoke: (ch, ...args) => {
      calls.push({ channel: ch, payload: args[0] });
      const res =
        handlers[ch]?.(args[0]) ?? err({ code: 'NOT_FOUND', entity: 'card', id: ch, message: ch });
      return Promise.resolve(res as Result<ipc.IpcChannelMap[typeof ch]['res']>);
    },
    onWindowMaximized: noop,
    onUpdaterEvent: noop,
    onRevisionClozeEvent: noop,
  };
  return { client, calls, state };
}

const btn = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const tab = (name: string) => fireEvent.click(screen.getByRole('tab', { name }));
const setVal = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const pickOpt = (label: string | RegExp, option: string) => {
  fireEvent.click(screen.getByLabelText(label));
  fireEvent.click(screen.getByRole('option', { name: option }));
};
const payloads = (h: ReturnType<typeof createHarness>, ch: ipc.IpcChannel) =>
  h.calls.filter((c) => c.channel === ch).map((c) => c.payload);
const waitText = (id: string, text: string) =>
  waitFor(() => {
    expect(screen.getByTestId(id).textContent).toContain(text);
  });

async function openSettings(preNav?: string) {
  const h = createHarness();
  render(<App client={h.client} renderSettings={renderSettingsModal} />);
  await screen.findByRole('navigation', { name: 'Views' });
  if (preNav !== undefined) btn(preNav);
  btn('Settings');
  await screen.findByTestId('settings-modal');
  return h;
}

afterEach(cleanup);

it('SET-1 & SET-3: saves preferences immediately and shows retrieval settings in Developer Mode', async () => {
  const h = await openSettings();
  expect(screen.getAllByRole('tab').map((el) => el.textContent)).toEqual([
    'General',
    'AI & Models',
    'Prompts',
    'Shortcuts',
    'Taxonomy',
    'Data',
    'About',
  ]);
  for (const name of ['Taxonomy', 'Data']) {
    tab(name);
    expect(screen.getByRole('tab', { name }).getAttribute('aria-selected')).toBe('true');
  }
  tab('General');
  fireEvent.click(screen.getByLabelText('Skip startup splash screen'));
  pickOpt('Theme', 'Dark');
  pickOpt('Accent color', 'Emerald');
  await waitFor(() => {
    expect(screen.getByTestId('app-shell').getAttribute('data-theme')).toBe('dark');
  });
  expect(screen.getByTestId('app-shell').getAttribute('data-theme-color')).toBe('emerald');
  expect(document.documentElement.dataset['accent']).toBe('emerald');
  tab('About');
  fireEvent.click(screen.getByLabelText('Automatically download updates'));
  fireEvent.click(screen.getByLabelText('Developer Mode'));
  await screen.findByRole('tab', { name: 'Developer' });
  tab('Developer');
  const commit = (label: RegExp, value: string) => {
    setVal(label, value);
    fireEvent.blur(screen.getByLabelText(label));
  };
  for (const [label, value] of [
    [/Minimum Semantic/, '96'],
    [/Candidate Limit/, '19'],
    [/Minimum Rewrite/, '101'],
    [/Interval Modifier/, '3.5'],
  ] as const) {
    commit(label, value);
    expect(screen.getByLabelText(label).getAttribute('aria-invalid')).toBe('true');
  }
  expect(payloads(h, 'save-settings')).toHaveLength(5);
  commit(/Minimum Semantic/, '45');
  commit(/Candidate Limit/, '200');
  commit(/Minimum Rewrite/, '48');
  commit(/Interval Modifier/, '1.5');
  fireEvent.click(screen.getByLabelText('Show Rewrite Pipeline Inspector'));
  await waitFor(() => {
    expect(h.state.settings).toMatchObject({
      skipSplashScreen: false,
      autoDownloadUpdates: true,
      theme: 'dark',
      themeColor: 'emerald',
      semanticMatchDistance: 1.1,
      rewriteMaxCandidates: 200,
      rewriteMinSimilarity: 48,
      srsIntervalModifier: 1.5,
      showPipelineInspector: true,
    });
  });
  tab('About');
  fireEvent.click(screen.getByLabelText('Developer Mode'));
  await waitFor(() => {
    expect(screen.queryByRole('tab', { name: 'Developer' })).toBeNull();
  });
  expect(h.state.settings.rewriteMinSimilarity).toBe(48);
  fireEvent.click(screen.getByLabelText('Developer Mode'));
  await screen.findByRole('tab', { name: 'Developer' });
  tab('Developer');
  commit(/Minimum Rewrite/, '');
  await waitFor(() => {
    expect(h.state.settings.rewriteMinSimilarity).toBeNull();
  });
});

it('saves cloze lookahead and concurrency independently in Developer', async () => {
  const h = await openSettings();
  tab('About');
  fireEvent.click(screen.getByLabelText('Developer Mode'));
  await screen.findByRole('tab', { name: 'Developer' });
  tab('Developer');
  fireEvent.click(screen.getByLabelText('Allow AI-only fallback'));
  await waitFor(() => {
    expect(h.state.settings.allowAiOnlyFallback).toBe(true);
  });
  const ahead = screen.getByLabelText<HTMLInputElement>('Exercises to prefetch');
  const jobs = screen.getByLabelText<HTMLInputElement>('Concurrent generations');
  expect([ahead.value, ahead.min, ahead.max, jobs.value, jobs.min, jobs.max]).toEqual([
    '3',
    '0',
    '',
    '2',
    '1',
    '10',
  ]);
  fireEvent.change(ahead, { target: { value: '0' } });
  fireEvent.blur(ahead);
  await waitFor(() => {
    expect(h.state.settings.clozeLookahead).toBe(0);
  });
  btn('Increase cloze concurrency');
  await waitFor(() => {
    expect(h.state.settings.clozeConcurrency).toBe(3);
  });
  expect(h.state.settings.clozeLookahead).toBe(0);
  fireEvent.change(ahead, { target: { value: '20' } });
  fireEvent.blur(ahead);
  await waitFor(() => {
    expect(h.state.settings.clozeLookahead).toBe(20);
  });
  btn('Prefetch all remaining exercises');
  await waitFor(() => {
    expect(h.state.settings.clozeLookahead).toBeNull();
    expect(ahead.disabled).toBe(true);
  });
  btn('Prefetch all remaining exercises');
  await waitFor(() => {
    expect(h.state.settings.clozeLookahead).toBe(20);
  });
});
it('shows the corpus limit only in Developer and saves it immediately', async () => {
  const h = await openSettings();
  tab('AI & Models');
  expect(screen.queryByLabelText('Corpus excerpts per exercise')).toBeNull();
  tab('About');
  fireEvent.click(screen.getByLabelText('Developer Mode'));
  await screen.findByRole('tab', { name: 'Developer' });
  tab('Developer');
  const input = screen.getByRole<HTMLInputElement>('spinbutton', {
    name: 'Corpus excerpts per exercise',
  });
  const down = screen.getByRole<HTMLButtonElement>('button', { name: 'Decrease corpus limit' });
  const up = screen.getByRole<HTMLButtonElement>('button', { name: 'Increase corpus limit' });
  expect(input.value).toBe('1');
  expect(down.disabled).toBe(true);
  fireEvent.click(up);
  await waitFor(() => {
    expect(h.state.settings.sketchExcerptCount).toBe(2);
  });
  await waitFor(() => {
    expect(input.value).toBe('2');
  });
  fireEvent.click(up);
  await waitFor(() => {
    expect(input.value).toBe('3');
  });
  expect(up.disabled).toBe(true);
  fireEvent.click(down);
  await waitFor(() => {
    expect(input.value).toBe('2');
  });
  fireEvent.change(input, { target: { value: '4' } });
  fireEvent.blur(input);
  expect(screen.getByText('Enter a whole number from 1 to 3.')).toBeTruthy();
  fireEvent.keyDown(input, { key: 'Escape' });
  expect(input.value).toBe('2');
  input.focus();
  fireEvent.change(input, { target: { value: '1' } });
  fireEvent.keyDown(input, { key: 'Enter' });
  await waitFor(() => {
    expect(h.state.settings.sketchExcerptCount).toBe(1);
  });
  expect(payloads(h, 'save-settings')).toEqual([
    { developerMode: true },
    { sketchExcerptCount: 2 },
    { sketchExcerptCount: 3 },
    { sketchExcerptCount: 2 },
    { sketchExcerptCount: 1 },
  ]);
});
it('checks provider balance only on demand and clears it on credential edits', async () => {
  const h = await openSettings();
  tab('AI & Models');
  setVal('AI API Key', 'billing-test');
  expect(payloads(h, 'check-ai-balance')).toHaveLength(0);
  btn('Check balance');
  await waitText('ai-api-status', '21.75 provider units');
  expect(payloads(h, 'check-ai-balance')).toEqual([
    { url: 'https://bak.cabo.lol/v1', apiKey: 'billing-test' },
  ]);
  expect(payloads(h, 'validate-ai-api')).toHaveLength(0);
  setVal('AI API Base URL', 'https://example.org/v1');
  expect(screen.queryByTestId('ai-api-status')).toBeNull();
});
it('SET-2: validates Sketch Engine (saving last check), validates AI API, and reports errors', async () => {
  const h = await openSettings();
  tab('AI & Models');
  const toggle = screen.getByLabelText<HTMLInputElement>('Use Sketch Engine in Revision');
  expect(toggle.checked).toBe(true);
  fireEvent.click(toggle);
  await waitFor(() => {
    expect(h.state.settings.sketchEnabled).toBe(false);
  });
  expect(payloads(h, 'save-settings')).toContainEqual({ sketchEnabled: false });
  setVal('Sketch Engine API Key', 'sk-123');
  btn('Validate Sketch Engine');
  await waitText('sketch-check', 'Corpus verified');
  const sketchUrl = 'https://api.sketchengine.eu/bonito/run.cgi';
  expect(payloads(h, 'validate-sketch-engine')).toContainEqual({
    url: sketchUrl,
    apiKey: 'sk-123',
  });
  expect(payloads(h, 'save-settings')).toContainEqual({
    sketchEngineUrl: sketchUrl,
    sketchEngineKey: 'sk-123',
    sketchCheckedAt: '2027-03-15T00:00:00.000Z',
  });
  setVal('Sketch Engine API Key', 'changed');
  expect(screen.queryByTestId('sketch-check')).toBeNull();
  fireEvent.blur(screen.getByLabelText('Sketch Engine API Key'));
  expect(h.state.settings.sketchCheckedAt).toBe('');
  setVal('AI API Key', 'ai-key');
  setVal('AI Model', 'gemini-3.8-flash');
  btn('Validate AI API');
  await waitText('ai-api-status', 'gemini-3.8-flash (142 ms)');
  h.state.failAi = true;
  btn('Validate AI API');
  await waitFor(() => {
    expect(screen.getAllByRole('alert').some((a) => a.textContent.includes('API down'))).toBe(true);
  });
  expect(h.state.settings.aiKey).toBe('ai-key');
  await waitFor(() => {
    expect(payloads(h, 'save-settings')).toHaveLength(4);
  });
});

it('SET-2b: fetches AI models into searchable combobox, selects a model, and degrades cleanly on fetch error', async () => {
  const h = await openSettings();
  tab('AI & Models');
  const fetchBtn = screen.getByRole('button', { name: 'Fetch AI models' });
  expect((fetchBtn as HTMLButtonElement).disabled).toBe(true);

  setVal('AI API Key', 'sk-live');
  expect((fetchBtn as HTMLButtonElement).disabled).toBe(false);
  fireEvent.click(fetchBtn);

  await waitText('ai-models-count', '3 models available');
  expect(payloads(h, 'list-ai-models')).toContainEqual({
    url: 'https://bak.cabo.lol/v1',
    apiKey: 'sk-live',
  });

  const modelInput = screen.getByLabelText<HTMLInputElement>('AI Model');
  fireEvent.focus(modelInput);
  expect(screen.getAllByRole('option')).toHaveLength(3);

  fireEvent.change(modelInput, { target: { value: 'claude' } });
  expect(screen.getAllByRole('option').map((el) => el.textContent)).toEqual(['claude-sonnet-4']);

  fireEvent.click(screen.getByRole('option', { name: 'claude-sonnet-4' }));
  expect(modelInput.value).toBe('claude-sonnet-4');

  h.state.failModels = true;
  fireEvent.click(screen.getByRole('button', { name: 'Fetch AI models' }));
  await waitText('ai-models-error', 'LLM HTTP 404');

  fireEvent.change(modelInput, { target: { value: 'custom-local-model' } });
  fireEvent.blur(modelInput);
  await waitFor(() => {
    expect(payloads(h, 'save-settings')).toContainEqual(
      expect.objectContaining({ aiModel: 'custom-local-model' }),
    );
  });
});

it('SET-4: shows zod warning banner, lists all 10 prompts, saves override, and resets to default', async () => {
  const h = await openSettings();
  tab('Prompts');
  expect(screen.getByLabelText<HTMLTextAreaElement>('Prompt template').readOnly).toBe(true);
  expect(screen.queryByText('Save Prompt')).toBeNull();
  expect(screen.queryByText('Reset All Prompts')).toBeNull();
  btn('Reset to Default');
  fireEvent.keyDown(window, { key: 'Escape' });
  expect(screen.queryByRole('alertdialog')).toBeNull();
  expect(screen.getByTestId('settings-modal')).toBeTruthy();
  btn('Reset to Default');
  btn('Cancel');
  expect(payloads(h, 'save-settings')).toHaveLength(0);
  tab('About');
  fireEvent.click(screen.getByLabelText('Developer Mode'));
  await screen.findByRole('tab', { name: 'Developer' });
  tab('Prompts');
  const banner = screen.getByTestId('prompts-warning-banner').textContent;
  expect(banner).toContain('zod');
  expect(banner.toLowerCase()).toContain('edit with care');
  const select = screen.getByLabelText('Prompt template selector');
  fireEvent.click(select);
  expect(screen.getAllByRole('option')).toHaveLength(10);
  fireEvent.click(screen.getByRole('option', { name: 'Rewrite: Pass B (Vocabulary Polish)' }));
  const editor = screen.getByLabelText<HTMLTextAreaElement>('Prompt template');
  await waitFor(() => {
    expect(editor.value).toBe(DEFAULT_PROMPTS['rewrite-pass-b']);
  });
  fireEvent.change(editor, { target: { value: 'Custom pass B prompt' } });
  btn('Save Prompt');
  await waitText('prompt-override-status', 'Custom override');
  expect(payloads(h, 'save-settings')).toContainEqual({
    customPrompts: { 'rewrite-pass-b': 'Custom pass B prompt' },
  });
  btn('Reset to Default');
  btn('Restore');
  await waitFor(() => {
    expect(editor.value).toBe(DEFAULT_PROMPTS['rewrite-pass-b']);
  });
  expect(payloads(h, 'save-settings')).toContainEqual({ customPrompts: { 'rewrite-pass-b': '' } });
  fireEvent.change(editor, { target: { value: 'Another override' } });
  btn('Save Prompt');
  await waitText('prompt-override-status', 'Custom override');
  btn('Reset All Prompts');
  btn('Restore');
  await waitText('prompt-override-status', 'Built-in default');
  expect(h.state.settings.customPrompts).toEqual({});
});

it('SET-5: blocks Escape/Ctrl+1 from useAppShell while recording, saves chords, and resets', async () => {
  const h = await openSettings('Library');
  expect(screen.getByRole('main').getAttribute('data-view')).toBe('library');
  tab('Shortcuts');
  expect(screen.queryByLabelText('Record Close Modal')).toBeNull();
  btn('Record Open Practice');
  fireEvent.keyDown(window, { key: 'Escape' });
  expect(screen.getByTestId('settings-modal')).toBeTruthy();

  btn('Record Open Practice');
  fireEvent.keyDown(window, { key: '1', ctrlKey: true });
  await waitText('shortcut-chord-nav.practice', 'Ctrl+1');
  expect(screen.getByRole('main').getAttribute('data-view')).toBe('library');

  btn('Record Focus Quick Search');
  fireEvent.keyDown(window, { key: 'p', altKey: true, shiftKey: true });
  await waitText('shortcut-chord-nav.search', 'Alt+Shift+P');
  btn('Reset to Defaults');
  await waitText('shortcut-chord-nav.search', 'Ctrl+K');
  expect(payloads(h, 'save-settings').at(-1)).toEqual({ customShortcuts: DEFAULT_SHORTCUTS });
});

it('APP-4: displays app version, environment, log summary, and checks for updates from About', async () => {
  const h = await openSettings();
  tab('About');
  expect((await screen.findByTestId('about-version-badge')).textContent).toBe('v3.8.1');
  expect(screen.getByTestId('about-environment-card').textContent).toContain('Windows (x64)');
  expect(screen.getByTestId('about-environment-card').textContent).toContain('SQLite · Schema v3');
  expect(screen.getByTestId('about-logs-summary').textContent).toBe(
    '2 files · 2.0 KB · Retained 14 days',
  );
  expect(payloads(h, 'get-app-info')).toHaveLength(1);
  expect(payloads(h, 'updater-control')).toHaveLength(0);
  btn('Open Logs Folder');
  expect(payloads(h, 'open-logs')).toHaveLength(1);
  btn('Check for Updates');
  await waitFor(() => {
    expect(payloads(h, 'updater-control')).toContainEqual({ action: 'check' });
  });
  expect(await screen.findByText('Wordie v3.8.1 is up to date.')).toBeTruthy();
});

it('preserves pending AI key after Sketch verification', async () => {
  await openSettings();
  tab('AI & Models');
  setVal('AI API Key', 'pending-ai');
  setVal('Sketch Engine API Key', 'test-sketch');
  btn('Validate Sketch Engine');
  await waitText('sketch-check', 'Corpus verified');
  expect(screen.getByLabelText<HTMLInputElement>('AI API Key').value).toBe('pending-ai');
});

it('flushes the focused AI field on Escape and keeps the saved key on reopen', async () => {
  const h = await openSettings();
  tab('AI & Models');
  const key = screen.getByLabelText<HTMLInputElement>('AI API Key');
  key.focus();
  setVal('AI API Key', 'test-only');
  fireEvent.keyDown(key, { key: 'Escape' });
  await waitFor(() => {
    expect(h.state.settings.aiKey).toBe('test-only');
  });
  expect(screen.queryByTestId('settings-modal')).toBeNull();
  btn('Settings');
  tab('AI & Models');
  expect(screen.getByLabelText<HTMLInputElement>('AI API Key').value).toBe('test-only');
});
