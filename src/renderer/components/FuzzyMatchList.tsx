import { useEffect, useState, type ReactElement } from 'react';
import type { CardEntity } from '../../shared/contracts/cards';
import type { IpcChannelMap } from '../../shared/contracts/ipc';
import type { Result } from '../../shared/contracts/result';
import type { IpcClient } from '../boundary/ipc-client';
import { formatError } from '../new-cards/formHelpers';

type CardCounter = IpcChannelMap['increment-card-counter']['req']['counter'];
type MatchEntry = Readonly<{ card: CardEntity; similarity: number | null }>;
type ReportFn = <T>(r: Result<T>) => void;
type Props = Readonly<{ client: IpcClient; query: string; onReportResult: ReportFn }>;
type ListState = Readonly<{
  entries: readonly MatchEntry[];
  loading: boolean;
  error: string | null;
}>;

const COUNTERS: ReadonlyArray<readonly [CardCounter, string]> = [
  ['encounterCount', 'Encounter'],
  ['manualReviewCount', 'Review'],
  ['useCount', 'Use'],
];

async function fetchMatches(
  client: IpcClient,
  trimmed: string,
  report: ReportFn,
  isCancelled: () => boolean,
): Promise<ListState | null> {
  const res =
    trimmed.length === 0
      ? await client.invoke('get-random-cards', { limit: 6 })
      : await client.invoke('find-similar-cards', { text: trimmed, limit: 6 });
  if (isCancelled()) return null;
  report<unknown>(res);
  if (!res.ok) return { entries: [], loading: false, error: formatError(res.error) };
  const entries = res.value.map((item) =>
    'card' in item
      ? { card: item.card, similarity: item.similarity }
      : { card: item, similarity: null },
  );
  return { entries, loading: false, error: null };
}

function useFuzzyMatches(client: IpcClient, trimmed: string, onReportResult: ReportFn) {
  const [st, setSt] = useState<ListState>({ entries: [], loading: true, error: null });
  const [busyKey, setBusyKey] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setSt((p) => ({ ...p, loading: true }));
    const timer = window.setTimeout(() => {
      void fetchMatches(client, trimmed, onReportResult, () => cancelled).then((next) => {
        if (next !== null && !cancelled) setSt(next);
      });
    }, 150);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [client, trimmed, onReportResult]);

  const increment = async (id: number, counter: CardCounter): Promise<void> => {
    if (busyKey !== null) return;
    setBusyKey(`${String(id)}:${counter}`);
    const res = await client.invoke('increment-card-counter', { id, counter });
    onReportResult(res);
    setBusyKey(null);
    if (!res.ok) return;
    setSt((p) => ({
      ...p,
      entries: p.entries.map((e) => (e.card.id === id ? { ...e, card: res.value } : e)),
    }));
  };
  return { ...st, busyKey, increment };
}

export function FuzzyMatchList({ client, query, onReportResult }: Props): ReactElement {
  const trimmed = query.trim();
  const st = useFuzzyMatches(client, trimmed, onReportResult);
  return (
    <aside className="fuzzy-panel col-gap" aria-label="Similar cards">
      <div className="row-between">
        <h2>{trimmed.length > 0 ? 'Similar Cards' : 'Random Cards'}</h2>
        {st.loading ? <span role="status">Loading...</span> : null}
      </div>
      {st.error !== null ? (
        <div className="modal-alert" role="alert">
          {st.error}
        </div>
      ) : null}
      {st.entries.length === 0 && !st.loading ? (
        <p>{trimmed.length > 0 ? 'No matching cards yet.' : 'No cards in bank yet.'}</p>
      ) : (
        <ul className="fuzzy-list col-gap">
          {st.entries.map(({ card, similarity }) => (
            <li
              key={card.id}
              className="fuzzy-item col-gap"
              data-testid={`fuzzy-card-${String(card.id)}`}
            >
              <div className="row-between">
                <strong>{card.expression}</strong>
                {similarity !== null ? <span>{Math.round(similarity * 100)}%</span> : null}
              </div>
              {card.meaning.length > 0 ? <div>{card.meaning}</div> : null}
              <div className="row-gap">
                {COUNTERS.map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    aria-label={`${label} +1 for ${card.expression}`}
                    disabled={st.busyKey === `${String(card.id)}:${key}`}
                    onClick={() => void st.increment(card.id, key)}
                  >
                    {label} {card[key]} +1
                  </button>
                ))}
              </div>
            </li>
          ))}
        </ul>
      )}
    </aside>
  );
}
