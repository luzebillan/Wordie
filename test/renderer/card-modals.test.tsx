import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { IpcClient } from '../../src/renderer/boundary/ipc-client';
import { CardPreviewModal } from '../../src/renderer/components/CardPreviewModal';
import { NewCardModal } from '../../src/renderer/components/NewCardModal';
import type { ToastKind } from '../../src/renderer/shell/types';
import type { CardBase, CardEntity, UsefulExpressionCard } from '../../src/shared/contracts/cards';
import type { IpcChannel, IpcChannelMap } from '../../src/shared/contracts/ipc';
import { err, ok, type Result } from '../../src/shared/contracts/result';

const cardBase = (id: number, expression: string, meaning: string): CardBase => ({
  id,
  languagePair: 'zh-en',
  expression,
  meaning,
  encounterCount: 5,
  useCount: 2,
  manualReviewCount: 3,
  state: 2,
  repetitions: 3,
  intervalDays: 10,
  easeFactor: 2.5,
  lapses: 0,
  nextReviewDate: '2026-12-10',
  createdAt: '2026-11-01T00:00:00.000Z',
  updatedAt: '2026-11-10T00:00:00.000Z',
});
const USEFUL_CARD: UsefulExpressionCard = {
  ...cardBase(10, 'in the nick of time', 'just before it is too late'),
  kind: 'useful_expression',
  definition: 'just before it is too late',
  nuance: 'conveys relief after a narrow escape',
  examples: ['She reached the station in the nick of time.'],
  style: 'Spoken',
};
const OTHER_CARDS: readonly [CardEntity, CardEntity, CardEntity] = [
  {
    ...cardBase(20, 'bike lane', '专用自行车道'),
    kind: 'daily_word',
    promptZh: '专用自行车道',
    candidates: ['bike lane', 'cycle track'],
    imageFilename: 'bike-lane.png',
  },
  {
    ...cardBase(30, 'distributed consensus', '分布式共识'),
    kind: 'glossary',
    termCn: '分布式共识',
    termEn: 'distributed consensus',
    defCn: '多节点达成一致的协议机制',
    defEn: 'agreement across independent nodes',
    tags: [{ domain: 'Computing', field: 'Systems' }],
  },
  {
    ...cardBase(40, 'on the whole', '总体而言'),
    kind: 'ready_version',
    sourceZh: '总体而言',
    translationsEn: ['on the whole', 'all things considered'],
    syntacticCategory: 'Adjective Phrase',
  },
];

type Handlers = Partial<{ [C in IpcChannel]: () => Result<IpcChannelMap[C]['res']> }>;

function createHarness(h: Handlers = {}) {
  const calls: Array<{ channel: IpcChannel; payload: unknown }> = [];
  const sub = () => () => undefined;
  const client: IpcClient = {
    invoke: <C extends IpcChannel>(
      channel: C,
      ...args: [undefined] extends [IpcChannelMap[C]['req']] ? [] : [IpcChannelMap[C]['req']]
    ) => {
      calls.push({ channel, payload: args[0] });
      const fn = h[channel];
      const res: Result<IpcChannelMap[C]['res']> =
        fn !== undefined
          ? fn()
          : channel === 'find-similar-cards'
            ? ok([])
            : err({ code: 'NOT_FOUND', entity: 'card', id: channel, message: `No ${channel}` });
      return Promise.resolve(res);
    },
    onWindowMaximized: sub,
    onUpdaterEvent: sub,
    onRevisionClozeEvent: sub,
  };
  return { client, calls };
}

type MutableSpeechHost = {
  speechSynthesis?:
    { speak: (u: SpeechSynthesisUtterance) => void; cancel?: () => void } | undefined;
  SpeechSynthesisUtterance?: (new (text?: string) => SpeechSynthesisUtterance) | undefined;
};
const speechHost: MutableSpeechHost = globalThis;
const [savedSpeech, savedUtterance] = [
  speechHost.speechSynthesis,
  speechHost.SpeechSynthesisUtterance,
];
const setField = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const getField = (label: string) =>
  screen.getByLabelText<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(label).value;
