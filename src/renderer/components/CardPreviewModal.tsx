import { useEffect, useState, type ReactElement } from 'react';
import type { CardEntity, UsefulExpressionCard } from '../../shared/contracts/cards';
import type { DomainError } from '../../shared/contracts/errors';
import type { IpcChannelMap } from '../../shared/contracts/ipc';
import type { Result } from '../../shared/contracts/result';
import type { IpcClient } from '../boundary/ipc-client';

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
  cardId?: number | undefined;
  card?: CardEntity | undefined;
  onClose: () => void;
  onReportResult: <T>(result: Result<T>) => void;
}>;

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

function UsefulExpressionDetails({ card }: Readonly<{ card: UsefulExpressionCard }>): ReactElement {
  return (
    <div className="preview-details">
      <p>
        <strong>Style:</strong> {card.style} | <strong>Definition:</strong> {card.definition}
      </p>
      {card.nuance !== undefined ? <p>Nuance: {card.nuance}</p> : null}
      {card.examples.length > 0 ? (
        <ul>
          {card.examples.map((example, index) => (
            <li key={`example-${String(index)}`}>{example}</li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function CardKindDetails({ card }: Readonly<{ card: CardEntity }>): ReactElement {
  if (card.kind === 'useful_expression') return <UsefulExpressionDetails card={card} />;
  if (card.kind === 'daily_word') {
    return (
      <div className="preview-details">
        {card.promptZh !== undefined ? <p>Prompt: {card.promptZh}</p> : null}
        <p>Candidates: {card.candidates.join(' / ')}</p>
        {card.imageFilename !== undefined ? <p>Image: {card.imageFilename}</p> : null}
      </div>
    );
  }
  if (card.kind === 'glossary') {
    return (
      <div className="preview-details">
        <p>
          <strong>CN:</strong> {card.termCn} — {card.defCn}
        </p>
        <p>
          <strong>EN:</strong> {card.termEn} — {card.defEn}
        </p>
        <div className="tag-list">
          {card.tags.map((tag) => (
            <span key={`${tag.domain}/${tag.field}`} className="tag-badge">
              {tag.domain} / {tag.field}
            </span>
          ))}
        </div>
      </div>
    );
  }
  return (
    <div className="preview-details">
      <p>
        <strong>Category:</strong> {card.syntacticCategory} | <strong>Source:</strong>{' '}
        {card.sourceZh}
      </p>
      <ul>
        {card.translationsEn.map((translation, index) => (
          <li key={`translation-${String(index)}`}>{translation}</li>
        ))}
      </ul>
    </div>
  );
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

type PreviewBodyProps = Readonly<{
  card: CardEntity;
  similar: readonly SimilarItem[];
  speechNotice: string | null;
  onSpeak: () => void;
}>;

function PreviewBody({ card, similar, speechNotice, onSpeak }: PreviewBodyProps): ReactElement {
  return (
    <>
      <CardKindDetails card={card} />
      <div className="preview-meta row-gap" data-testid="card-preview-counters">
        <span>Encounters: {card.encounterCount}</span>
        <span>Uses: {card.useCount}</span>
        <span>Manual reviews: {card.manualReviewCount}</span>
        <button type="button" aria-label="Pronounce expression" onClick={onSpeak}>
          Pronounce
        </button>
      </div>
      {speechNotice !== null ? <p role="status">{speechNotice}</p> : null}
      <section className="preview-similar" aria-label="Similar cards">
        <h3>Similar Cards</h3>
        {similar.length === 0 ? (
          <p>No similar cards found.</p>
        ) : (
          <ul>
            {similar.map((item) => (
              <li key={item.card.id}>
                <strong>{item.card.expression}</strong> — {item.card.meaning} (
                {Math.round(item.similarity * 100)}%)
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}

export function CardPreviewModal(props: CardPreviewModalProps): ReactElement {
  const { client, cardId, card, onClose, onReportResult } = props;
  const { activeCard, loadError, similar } = useLoadedCard(client, card, cardId, onReportResult);
  const [speechNotice, setSpeechNotice] = useState<string | null>(null);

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

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Card preview">
      <div className="modal-card col-gap">
        <header className="modal-header row-between">
          <h2>{activeCard !== null ? activeCard.expression : 'Card Preview'}</h2>
          <button type="button" onClick={onClose}>
            Close
          </button>
        </header>
        {loadError !== null ? (
          <div className="modal-alert" role="alert">
            [{loadError.code}] {loadError.message}
          </div>
        ) : activeCard === null ? (
          <p role="status">Loading card...</p>
        ) : (
          <PreviewBody
            card={activeCard}
            similar={similar}
            speechNotice={speechNotice}
            onSpeak={() => {
              const spoken = speakExpression(activeCard.expression);
              setSpeechNotice(spoken ? null : 'Speech synthesis is unavailable.');
            }}
          />
        )}
      </div>
    </div>
  );
}
