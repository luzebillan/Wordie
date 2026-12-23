import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { IpcClient } from '../../src/renderer/boundary/ipc-client';
import { renderSettingsModal } from '../../src/renderer/components/SettingsModal';
import { GlossaryTaxonomyManager } from '../../src/renderer/settings/GlossaryTaxonomyManager';
import type * as ipc from '../../src/shared/contracts/ipc';
import { err, ok, type Result } from '../../src/shared/contracts/result';
import type { AppSettings, PromptId, ShortcutId } from '../../src/shared/contracts/settings';

type TaxRow = { domain: string; field: string; sortOrder: number; cardCount: number };
type OrphanRow = { domain: string; field: string; cardCount: number };
type CallRecord = { channel: ipc.IpcChannel; payload: unknown };
type HarnessState = { rows: TaxRow[]; orphans: OrphanRow[]; failDelete: boolean };
type HandlerMap = Partial<Record<ipc.IpcChannel, (payload: unknown) => Result<unknown>>>;

const EMPTY_PROMPTS = {} as Record<PromptId, string>;
const EMPTY_SHORTCUTS = {} as Record<ShortcutId, string>;
const item = (domain: string, field: string, sortOrder: number) => ({ domain, field, sortOrder });
const tagKey = (t: Readonly<{ domain: string; field: string }>) => `${t.domain}\0${t.field}`;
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
  customShortcuts: EMPTY_SHORTCUTS,
};
const DEFAULT_ROWS: readonly TaxRow[] = [
  { ...item('Tech', 'AI', 0), cardCount: 3 },
  { ...item('Tech', 'DB', 1), cardCount: 1 },
  { ...item('Finance', 'Risk', 2), cardCount: 2 },
];
const sortRows = (rows: readonly TaxRow[]): TaxRow[] =>
  [...rows].sort((a, b) => a.sortOrder - b.sortOrder || tagKey(a).localeCompare(tagKey(b)));

function buildCrudHandlers(state: HarnessState): HandlerMap {
  return {
    'get-settings': () =>
      ok({ settings: SETTINGS, defaultPrompts: EMPTY_PROMPTS, defaultShortcuts: EMPTY_SHORTCUTS }),
    'get-taxonomy-counts': () => ok(sortRows(state.rows)),
    'get-orphaned-glossary-tags': () => ok([...state.orphans]),
    'upsert-taxonomy-field': (p) => {
      const r = p as ipc.IpcChannelMap['upsert-taxonomy-field']['req'];
      if (!state.rows.some((x) => tagKey(x) === tagKey(r))) {
        state.rows.push({ ...item(r.domain, r.field, r.sortOrder ?? 0), cardCount: 0 });
      }
      return ok({ domain: r.domain, field: r.field });
    },
    'reorder-taxonomy-fields': (p) => {
      const { items } = p as ipc.IpcChannelMap['reorder-taxonomy-fields']['req'];
      const order = new Map(items.map((x) => [tagKey(x), x.sortOrder]));
      state.rows = sortRows(
        state.rows.map((x) => ({ ...x, sortOrder: order.get(tagKey(x)) ?? x.sortOrder })),
      );
      return ok({ updatedCount: items.length });
    },
    'delete-taxonomy-field': (p) => {
      if (state.failDelete) {
        return err({ code: 'DB_ERROR', action: 'delete_taxonomy_field', message: 'DB locked' });
      }
      const r = p as ipc.IpcChannelMap['delete-taxonomy-field']['req'];
      const before = state.rows.length;
      state.rows = state.rows.filter(
        (x) => !(x.domain === r.domain && (r.field === undefined || x.field === r.field)),
      );
      return ok({ deletedCount: before - state.rows.length });
    },
  };
}

function buildMigrationHandlers(state: HarnessState): HandlerMap {
  return {
    'migrate-glossary-domain': (p) => {
      const r = p as ipc.IpcChannelMap['migrate-glossary-domain']['req'];
      state.rows = sortRows(
        state.rows.map((x) => (x.domain === r.fromDomain ? { ...x, domain: r.toDomain } : x)),
      );
      return ok({ updatedCards: 4 });
    },
    'migrate-glossary-field': (p) => {
      const r = p as ipc.IpcChannelMap['migrate-glossary-field']['req'];
      state.rows = sortRows(
        state.rows.map((x) =>
          x.domain === r.domain && x.field === r.fromField
            ? { ...x, domain: r.targetDomain ?? r.domain, field: r.toField }
            : x,
        ),
      );
      return ok({ updatedCards: 3 });
    },
    'batch-migrate-glossary-tags': (p) => {
      const { mappings } = p as ipc.IpcChannelMap['batch-migrate-glossary-tags']['req'];
      const keys = new Set(mappings.map((m) => tagKey(m.from)));
      state.orphans = state.orphans.filter((o) => !keys.has(tagKey(o)));
      return ok({ updatedCards: mappings.length });
    },
  };
}