const clickBtn = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
afterEach(() => {
  cleanup();
  speechHost.speechSynthesis = savedSpeech;
  speechHost.SpeechSynthesisUtterance = savedUtterance;
});

const openPreview = (client: IpcClient, opts: { cardId?: number; card?: CardEntity } = {}) => {
  const props = { client, onClose: vi.fn(), onReportResult: vi.fn() };
  return { ...render(<CardPreviewModal {...props} {...opts} />), ...props };
};
const openNewCard = (client: IpcClient) => {
  const props = {
    client,
    onClose: vi.fn(),
    onReportResult: vi.fn(),
    onNotify: vi.fn<(kind: ToastKind, message: string) => void>(),
    onRefreshStats: vi.fn(() => Promise.resolve()),
  };
  render(<NewCardModal {...props} />);
  return props;
};

describe('CardPreviewModal: load, error, counters, similar cards, close', () => {
  it('loads cardId via get-card, renders useful_expression, similar cards, and closes', async () => {
    const h = createHarness({
      'get-card': () => ok(USEFUL_CARD),
      'find-similar-cards': () => ok([{ card: OTHER_CARDS[0], similarity: 0.864 }]),
    });
    const { onClose, onReportResult } = openPreview(h.client, { cardId: 10 });
    expect(screen.getByRole('status').textContent).toBe('Loading card...');
    expect(await screen.findByText('in the nick of time')).toBeTruthy();
    expect(screen.getByText(/Spoken/)).toBeTruthy();
    expect(screen.getByText(/conveys relief/)).toBeTruthy();
    const counters = screen.getByTestId('card-preview-counters').textContent;
    expect(counters).toMatch(/Encounters: 5.*Uses: 2.*Manual reviews: 3/);
    expect(await screen.findByText(/bike lane/)).toBeTruthy();
    expect(screen.getByText(/86%/)).toBeTruthy();
    const expectedText = `${USEFUL_CARD.expression} — ${USEFUL_CARD.meaning}`;
    expect(h.calls[1]).toEqual({
      channel: 'find-similar-cards',
      payload: { text: expectedText, limit: 5, excludeId: 10 },
    });
    expect(onReportResult).toHaveBeenCalledTimes(2);
    clickBtn('Close');
    const esc = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true });
    esc.preventDefault();
    window.dispatchEvent(esc);
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('displays get-card error alert and reports failed result', async () => {
    const h = createHarness({
      'get-card': () => err({ code: 'NOT_FOUND', entity: 'card', id: 99, message: 'Card missing' }),
    });
    const { onReportResult } = openPreview(h.client, { cardId: 99 });
    expect((await screen.findByRole('alert')).textContent).toContain('[NOT_FOUND] Card missing');
    expect(onReportResult).toHaveBeenCalledTimes(1);
  });
});

describe('CardPreviewModal: all card kinds and Web Speech', () => {
  it('renders daily_word, glossary, and ready_version kinds with empty similar fallback', async () => {
    const h = createHarness();
    const { rerender, onClose, onReportResult } = openPreview(h.client, { card: OTHER_CARDS[0] });
    expect(screen.getByText(/bike lane \/ cycle track/)).toBeTruthy();
    expect(screen.getByText(/bike-lane.png/)).toBeTruthy();
    expect(await screen.findByText('No similar cards found.')).toBeTruthy();
    const base = { client: h.client, onClose, onReportResult };
    rerender(<CardPreviewModal {...base} card={OTHER_CARDS[1]} />);
    expect(screen.getByText('Computing / Systems')).toBeTruthy();
    rerender(<CardPreviewModal {...base} card={OTHER_CARDS[2]} />);
    expect(screen.getByText(/Adjective Phrase/)).toBeTruthy();
    expect(screen.getByText('all things considered')).toBeTruthy();
  });

  it('speaks via Web Speech API and shows fallback notice when unavailable', async () => {
    const spoken: Array<{ text: string; lang: string }> = [];
    const cancel = vi.fn();
    class FakeUtterance {
      lang = '';
      constructor(public text = '') {}
    }
    speechHost.speechSynthesis = {
      cancel,
      speak: (u) => void spoken.push({ text: u.text, lang: u.lang }),
    };
    speechHost.SpeechSynthesisUtterance =
      FakeUtterance as unknown as typeof SpeechSynthesisUtterance;
    openPreview(createHarness().client, { card: USEFUL_CARD });
    clickBtn('Pronounce expression');
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(spoken).toEqual([{ text: 'in the nick of time', lang: 'en-US' }]);
    speechHost.speechSynthesis = undefined;
    clickBtn('Pronounce expression');
    const notice = await screen.findByRole('status');
    expect(notice.textContent).toBe('Speech synthesis is unavailable.');
  });
});

