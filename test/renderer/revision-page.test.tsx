import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { App } from '../../src/renderer/App';
import type { IpcClient } from '../../src/renderer/boundary/ipc-client';
import { renderWorkspacePage } from '../../src/renderer/shell/workspaceRouter';
import type { CardEntity, UsefulExpressionCard } from '../../src/shared/contracts/cards';
import type * as ipc from '../../src/shared/contracts/ipc';
import { err, ok, type Result } from '../../src/shared/contracts/result';
import { mockQueryLibraryCards } from './library-query-mock';
import type { AppSettings, PromptId, ShortcutId } from '../../src/shared/contracts/settings';

const SC = Object.fromEntries(
  'nav.newCards=Ctrl+1,nav.library=Ctrl+2,nav.revision=Ctrl+3,nav.practice=Ctrl+4,nav.search=Ctrl+K,nav.settings=Ctrl+,,modal.close=Escape,revision.flip=Space,revision.forget=F,revision.hard=H,revision.easy=E,revision.undo=Ctrl+Z,revision.shuffle=Ctrl+Tab,revision.edit=Ctrl+E,revision.save=Ctrl+S,revision.cancel=Escape'
    .split(',')
    .map((s) => s.split('=')),
) as Record<ShortcutId, string>;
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
  aiUrl: 'https://x.test',
  aiKey: 'k',
  aiModel: 'm',
};
const S4 = {
  semanticMatchDistance: 1.4,
  rewriteMaxCandidates: 100,
  rewriteMinSimilarity: null,
  developerMode: true,
  showPipelineInspector: false,
  llmRefinement: false,
  practiceUsageCount: 0,
};
const SET: AppSettings = { ...S1, ...S2, ...S3, ...S4, customPrompts: {}, customShortcuts: SC };
const D1 = '2026-12-01T00:00:00.000Z';
const M1 = { languagePair: 'zh-en' as const, encounterCount: 1, useCount: 1 };
const M2 = { manualReviewCount: 0, easeFactor: 2.5, lapses: 0 };
const M3 = { nextReviewDate: D1, createdAt: D1, updatedAt: D1 };
const mk = <T extends object>(id: number, state: 0 | 2, x: T) => ({
  ...M1,
  ...M2,
  ...M3,
  id,
  state,
  repetitions: state,
  intervalDays: state * 2,
  ...x,
});
const U1 = { kind: 'useful_expression' as const, meaning: 'Pioneer', definition: 'Pioneer' };
const U2 = { expression: 'break new ground', style: 'Formal' as const };
const UE1: UsefulExpressionCard = mk(1, 2, { ...U1, ...U2 });
const UE4: UsefulExpressionCard = { ...UE1, id: 4, expression: 'brush off', definition: 'Dismiss' };
const G1 = { kind: 'glossary' as const, expression: 'yield curve', meaning: 'Bond return' };
const G2 = { termCn: '收益率曲线', termEn: 'yield curve', defCn: '债券收益', defEn: 'Bond return' };
const G3 = { tags: [{ domain: 'Finance', field: 'Markets' }] };
const EN: readonly [string, ...string[]] = ['step by step'];
const R1 = { kind: 'ready_version' as const, expression: 'step by step', meaning: '循序渐进' };
const R2 = { sourceZh: '循序渐进', translationsEn: EN, syntacticCategory: 'Verb Phrase' as const };
const SEED: readonly [UsefulExpressionCard, CardEntity, CardEntity] = [
  UE1,
  mk(2, 2, { ...G1, ...G2, ...G3 }),
  mk(3, 0, { ...R1, ...R2 }),
];
const Z = { total: 0, due: 0, reviewedToday: 0 };
const BK = { useful_expression: Z, daily_word: Z, glossary: Z, ready_version: Z };
const FAIL = { code: 'LLM_UNREACHABLE' as const, endpoint: 'x', message: 'Timeout' };
const CLOZE_OK = {
  sourceSentence: 'We break new ground daily.',
  promptZh: '我们每天都在探索新路子。',
  contextHint: 'pioneering fresh territory',
};
const miss = (id: string | number) =>
  err({ code: 'NOT_FOUND' as const, entity: 'card' as const, id, message: 'Missing' });
