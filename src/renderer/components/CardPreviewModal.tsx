import { Loader2, Volume2, X } from 'lucide-react';
import { useEffect, useState, type ReactElement } from 'react';
import type { CardEntity } from '../../shared/contracts/cards';
import type { DomainError } from '../../shared/contracts/errors';
import type { IpcChannelMap } from '../../shared/contracts/ipc';
import type { Result } from '../../shared/contracts/result';
import type { IpcClient } from '../boundary/ipc-client';
import { CardPreviewBody } from '../library/CardPreviewBody';
import { CARD_KIND_LABELS } from '../library/libraryFilters';
import {
  MODAL_BACKDROP_CLS,
  MODAL_CLOSE_BTN_CLS,
  MODAL_HEADER_CLS,
  MODAL_SURFACE_CLS,
} from '../library/modalStyles';
import { useBackdropDismiss } from '../library/useBackdropDismiss';
import { FORM_ALERT_CLS } from '../new-cards/formHelpers';

type SimilarItem = IpcChannelMap['find-similar-cards']['res'][number];
type SpeechHost = Readonly<{
  speechSynthesis?: Readonly<{
    speak: (utterance: SpeechSynthesisUtterance) => void;
    cancel?: () => void;
  }>;
  SpeechSynthesisUtterance?: new (text?: string) => SpeechSynthesisUtterance;
}>;
type CardPreviewModalProps = Readonly<{
  client: IpcClient;
  onCounterSaved?: (card: CardEntity) => void;
  cardId?: number | undefined;
  card?: CardEntity | undefined;
  onClose: () => void;
  onReportResult: <T>(result: Result<T>) => void;
}>;

const KIND_PILL =
  'px-2.5 py-0.5 rounded-lg bg-purple-100 dark:bg-purple-900/40 text-purple-700 dark:text-purple-300 text-xs font-bold uppercase tracking-wider';

function speakExpression(text: string): boolean {
  const host: SpeechHost = globalThis;
  if (host.speechSynthesis === undefined || host.SpeechSynthesisUtterance === undefined) {
    return false;
  }
  host.speechSynthesis.cancel?.();
  const utterance = new host.SpeechSynthesisUtterance(text);
  utterance.lang = 'en-US';
  host.speechSynthesis.speak(utterance);
  return true;
}

function useLoadedCard(
  client: IpcClient,
  cardProp: CardEntity | undefined,
  cardId: number | undefined,
  onReportResult: <T>(result: Result<T>) => void,
) {
  const [fetched, setFetched] = useState<CardEntity | null>(null);
  const [loadError, setLoadError] = useState<DomainError | null>(null);
  const [similar, setSimilar] = useState<readonly SimilarItem[]>([]);
  const activeCard = cardProp ?? fetched;

  useEffect(() => {
    if (cardProp !== undefined || cardId === undefined) return;
    let cancelled = false;
    setFetched(null);
    setLoadError(null);
    void client.invoke('get-card', { id: cardId }).then((res) => {
      if (cancelled) return;
      onReportResult(res);
      setLoadError(res.ok ? null : res.error);
      if (res.ok) setFetched(res.value);
    });
    return () => {
      cancelled = true;
    };
  }, [client, cardProp, cardId, onReportResult]);

  useEffect(() => {
    if (activeCard === null) return;
    let cancelled = false;
    setSimilar([]);
    const text = `${activeCard.expression} — ${activeCard.meaning}`;
    void client
      .invoke('find-similar-cards', { text, limit: 5, excludeId: activeCard.id })
      .then((res) => {
        if (cancelled) return;
        onReportResult(res);
        if (res.ok) setSimilar(res.value);
      });
    return () => {
      cancelled = true;
    };
  }, [client, activeCard, onReportResult]);

  return { activeCard, loadError, similar };
}

function PreviewHeader(
  p: Readonly<{ card: CardEntity | null; onSpeak: () => void; onClose: () => void }>,
): ReactElement {
  const badge =
    p.card?.kind === 'useful_expression'
      ? p.card.style
      : p.card?.kind === 'ready_version'
        ? p.card.syntacticCategory
        : null;
  return (
    <header className={MODAL_HEADER_CLS}>
      <div className="flex items-center gap-2 flex-wrap min-w-0">
        <span className={KIND_PILL}>
          {p.card !== null ? CARD_KIND_LABELS[p.card.kind] : 'Card Preview'}
        </span>
        {badge !== null ? (
          <span className="px-2 py-0.5 rounded-md bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-300 text-xs font-semibold">
            {badge}
          </span>
        ) : null}
      </div>
      <div className="flex items-center gap-1 shrink-0">
        {p.card !== null ? (
          <button
            type="button"
            aria-label="Pronounce expression"
            title="Pronounce expression"
            className={MODAL_CLOSE_BTN_CLS}
            onClick={p.onSpeak}
          >
            <Volume2 className="w-4 h-4" aria-hidden="true" />
          </button>
        ) : null}
        <button
          type="button"
          aria-label="Close"
          title="Close (Esc)"
          className={MODAL_CLOSE_BTN_CLS}
          onClick={p.onClose}
        >
          <X className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>
    </header>
  );
}