describe('NewCardModal: validation, AI fill, and close', () => {
  it('validates required fields and closes on Close button and Escape', () => {
    const h = createHarness();
    const { onClose } = openNewCard(h.client);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'AI Fill' }).disabled).toBe(true);
    clickBtn('Save Card');
    expect(screen.getByRole('alert').textContent).toBe('Expression and definition are required.');
    expect(h.calls).toHaveLength(0);
    clickBtn('Close');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('fills fields via generate-expression AI Fill and surfaces AI errors', async () => {
    let fail = true;
    const h = createHarness({
      'generate-expression': () =>
        fail
          ? err({ code: 'LLM_UNREACHABLE', endpoint: 'https://bboluo.com/v1', message: 'Offline' })
          : ok({
              definition: 'assess carefully',
              nuance: 'careful',
              examples: ['Ex.'],
              style: 'Formal',
            }),
    });
    openNewCard(h.client);
    setField('Expression', ' take stock of ');
    setField('Context (optional)', 'review');
    clickBtn('AI Fill');
    expect((await screen.findByRole('alert')).textContent).toBe('[LLM_UNREACHABLE] Offline');
    fail = false;
    clickBtn('AI Fill');
    await waitFor(() => {
      expect(getField('Definition')).toBe('assess carefully');
    });
    expect(getField('Nuance (optional)')).toBe('careful');
    expect(screen.getByLabelText('Register style').textContent).toBe('Formal');
    expect(h.calls[0]).toEqual({
      channel: 'generate-expression',
      payload: { expression: 'take stock of', context: 'review' },
    });
  });
});

describe('NewCardModal: create-card submit and error handling', () => {
  it('handles create-card error then submits successfully with stats refresh and notify', async () => {
    let fail = true;
    const h = createHarness({
      'create-card': () =>
        fail
          ? err({ code: 'CONFLICT_ERROR', reason: 'duplicate', message: 'Already exists' })
          : ok(USEFUL_CARD),
    });
    const { onClose, onNotify, onRefreshStats, onReportResult } = openNewCard(h.client);
    setField('Expression', ' in the nick of time ');
    fireEvent.click(screen.getByLabelText('Register style'));
    fireEvent.click(screen.getByRole('option', { name: 'Spoken' }));
    setField('Definition', ' just before it is too late ');
    setField('Nuance (optional)', ' conveys relief ');
    setField('Examples (one per line)', 'First line.\n\n  Second line.  ');
    clickBtn('Save Card');
    expect((await screen.findByRole('alert')).textContent).toBe('[CONFLICT_ERROR] Already exists');
    expect(onClose).not.toHaveBeenCalled();
    fail = false;
    clickBtn('Save Card');
    await waitFor(() => {
      expect(onClose).toHaveBeenCalledTimes(1);
    });
    expect([onRefreshStats.mock.calls.length, onReportResult.mock.calls.length]).toEqual([1, 2]);
    expect(onNotify).toHaveBeenCalledWith('info', 'Saved "in the nick of time" to your bank.');
    expect(h.calls[1]).toEqual({
      channel: 'create-card',
      payload: {
        kind: 'useful_expression',
        expression: 'in the nick of time',
        definition: 'just before it is too late',
        style: 'Spoken',
        nuance: 'conveys relief',
        examples: ['First line.', 'Second line.'],
      },
    });
  });
});
