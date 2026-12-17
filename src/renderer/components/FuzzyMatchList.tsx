import { Loader2, Search } from 'lucide-react';
import { useState, type ReactElement } from 'react';
import type { CardEntity } from '../../shared/contracts/cards';
import type { PageSlotProps } from '../shell/types';
import { CARD_KIND_LABELS } from '../library/libraryFilters';
import { useDraftMatches } from '../new-cards/useDraftMatches';
import { CardPreviewModal } from './CardPreviewModal';

type Matches = ReturnType<typeof useDraftMatches>;

function MatchCardItem({
  entry,
  st,
  preview,
}: Readonly<{
  entry: Matches['entries'][number];
  st: Matches;
  preview: (card: CardEntity) => void;
}>): ReactElement {
  const { card, similarity, exact } = entry;
  return (
    <li
      className="rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-[#1f2028] hover:border-purple-400 transition-colors"
      data-testid={'fuzzy-card-' + String(card.id)}
    >
      <button
        type="button"
        aria-label={'Preview ' + card.expression}
        onClick={() => {
          preview(card);
        }}
        className="w-full text-left p-3.5 space-y-2 cursor-pointer"
      >
        <span className="flex items-center justify-between gap-2 text-[11px] text-gray-500 dark:text-gray-400">
          <span>{CARD_KIND_LABELS[card.kind]}</span>
          <span className="font-semibold text-purple-700 dark:text-purple-300">
            {exact
              ? 'Exact match'
              : similarity === null
                ? 'Text match'
                : String(Math.round(similarity * 100)) + '%'}
          </span>
        </span>
        <strong className="block text-sm text-gray-900 dark:text-gray-100 break-words">
          {card.expression}
        </strong>
        <span className="block text-xs text-gray-600 dark:text-gray-300 line-clamp-3 break-words">
          {card.meaning}
        </span>
      </button>
      <div className="mx-3.5 py-2 border-t border-gray-100 dark:border-gray-800">
        <button
          className="px-2 py-1 rounded-md text-xs font-semibold bg-purple-50 text-purple-700 dark:bg-purple-950 dark:text-purple-300 hover:underline cursor-pointer disabled:opacity-50"
          type="button"
          aria-label={'Encounter +1 for ' + card.expression}
          disabled={st.bumping}
          onClick={() => void st.increment(card.id)}
        >
          Encounter {card.encounterCount} +1
        </button>
      </div>
    </li>
  );
}

function RefinementToggle({ refine: r }: Readonly<{ refine: Matches['refine'] }>): ReactElement {
  return (
    <footer className="border-t border-gray-200 dark:border-gray-700 pt-3">
      <label className="flex items-center gap-2 w-fit cursor-pointer text-sm font-medium">
        <input
          type="checkbox"
          role="switch"
          checked={r.enabled}
          disabled={r.saving}
          className="peer sr-only"
          onChange={() => void r.toggle()}
          aria-describedby="refine-hint"
        />
        <span
          aria-hidden="true"
          className="relative h-5 w-9 rounded-full bg-gray-300 dark:bg-gray-600 peer-checked:bg-purple-600 dark:peer-checked:bg-purple-500 peer-focus-visible:ring-2 peer-focus-visible:ring-purple-400 peer-disabled:opacity-60 after:absolute after:left-0.5 after:top-0.5 after:size-4 after:rounded-full after:bg-white after:transition-transform peer-checked:after:translate-x-4"
        />
        LLM Refinement
      </label>
      <p id="refine-hint" className="mt-1.5 text-xs text-gray-500 dark:text-gray-400">
        Sends draft text and possible matches to your AI model on enable and after generation.
      </p>
      {r.failed ? (
        <p role="status" className="text-xs mt-2 text-amber-700 dark:text-amber-300">
          Refinement unavailable. Showing local matches.
        </p>
      ) : null}
    </footer>
  );
}

export function FuzzyMatchList({
  page,
  generation,
}: Readonly<{ page: PageSlotProps; generation: number }>): ReactElement {
  const st = useDraftMatches(page, generation);
  const [preview, setPreview] = useState<CardEntity | null>(null);
  return (
    <aside
      className="w-full lg:w-80 lg:max-h-full shrink-0 bg-gray-100/60 dark:bg-[#16171d] text-gray-800 dark:text-gray-200 rounded-2xl p-4 flex flex-col gap-3 border border-gray-200 dark:border-gray-800"
      aria-label="Similar cards"
    >
      <header className="flex items-center gap-2">
        <Search className="size-4 text-purple-600 dark:text-purple-400" aria-hidden="true" />
        <h2 className="text-base font-bold m-0">Similar Cards</h2>
        {st.loading || st.refine.busy ? (
          <Loader2
            role="status"
            aria-label={st.loading ? 'Matching' : 'Refining'}
            className="ml-auto size-4 animate-spin"
          />
        ) : null}
      </header>
      <div className="min-h-44 lg:flex-1 overflow-y-auto">
        {st.error !== null ? (
          <p role="alert" className="text-sm text-red-600">
            {st.error}
          </p>
        ) : null}
        {st.error === null && !st.loading && st.entries.length === 0 ? (
          <p className="text-sm text-center px-4 py-16 text-gray-500 dark:text-gray-400">
            {st.empty ? 'Start typing to check for similar cards.' : 'No matching cards found.'}
          </p>
        ) : null}
        <ul className="list-none m-0 p-0 space-y-3">
          {st.entries.map((entry) => (
            <MatchCardItem key={entry.card.id} entry={entry} st={st} preview={setPreview} />
          ))}
        </ul>
      </div>
      <RefinementToggle refine={st.refine} />
      {preview !== null ? (
        <CardPreviewModal
          client={page.client}
          card={preview}
          onCounterSaved={st.update}
          onReportResult={page.onReportResult}
          onClose={() => {
            setPreview(null);
          }}
        />
      ) : null}
    </aside>
  );
}
