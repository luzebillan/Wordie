import { Sparkles } from 'lucide-react';
import type { ReactElement } from 'react';
import type { CardEntity, UsefulExpressionCard } from '../../shared/contracts/cards';
import type { IpcChannelMap } from '../../shared/contracts/ipc';
import { TaxonomyTagBadge, taxonomyTagKey } from '../components/TaxonomyTagBadge';

type SimilarItem = IpcChannelMap['find-similar-cards']['res'][number];
type PreviewBodyProps = Readonly<{
  card: CardEntity;
  similar: readonly SimilarItem[];
  speechNotice: string | null;
}>;

const META_PILL =
  'px-2.5 py-1 rounded-lg bg-gray-100 dark:bg-gray-800/80 text-gray-600 dark:text-gray-300 text-xs font-medium';
const SUB_BOX =
  'text-gray-600 dark:text-gray-300 bg-white/80 dark:bg-[#1f2028]/80 px-3 py-2 rounded-xl border border-gray-100 dark:border-gray-800/80 leading-relaxed';

function UsefulDetails({ card }: Readonly<{ card: UsefulExpressionCard }>): ReactElement {
  return (
    <div className="space-y-3 text-center max-w-xl mx-auto w-full">
      <p className="text-base font-medium text-gray-800 dark:text-gray-200 leading-relaxed m-0">
        {card.definition}
      </p>
      {card.nuance !== undefined ? (
        <p className={`${SUB_BOX} text-xs m-0`}>Nuance: {card.nuance}</p>
      ) : null}
      {card.examples.length > 0 ? (
        <ul className="list-none m-0 p-0 space-y-1.5 text-left">
          {card.examples.map((ex, i) => (
            <li key={`ex-${String(i)}`} className={`${SUB_BOX} text-xs`}>
              {ex}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function CardKindDetails({ card }: Readonly<{ card: CardEntity }>): ReactElement {
  if (card.kind === 'useful_expression') return <UsefulDetails card={card} />;
  if (card.kind === 'daily_word') {
    return (
      <div className="space-y-2 text-center max-w-xl mx-auto w-full">
        {card.promptZh !== undefined ? (
          <p className="text-base font-semibold text-gray-800 dark:text-gray-200 m-0">
            Prompt: {card.promptZh}
          </p>
        ) : null}
        <p className="text-sm text-gray-700 dark:text-gray-300 m-0">
          Candidates: {card.candidates.join(' / ')}
        </p>
        {card.imageFilename !== undefined ? (
          <div className="space-y-1.5 pt-1">
            <img
              src={`local-asset://${card.imageFilename}`}
              alt={card.promptZh ?? card.expression}
              className="mx-auto max-h-48 max-w-full rounded-xl object-contain border border-gray-200/80 dark:border-gray-700/80 bg-white dark:bg-[#1f2028] p-1"
            />
            <p className="text-xs text-gray-500 dark:text-gray-400 font-mono m-0">
              Image: {card.imageFilename}
            </p>
          </div>
        ) : null}
      </div>
    );
  }
  if (card.kind === 'glossary') {
    return (
      <div className="space-y-2.5 text-center max-w-xl mx-auto w-full">
        <p className="text-sm font-semibold text-gray-800 dark:text-gray-200 leading-relaxed m-0">
          <strong>CN:</strong> {card.termCn} — {card.defCn}
        </p>
        <p className={`${SUB_BOX} text-sm m-0`}>
          <strong>EN:</strong> {card.termEn} — {card.defEn}
        </p>
        {card.tags.length > 0 ? (
          <div className="flex flex-wrap items-center justify-center gap-1.5 pt-1">
            {card.tags.map((tag) => (
              <TaxonomyTagBadge key={taxonomyTagKey(tag)} tag={tag} />
            ))}
          </div>
        ) : null}
      </div>
    );
  }
  return (
    <div className="space-y-2.5 text-center max-w-xl mx-auto w-full">
      <p className="text-sm font-semibold text-gray-800 dark:text-gray-200 m-0">
        Source: {card.sourceZh}
      </p>
      <ul className="list-none m-0 p-0 space-y-1.5">
        {card.translationsEn.map((tr, i) => (
          <li key={`tr-${String(i)}`} className={`${SUB_BOX} text-sm`}>
            {tr}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function CardPreviewBody({ card, similar, speechNotice }: PreviewBodyProps): ReactElement {
  return (
    <div className="flex flex-col gap-5">
      <div className="py-7 px-5 flex items-center justify-center min-h-[104px] bg-gray-50/70 dark:bg-white/[0.02] rounded-2xl border border-gray-100 dark:border-gray-800/80 text-center">
        <h2 className="text-2xl font-extrabold text-gray-900 dark:text-white leading-tight m-0 break-words">
          {card.expression}
        </h2>
      </div>
      <div className="py-5 px-5 flex items-center justify-center min-h-[92px] bg-purple-50/30 dark:bg-purple-950/15 rounded-2xl border border-purple-100/70 dark:border-purple-900/30">
        <CardKindDetails card={card} />
      </div>
      <div
        className="flex flex-wrap items-center gap-2 pt-3 border-t border-gray-100 dark:border-gray-800/80"
        data-testid="card-preview-counters"
      >
        <span className={META_PILL}>Encounters: {card.encounterCount}</span>
        <span className={META_PILL}>Uses: {card.useCount}</span>
        <span className={META_PILL}>Manual reviews: {card.manualReviewCount}</span>
      </div>
      {speechNotice !== null ? (
        <p role="status" className="text-xs font-medium text-amber-600 dark:text-amber-400 m-0">
          {speechNotice}
        </p>
      ) : null}
      <section
        className="p-3.5 bg-amber-50/50 dark:bg-amber-950/15 border border-amber-200/60 dark:border-amber-800/40 rounded-xl space-y-2"
        aria-label="Similar cards"
      >
        <h3 className="flex items-center gap-1.5 text-xs font-bold text-amber-800 dark:text-amber-300 m-0">
          <Sparkles className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          Similar Cards
        </h3>
        {similar.length === 0 ? (
          <p className="text-xs text-gray-500 dark:text-gray-400 m-0">No similar cards found.</p>
        ) : (
          <ul className="list-none m-0 p-0 flex flex-wrap gap-2">
            {similar.map((item) => (
              <li
                key={item.card.id}
                className="px-2.5 py-1.5 bg-white dark:bg-[#1f2028] text-gray-800 dark:text-gray-200 rounded-lg text-xs border border-amber-200/80 dark:border-amber-800/50 shadow-2xs"
              >
                <strong className="font-semibold">{item.card.expression}</strong> —{' '}
                {item.card.meaning} ({Math.round(item.similarity * 100)}%)
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