function createHarness(initialOrphans: readonly OrphanRow[] = [], deferCounts = false) {
  const calls: CallRecord[] = [];
  const state: HarnessState = {
    rows: sortRows(DEFAULT_ROWS),
    orphans: [...initialOrphans],
    failDelete: false,
  };
  const handlers: HandlerMap = { ...buildCrudHandlers(state), ...buildMigrationHandlers(state) };
  let resolveDeferred: ((res: Result<unknown>) => void) | undefined;
  const noop = () => () => undefined;
  const client: IpcClient = {
    invoke: (channel, ...args) => {
      calls.push({ channel, payload: args[0] });
      if (deferCounts && channel === 'get-taxonomy-counts') {
        return new Promise<Result<unknown>>((resolve) => {
          resolveDeferred = resolve;
        }) as Promise<Result<ipc.IpcChannelMap[typeof channel]['res']>>;
      }
      const res =
        handlers[channel]?.(args[0]) ??
        err({ code: 'NOT_FOUND', entity: 'card', id: channel, message: channel });
      return Promise.resolve(res as Result<ipc.IpcChannelMap[typeof channel]['res']>);
    },
    onWindowMaximized: noop,
    onUpdaterEvent: noop,
    onRevisionClozeEvent: noop,
  };
  return { client, calls, state, resolveDeferred: (r: Result<unknown>) => resolveDeferred?.(r) };
}

const clickBtn = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const setInput = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const clickDialogBtn = (name: string) =>
  fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name }));
const payloadsFor = (calls: readonly CallRecord[], ch: ipc.IpcChannel) =>
  calls.filter((call) => call.channel === ch).map((call) => call.payload);
const waitGone = (query: () => HTMLElement | null) =>
  waitFor(() => {
    expect(query()).toBeNull();
  });
const expectPayloads = (calls: readonly CallRecord[], ch: ipc.IpcChannel, expected: unknown[]) =>
  waitFor(() => {
    expect(payloadsFor(calls, ch)).toEqual(expected);
  });

const renderManager = (client: IpcClient, onReportResult = vi.fn()) =>
  render(
    <GlossaryTaxonomyManager client={client} onReportResult={onReportResult} onNotify={vi.fn()} />,
  );

async function mountManager(initialOrphans: readonly OrphanRow[] = []) {
  const h = createHarness(initialOrphans);
  renderManager(h.client);
  await waitGone(() => screen.queryByText('Loading taxonomy...'));
  return h;
}

afterEach(cleanup);

it('SET-6: wires into SettingsModal Taxonomy tab, displays badge counts, and adds fields', async () => {
  const h = createHarness();
  const onReportResult = vi.fn();
  const modal = renderSettingsModal({
    client: h.client,
    settings: SETTINGS,
    onSettingsSaved: vi.fn(),
    onClose: vi.fn(),
    onReportResult,
    onNotify: vi.fn(),
  });
  render(modal);
  fireEvent.click(screen.getByRole('tab', { name: 'Taxonomy' }));
  await screen.findByText('Tech / AI (3)');
  expect([screen.getByText('Tech / DB (1)'), screen.getByText('Finance / Risk (2)')]).toBeTruthy();
  expect(onReportResult).toHaveBeenCalled();

  clickBtn('Add Field');
  expect(screen.getByTestId('taxonomy-error').textContent).toContain('required');
  setInput('Domain', 'Tech');
  setInput('Field', 'Cloud');
  clickBtn('Add Field');
  await screen.findByText('Tech / Cloud (0)');
  expect(payloadsFor(h.calls, 'upsert-taxonomy-field')).toEqual([item('Tech', 'Cloud', 3)]);
});

it('SET-6: reorders fields and domains with sequential sortOrder values', async () => {
  const h = await mountManager();
  const upDom = screen.getByRole<HTMLButtonElement>('button', { name: 'Move domain Tech up' });
  const upFld = screen.getByRole<HTMLButtonElement>('button', { name: 'Move field Tech / AI up' });
  expect([upDom.disabled, upFld.disabled]).toEqual([true, true]);

  const afterFieldMove = {
    items: [item('Tech', 'DB', 0), item('Tech', 'AI', 1), item('Finance', 'Risk', 2)],
  };
  clickBtn('Move field Tech / DB up');
  await expectPayloads(h.calls, 'reorder-taxonomy-fields', [afterFieldMove]);

  clickBtn('Move domain Finance up');
  await expectPayloads(h.calls, 'reorder-taxonomy-fields', [
    afterFieldMove,
    { items: [item('Finance', 'Risk', 0), item('Tech', 'DB', 1), item('Tech', 'AI', 2)] },
  ]);
});