type Store = { cards: CardEntity[]; seq: number; paused: boolean; logs: Map<number, CardEntity> };
function makeRpc(st: Store): Partial<Record<ipc.IpcChannel, (p: unknown) => Result<unknown>>> {
  const byId = (id: number) => st.cards.find((c) => c.id === id);
  const put = (u: CardEntity) => ((st.cards = st.cards.map((c) => (c.id === u.id ? u : c))), u);
  const all = () => ok([...st.cards]);
  const dp = {} as Record<PromptId, string>;
  return {
    ping: () => ok('pong'),
    'window-control': () => ok({ isMaximized: false }),
    'get-taxonomy-counts': () => ok([]),
    'get-settings': () => ok({ settings: SET, defaultPrompts: dp, defaultShortcuts: SC }),
    'generate-revision-cloze': () => ok(CLOZE_OK),
    'get-due-cards': all,
    'get-cards': all,
    'query-library-cards': (p) =>
      ok(
        mockQueryLibraryCards(
          st.cards,
          p as ipc.IpcChannelMap['query-library-cards']['req'],
          '2099-01-01T00:00:00.000Z',
        ),
      ),
    'search-cards': all,
    'get-dashboard-stats': () => {
      const n = st.cards.length;
      return ok({
        dueCount: n,
        reviewedTodayCount: 0,
        nextDueAt: null,
        retentionRate: null,
        totalCards: n,
        byKind: BK,
      });
    },
    'get-card': (p) => ok(byId((p as { id: number }).id) ?? UE1),
    'sync-revision-prefetch': (p) => {
      if ((p as ipc.IpcChannelMap['sync-revision-prefetch']['req']).resumePaused === true)
        st.paused = false;
      return ok({ entries: [], circuitPaused: st.paused });
    },
    'review-card': (p) => {
      const { id, rating } = p as ipc.IpcChannelMap['review-card']['req'];
      const cur = byId(id) ?? UE1;
      const reviewLogId = st.seq++;
      st.logs.set(reviewLogId, cur);
      const requeueInSession = rating === 'forgot' || (rating === 'hard' && cur.state !== 2);
      const card = put({ ...cur, repetitions: cur.repetitions + 1 });
      return ok({ card, reviewLogId, rating, requeueInSession });
    },
    'undo-review': (p) => ok(put(st.logs.get((p as { reviewLogId: number }).reviewLogId) ?? UE1)),
    'update-card': (p) => {
      const { id, patch } = p as ipc.IpcChannelMap['update-card']['req'];
      return ok(put({ ...(byId(id) ?? UE1), ...patch }));
    },
  };
}
function createHarness(seed: readonly CardEntity[] = SEED) {
  const st: Store = { cards: [...seed], seq: 10, paused: false, logs: new Map() };
  const rpc = makeRpc(st);
  const calls: Array<{ channel: ipc.IpcChannel; payload: unknown }> = [];
  let onCloze: ((ev: ipc.RevisionClozeEvent) => void) | undefined;
  const noop = () => () => undefined;
  const invoke: IpcClient['invoke'] = (ch, ...args) => {
    calls.push({ channel: ch, payload: args[0] });
    return Promise.resolve(
      (rpc[ch]?.(args[0]) ?? miss(ch)) as Result<ipc.IpcChannelMap[typeof ch]['res']>,
    );
  };
  const emit = (ev: ipc.RevisionClozeEvent) => {
    act(() => {
      onCloze?.(ev);
    });
  };
  const client: IpcClient = {
    invoke,
    onWindowMaximized: noop,
    onUpdaterEvent: noop,
    onRevisionClozeEvent: (fn) => ((onCloze = fn), () => ((onCloze = undefined), undefined)),
  };
  return { client, calls, emit, rpc };
}
type H = ReturnType<typeof createHarness>;
const click = (n: string | RegExp) => fireEvent.click(screen.getByRole('button', { name: n }));
const key = (k: string, ctrlKey = false) => fireEvent.keyDown(window, { key: k, ctrlKey });
const step = (k: string) => (key(' '), key(k));
const stepUe = (k: string) => (key(' '), key(' '), key(k));
const txt = (id: string) => screen.getByTestId(id).textContent;
const waitId = (id: string) => screen.findByTestId(id);
const gone = (id: string) => (expect(screen.queryByTestId(id)).toBeNull(), true);
const pay = (h: H, ch: ipc.IpcChannel) =>
  h.calls.filter((c) => c.channel === ch).map((c) => c.payload);
const emitE = (h: H, entry: ipc.RevisionClozeEntry) => {
  h.emit({ type: 'entry-updated', entry });
};
const waitSync = (h: H, req: object) =>
  waitFor(() => {
    expect(pay(h, 'sync-revision-prefetch')).toContainEqual(req);
  });
