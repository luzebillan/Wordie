import { Loader2, Search, Shuffle, Sparkles } from 'lucide-react';
import { useEffect, useState, type ReactElement } from 'react';
import type { CardEntity } from '../../shared/contracts/cards';
import type { IpcChannelMap } from '../../shared/contracts/ipc';
import type { Result } from '../../shared/contracts/result';
import type { IpcClient } from '../boundary/ipc-client';
import { CARD_KIND_LABELS } from '../library/libraryFilters';
import { FORM_ALERT_CLS, formatError } from '../new-cards/formHelpers';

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
const COUNTER_BTN_CLS =
  'px-2 py-0.5 rounded-md text-[11px] font-semibold bg-purple-50 hover:bg-purple-600 text-purple-700 hover:text-white dark:bg-purple-950/50 dark:hover:bg-purple-600 dark:text-purple-300 dark:hover:text-white border border-purple-200/80 dark:border-purple-800/80 transition-colors cursor-pointer disabled:opacity-50';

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

function MatchCardItem(
  p: Readonly<{
    entry: MatchEntry;
    busyKey: string | null;
    onIncrement: (id: number, counter: CardCounter) => Promise<void>;
  }>,
): ReactElement {
  const { card, similarity } = p.entry;
  return (
    <li
      className="bg-white dark:bg-[#1f2028] rounded-xl shadow-2xs border border-gray-200 dark:border-gray-700/80 hover:border-purple-400 dark:hover:border-purple-600 hover:shadow-md transition-all flex flex-col p-3.5 gap-2"
      data-testid={`fuzzy-card-${String(card.id)}`}
    >
      <div className="flex items-center justify-between gap-2 min-w-0">
        <span className="text-[10px] px-2 py-0.5 bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-400 rounded-full font-medium shrink-0">
          {CARD_KIND_LABELS[card.kind]}
        </span>
        {similarity !== null ? (
          <span className="text-[10px] px-2 py-0.5 rounded-full font-bold bg-purple-100 dark:bg-purple-900/40 text-purple-700 dark:text-purple-300 shrink-0">
            {Math.round(similarity * 100)}%
          </span>
        ) : null}
      </div>
      <strong className="text-sm font-bold text-gray-900 dark:text-gray-100 leading-snug break-words">
        {card.expression}
      </strong>
      {card.meaning.length > 0 ? (
        <p className="text-xs text-gray-600 dark:text-gray-300 leading-relaxed line-clamp-3">
          {card.meaning}
        </p>
      ) : null}
      <div className="pt-2 mt-0.5 border-t border-gray-100 dark:border-gray-800/80 flex flex-wrap items-center gap-1.5">
        {COUNTERS.map(([key, label]) => (
          <button
            key={key}
            type="button"
            className={COUNTER_BTN_CLS}
            aria-label={`${label} +1 for ${card.expression}`}
            disabled={p.busyKey === `${String(card.id)}:${key}`}
            onClick={() => void p.onIncrement(card.id, key)}
          >
            {label} {card[key]} +1
          </button>
        ))}
      </div>
    </li>
  );
}

function PanelHeader(p: Readonly<{ isSimilar: boolean; loading: boolean }>): ReactElement {
  return (
    <div className="flex items-center justify-between gap-2 mb-4 pb-3 border-b border-gray-200/80 dark:border-gray-800/80">
      <div className="flex items-center gap-2 min-w-0">
        {p.isSimilar ? (
          <Sparkles
            className="w-4 h-4 text-purple-600 dark:text-purple-400 shrink-0"
            aria-hidden="true"
          />
        ) : (
          <Shuffle
            className="w-4 h-4 text-gray-500 dark:text-gray-400 shrink-0"
            aria-hidden="true"
          />
        )}
        <h2 className="text-base font-bold text-gray-900 dark:text-white m-0 truncate">
          {p.isSimilar ? 'Similar Cards' : 'Random Cards'}
        </h2>
      </div>
      {p.loading ? (
        <span
          className="inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full font-bold uppercase tracking-wider bg-gray-200 dark:bg-gray-800 text-gray-600 dark:text-gray-300 shrink-0"
          role="status"
        >
          <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
          Loading...
        </span>
      ) : (
        <span
          className={`text-[10px] px-2 py-0.5 rounded-full font-bold uppercase tracking-wider shrink-0 ${
            p.isSimilar
              ? 'bg-purple-100 dark:bg-purple-900/40 text-purple-700 dark:text-purple-300 border border-purple-200 dark:border-purple-800/50'
              : 'bg-gray-200 dark:bg-gray-800 text-gray-600 dark:text-gray-300'
          }`}
        >
          {p.isSimilar ? 'Semantic' : 'Random'}
        </span>
      )}
    </div>
  );
}

export function FuzzyMatchList({ client, query, onReportResult }: Props): ReactElement {
  const trimmed = query.trim();
  const isSimilar = trimmed.length > 0;
  const st = useFuzzyMatches(client, trimmed, onReportResult);

  return (
    <aside
      className="w-full lg:w-80 shrink-0 bg-gray-100/60 dark:bg-[#16171d] rounded-2xl p-5 flex flex-col border border-gray-200 dark:border-gray-800 transition-all duration-300"
      aria-label="Similar cards"
    >
      <PanelHeader isSimilar={isSimilar} loading={st.loading} />

      {st.error !== null ? (
        <div className={`${FORM_ALERT_CLS} mb-3`} role="alert">
          {st.error}
        </div>
      ) : null}

      {st.entries.length === 0 && !st.loading ? (
        <div className="flex-1 flex flex-col items-center justify-center text-center py-10 px-4 opacity-70">
          {isSimilar ? (
            <Search className="w-9 h-9 mb-2.5 text-gray-400 stroke-1" aria-hidden="true" />
          ) : (
            <Shuffle className="w-9 h-9 mb-2.5 text-gray-400 stroke-1" aria-hidden="true" />
          )}
          <p className="text-sm font-medium text-gray-600 dark:text-gray-400">
            {isSimilar ? 'No matching cards yet.' : 'No cards in bank yet.'}
          </p>
        </div>
      ) : (
        <ul className="list-none m-0 p-0 space-y-3 overflow-y-auto pr-0.5">
          {st.entries.map((entry) => (
            <MatchCardItem
              key={entry.card.id}
              entry={entry}
              busyKey={st.busyKey}
              onIncrement={st.increment}
            />
          ))}
        </ul>
      )}
    </aside>
  );
}