it('SET-6: guards deletes behind ConfirmDialog and keeps dialog open on error', async () => {
  const h = await mountManager();
  clickBtn('Delete field Tech / DB');
  expect(payloadsFor(h.calls, 'delete-taxonomy-field')).toHaveLength(0);
  clickDialogBtn('Cancel');
  expect(screen.queryByRole('alertdialog')).toBeNull();

  h.state.failDelete = true;
  clickBtn('Delete field Tech / DB');
  clickDialogBtn('Delete');
  await waitFor(() => {
    expect(screen.getByTestId('taxonomy-error').textContent).toContain('DB locked');
  });
  expect(screen.getByRole('alertdialog')).toBeTruthy();

  h.state.failDelete = false;
  clickDialogBtn('Delete');
  await waitGone(() => screen.queryByRole('alertdialog'));
  expect(screen.queryByText('Tech / DB (1)')).toBeNull();

  clickBtn('Delete domain Finance');
  clickDialogBtn('Delete');
  await waitGone(() => screen.queryByTestId('taxonomy-domain-Finance'));
  expect(payloadsFor(h.calls, 'delete-taxonomy-field').at(-1)).toEqual({ domain: 'Finance' });
});

it('SET-6: migrates domains and fields (same-domain rename and cross-domain move)', async () => {
  const h = await mountManager();
  clickBtn('Migrate domain Tech');
  clickBtn('Apply Domain Migration');
  expect(screen.getByTestId('taxonomy-error').textContent).toContain('differ');

  setInput('Target domain for Tech', 'Engineering');
  clickBtn('Apply Domain Migration');
  await screen.findByText('Engineering / AI (3)');
  expect(payloadsFor(h.calls, 'migrate-glossary-domain')).toEqual([
    { fromDomain: 'Tech', toDomain: 'Engineering' },
  ]);

  clickBtn('Migrate field Engineering / AI');
  setInput('Target field', 'ML');
  clickBtn('Apply Field Migration');
  await screen.findByText('Engineering / ML (3)');

  clickBtn('Migrate field Engineering / ML');
  setInput('Target domain', 'Science');
  setInput('Target field', 'NLP');
  clickBtn('Apply Field Migration');
  await screen.findByText('Science / NLP (3)');
  expect(payloadsFor(h.calls, 'migrate-glossary-field')).toEqual([
    { domain: 'Engineering', fromField: 'AI', toField: 'ML' },
    { domain: 'Engineering', fromField: 'ML', toField: 'NLP', targetDomain: 'Science' },
  ]);
});

it('SET-6: batch remaps/removes orphans and cancels pending load on unmount', async () => {
  const h = await mountManager([
    { domain: 'Legacy', field: 'OldA', cardCount: 2 },
    { domain: 'Legacy', field: 'DropMe', cardCount: 1 },
  ]);
  clickBtn('Apply Orphan Changes');
  expect(screen.getByTestId('taxonomy-error').textContent).toContain('at least one');
  expect(payloadsFor(h.calls, 'batch-migrate-glossary-tags')).toHaveLength(0);

  fireEvent.click(screen.getByLabelText('Action for orphan Legacy / OldA'));
  fireEvent.click(screen.getByRole('option', { name: 'Remap to Tech / AI' }));
  fireEvent.click(screen.getByLabelText('Action for orphan Legacy / DropMe'));
  fireEvent.click(screen.getByRole('option', { name: 'Remove tag from cards' }));
  clickBtn('Apply Orphan Changes');
  await screen.findByTestId('taxonomy-orphans-empty');
  expect(payloadsFor(h.calls, 'batch-migrate-glossary-tags')).toEqual([
    {
      mappings: [
        { from: { domain: 'Legacy', field: 'OldA' }, to: { domain: 'Tech', field: 'AI' } },
        { from: { domain: 'Legacy', field: 'DropMe' }, to: null },
      ],
    },
  ]);

  const deferred = createHarness([], true);
  const onReportResult = vi.fn();
  const { unmount } = renderManager(deferred.client, onReportResult);
  unmount();
  deferred.resolveDeferred(err({ code: 'DB_ERROR', action: 'test', message: 'late error' }));
  await Promise.resolve();
  expect(onReportResult).not.toHaveBeenCalled();
});