const face = (p: string, a: string) => {
  expect(txt('revision-prompt')).toContain(p);
  key(' ');
  expect(txt('revision-answer')).toContain(a);
};
async function mountRev(seed?: readonly CardEntity[]) {
  const h = createHarness(seed);
  render(<App client={h.client} renderPage={renderWorkspacePage} />);
  await screen.findByRole('navigation', { name: 'Views' });
  click(/^Revision/);
  await screen.findByRole('region', { name: 'Revision' });
  return h;
}
async function drillFrom(nav: string, wait: string, btn: string, id: number, chip?: string) {
  click(nav);
  if (chip !== undefined) click(chip);
  await waitId(wait);
  click(btn);
  await waitId(`revision-card-${String(id)}`);
}
afterEach(cleanup);
it('REV-1/2/6: grades Space/F/H/E, requeues Forgot, and drills from Library/Search', async () => {
  const h = await mountRev();
  await waitId('revision-card-1');
  expect(txt('revision-remaining')).toContain('3');
  key(' ');
  gone('revision-answer');
  emitE(h, { cardId: 1, epoch: 0, status: 'ready', cloze: CLOZE_OK });
  // Stage 0 -> Stage 1 (Hint): answer and rating shortcuts stay hidden.
  expect(txt('cloze-prompt')).toContain('我们每天都在探索新路子。');
  expect(screen.getByTestId('cloze-prompt').querySelector('strong')).toBeNull();
  gone('revision-hint');
  key('f');
  expect(pay(h, 'review-card')).toHaveLength(0);
  key(' ');
  expect(txt('revision-hint')).toContain('pioneering fresh territory');
  gone('revision-answer');
  key('f');
  expect(pay(h, 'review-card')).toHaveLength(0);
  // Stage 1 -> Stage 2 (Answer): back and rating buttons appear.
  key(' ');
  expect(txt('revision-answer')).toContain('break new ground');
  expect(txt('revision-source-sentence')).toContain('We break new ground daily.');
  key('f');
  await waitId('revision-card-2');
  expect(pay(h, 'review-card')).toContainEqual({ id: 1, rating: 'forgot' });
  step(' ');
  await waitId('revision-card-3');
  step('e');
  await waitId('revision-card-1');
  emitE(h, { cardId: 1, epoch: 1, status: 'ready', cloze: CLOZE_OK });
  stepUe('h');
  await waitId('revision-empty');
  expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('3');
  await drillFrom('Library', 'library-card-2', 'Drill yield curve', 2);
  expect(pay(h, 'get-card')).toContainEqual({ id: 2 });
  click('Back to Due Queue');
  await waitId('revision-card-1');
  await drillFrom('Library', 'library-card-3', 'Drill step by step', 3, 'Due only');
  expect(pay(h, 'get-card')).toContainEqual({ id: 3 });
  expect(
    pay(h, 'query-library-cards').some(
      (p) => (p as ipc.IpcChannelMap['query-library-cards']['req']).dueOnly === true,
    ),
  ).toBe(true);
});
it('REV-2/3/6: reverts via Ctrl+Z, shuffles via Ctrl+Tab, and reverses Glossary/Ready Version', async () => {
  const random = vi.spyOn(Math, 'random').mockReturnValue(0.1);
  const h = await mountRev([SEED[1], SEED[2], SEED[0]]);
  await waitId('revision-card-2');
  expect(screen.queryByRole('button', { name: /ZH ->|EN ->/ })).toBeNull();
  expect(screen.getByText('Finance / Markets')).toBeTruthy();
  face('yield curve', '收益率曲线');
  random.mockReturnValue(0.8);
  key(' ');
  await waitId('revision-card-3');
  face('循序渐进', 'step by step');
  expect(screen.getByText('step by step').classList.contains('sm:text-3xl')).toBe(true);
  random.mockRestore();
  key('z', true);
  await waitId('revision-card-2');
  expect(pay(h, 'undo-review')).toContainEqual({ reviewLogId: 10 });
  gone('revision-answer');
  key(' ');
  key('Tab', true);
  gone('revision-answer');
});
it('REV-3/4: edits inline via Ctrl+E/Ctrl+S/Escape and ignores bare keys in inputs', async () => {
  const h = await mountRev([UE1]);
  await waitId('revision-card-1');
  fireEvent.keyDown(screen.getByRole('searchbox', { name: 'Quick search' }), { key: ' ' });
  gone('revision-answer');
  key('e', true);
  await waitId('revision-inline-edit');
  const expr = screen.getByLabelText('Expression');
  [' ', 'f'].forEach((k) => fireEvent.keyDown(expr, { key: k }));
  expect(pay(h, 'review-card')).toHaveLength(0);
  const saveAs = (value: string) => {
    fireEvent.change(expr, { target: { value } });
    key('s', true);
  };
  saveAs('');
  expect(await waitId('revision-edit-error')).toBeTruthy();
  saveAs('blaze a trail');
  await waitFor(() => gone('revision-inline-edit'));
  emitE(h, { cardId: 1, epoch: 1, status: 'ready', cloze: CLOZE_OK });
  key(' ');
  expect(txt('revision-hint')).toContain('pioneering fresh territory');
  key(' ');
  expect(txt('revision-answer')).toContain('blaze a trail');
  key('e', true);
  await waitId('revision-inline-edit');
  key('Escape');
  gone('revision-inline-edit');
});
it('REV-5: displays a ready cloze silently', async ({ onTestFinished }) => {
  const audio = vi.fn();
  vi.stubGlobal('AudioContext', audio);
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });
  const h = await mountRev([UE1]);
  await waitId('revision-card-1');
  emitE(h, { cardId: 1, epoch: 0, status: 'ready', cloze: CLOZE_OK });
  expect(txt('cloze-prompt')).toContain('我们每天都在探索新路子。');
  expect(audio).not.toHaveBeenCalled();
});
it('REV-5/ADR-0010: syncs prefetch, resumes circuit-breaker, and offers Retry/plain/Skip', async () => {
  const h = await mountRev([UE1, UE4, SEED[1]]);
  await waitId('revision-card-1');
  const req = { activeCardId: 1, upcomingCardIds: [4, 2] };
  await waitSync(h, req);
  emitE(h, { cardId: 1, epoch: 0, status: 'ready', cloze: CLOZE_OK });
  expect(txt('cloze-prompt')).toContain('我们每天都在探索新路子。');
  h.emit({ type: 'circuit-paused', error: { ...FAIL, statusCode: 429, message: 'Quota hit' } });
  expect(txt('cloze-circuit-banner')).toContain('Quota hit');
  click('Resume');
  await waitSync(h, { ...req, resumePaused: true });
  gone('cloze-circuit-banner');
  emitE(h, { cardId: 1, epoch: 0, status: 'failed', error: FAIL });
  await waitId('revision-card-4');
  emitE(h, { cardId: 4, epoch: 0, status: 'failed', error: FAIL });
  await waitId('revision-card-2');
  step(' ');
  await waitId('revision-card-1');
  expect(txt('cloze-error-panel')).toContain('Timeout');
  click('Retry');
  await waitId('cloze-prompt');
  expect(pay(h, 'generate-revision-cloze')).toContainEqual({ cardId: 1, forceRegenerate: true });
  emitE(h, { cardId: 1, epoch: 1, status: 'failed', error: FAIL });
  expect(txt('cloze-error-panel')).toContain('Timeout');
  click('Skip');
  await waitId('revision-card-4');
  click('Skip');
  await waitId('revision-card-1');
  click('Review without prompt');
  expect(txt('plain-card-prompt')).toContain('Pioneer');
  step(' ');
  await waitId('revision-card-4');
  expect(screen.getByRole('button', { name: 'Skip' }).hasAttribute('disabled')).toBe(true);
});