type Counter = IpcChannelMap['increment-card-counter']['req']['counter'];
type CounterActions = Pick<CardPreviewModalProps, 'client' | 'onReportResult' | 'onCounterSaved'>;
const COUNTERS: readonly (readonly [Counter, string])[] = [
  ['encounterCount', 'Encounters'],
  ['useCount', 'Uses'],
  ['manualReviewCount', 'Manual reviews'],
];

function PreviewCounters({
  card,
  client,
  onReportResult,
  onCounterSaved,
}: CounterActions & Readonly<{ card: CardEntity }>): ReactElement {
  const [saved, setSaved] = useState<CardEntity | null>(null);
  const [busy, setBusy] = useState(false);
  const increment = async (counter: Counter) => {
    setBusy(true);
    const res = await client.invoke('increment-card-counter', { id: card.id, counter });
    setBusy(false);
    onReportResult(res);
    if (res.ok) {
      setSaved(res.value);
      onCounterSaved?.(res.value);
    }
  };
  const current = saved ?? card;
  return (
    <div
      className="flex flex-wrap items-center gap-2 pt-3 border-t border-gray-100 dark:border-gray-800/80"
      data-testid="card-preview-counters"
    >
      {COUNTERS.map(([field, label]) => (
        <button
          key={field}
          type="button"
          className="px-2.5 py-1 rounded-lg bg-gray-100 dark:bg-gray-800/80 text-gray-600 dark:text-gray-300 text-xs font-medium hover:bg-purple-100 dark:hover:bg-purple-900 cursor-pointer disabled:opacity-50"
          aria-label={label + ' +1'}
          disabled={busy}
          onClick={() => void increment(field)}
        >
          {label}: {current[field]} <span className="font-semibold">+1</span>
        </button>
      ))}
    </div>
  );
}

function PreviewContent(
  p: Readonly<{
    actions: CounterActions;
    activeCard: CardEntity | null;
    loadError: DomainError | null;
    similar: readonly SimilarItem[];
    speechNotice: string | null;
  }>,
): ReactElement {
  if (p.loadError !== null) {
    return (
      <div className={FORM_ALERT_CLS} role="alert">
        [{p.loadError.code}] {p.loadError.message}
      </div>
    );
  }
  if (p.activeCard === null) {
    return (
      <p
        className="py-16 flex items-center justify-center gap-2 text-sm text-gray-400 dark:text-gray-500 m-0"
        role="status"
      >
        <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
        Loading card...
      </p>
    );
  }
  return (
    <CardPreviewBody
      counters={<PreviewCounters key={p.activeCard.id} card={p.activeCard} {...p.actions} />}
      card={p.activeCard}
      similar={p.similar}
      speechNotice={p.speechNotice}
    />
  );
}

export function CardPreviewModal(props: CardPreviewModalProps): ReactElement {
  const { client, cardId, card, onClose, onReportResult } = props;
  const { activeCard, loadError, similar } = useLoadedCard(client, card, cardId, onReportResult);
  const [speechNotice, setSpeechNotice] = useState<string | null>(null);
  const backdropHandlers = useBackdropDismiss(onClose);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      // Do not bail on defaultPrevented: useAppShell also handles Escape.
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [onClose]);

  const handleSpeak = (): void => {
    if (activeCard === null) return;
    setSpeechNotice(
      speakExpression(activeCard.expression) ? null : 'Speech synthesis is unavailable.',
    );
  };

  return (
    <div
      className={MODAL_BACKDROP_CLS}
      role="dialog"
      aria-modal="true"
      aria-label="Card preview"
      {...backdropHandlers}
    >
      <div className={MODAL_SURFACE_CLS}>
        <PreviewHeader card={activeCard} onSpeak={handleSpeak} onClose={onClose} />
        <div className="flex-1 overflow-y-auto p-6">
          <PreviewContent
            actions={props}
            activeCard={activeCard}
            loadError={loadError}
            similar={similar}
            speechNotice={speechNotice}
          />
        </div>
      </div>
    </div>
  );
}