it('reports identical Sketch failures once per Retry failed batch and keeps both failures', async () => {
  const h = await mountRev([SEED[1], UE1, UE4]);
  await waitId('revision-card-2');
  const error = {
    code: 'EXTERNAL_API_ERROR' as const,
    service: 'sketch_engine' as const,
    statusCode: 503,
    message: 'Sketch Engine unavailable (HTTP 503). Retry later.',
  };

  for (const cardId of [1, 4]) emitE(h, { cardId, epoch: 0, status: 'failed', error });
  const batch = { activeCardId: 2, upcomingCardIds: [4, 1], retryFailed: true };
  const retry = async (request: typeof batch) => {
    click('Retry failed');
    await waitSync(h, request);
    for (const cardId of [1, 4]) emitE(h, { cardId, epoch: 0, status: 'pending' });
  };
  await retry(batch);
  for (const cardId of [1, 4]) emitE(h, { cardId, epoch: 0, status: 'failed', error });
  await screen.findByText(/2 failed/);
  expect(pay(h, 'generate-revision-cloze')).toHaveLength(0);
  expect(screen.getAllByText(/HTTP 503/)).toHaveLength(1);
  click('Dismiss notification');
  const reordered = { ...batch, upcomingCardIds: [1, 4] };
  await retry(reordered);
  emitE(h, { cardId: 1, epoch: 0, status: 'failed', error });
  emitE(h, { cardId: 4, epoch: 0, status: 'failed', error: FAIL });
  await screen.findByText(/2 failed/);
  expect(
    pay(h, 'sync-revision-prefetch').filter(
      (p) => (p as { retryFailed?: boolean }).retryFailed === true,
    ),
  ).toEqual([batch, reordered]);
  expect(screen.getAllByText(/HTTP 503/)).toHaveLength(1);
  expect(screen.getByText(/LLM_UNREACHABLE/)).toBeTruthy();
});

it('silently moves an unseen miss behind healthy cards and excludes it from batch retry', async () => {
  const h = await mountRev([SEED[1], UE1, UE4]);
  await waitId('revision-card-2');
  const error = {
    code: 'EXTERNAL_API_ERROR' as const,
    service: 'sketch_engine' as const,
    sketchReason: 'sketch_no_match' as const,
    message: 'No matching example',
  };
  emitE(h, { cardId: 1, epoch: 0, status: 'failed', error });
  await waitSync(h, { activeCardId: 2, upcomingCardIds: [4, 1] });
  expect(screen.queryByText(/moved to end/)).toBeNull();
  expect(screen.queryByRole('button', { name: 'Retry failed' })).toBeNull();
  emitE(h, { cardId: 4, epoch: 0, status: 'failed', error });
  step(' ');
  await waitId('revision-card-4');
  expect(txt('cloze-error-panel')).toContain('No matching example');
  expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy();
});

it('places the Daily Word image before the Chinese prompt', async () => {
  const daily = mk(5, 0, {
    kind: 'daily_word' as const,
    expression: 'shelf',
    meaning: '书架',
    promptZh: '书架',
    candidates: ['shelf'] as const,
    imageFilename: 'shelf.png',
  });
  await mountRev([daily]);
  const front = await waitId('revision-prompt');
  expect([...front.querySelectorAll('img, p')].map((el) => el.tagName)).toEqual(['IMG', 'P']);
});

it('keeps the card directly below the header with corpus assistance in Developer Mode', async () => {
  const h = await mountRev([UE1]);
  const card = await waitId('revision-card-1');
  const cloze = { ...CLOZE_OK, source: { excerpts: 3 } };
  emitE(h, { cardId: 1, epoch: 0, status: 'ready', cloze });
  expect(screen.queryByText(/corpus excerpts/u)).toBeNull();
  expect(card.closest('section')?.children).toHaveLength(2);
});

it('times out a Sketch fallback and shows it independently for the next card', async ({
  onTestFinished,
}) => {
  const h = await mountRev([UE1, UE4]);
  await waitId('revision-card-1');
  const cloze = { ...CLOZE_OK, source: { excerpts: 0, fallback: 'sketch_quota' as const } };
  const notice = 'Dismiss sketch_quota notice';
  emitE(h, { cardId: 4, epoch: 0, status: 'ready', cloze });
  expect(screen.queryByRole('button', { name: notice })).toBeNull();
  vi.useFakeTimers();
  onTestFinished(() => {
    vi.useRealTimers();
  });
  emitE(h, { cardId: 1, epoch: 0, status: 'ready', cloze });
  act(() => {
    vi.advanceTimersByTime(2999);
  });
  expect(screen.getByRole('button', { name: notice })).toBeTruthy();
  expect(screen.queryByText(/AI only ·/u)).toBeNull();
  act(() => {
    vi.advanceTimersByTime(1);
  });
  expect(screen.queryByRole('button', { name: notice })).toBeNull();
  vi.useRealTimers();
  stepUe(' ');
  await waitId('revision-card-4');
  await screen.findByRole('button', { name: notice });
  click(notice);
  emitE(h, { cardId: 4, epoch: 0, status: 'ready', cloze });
  expect(screen.queryByRole('button', { name: notice })).toBeNull();
  expect(txt('cloze-prompt')).toContain('我们每天都在探索新路子。');
});
