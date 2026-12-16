import { Loader2, Search } from 'lucide-react';
import { useState, type ReactElement } from 'react';
import type { DomainError } from '../../shared/contracts/errors';
import type { Result } from '../../shared/contracts/result';
import type {
  ProbeRewriteCardResponse,
  RewriteProbedCardFate,
  RewriteProbedCardItem,
} from '../../shared/contracts/rewrite-trace';

export type RecordedProbeRun = Readonly<{
  query: string;
  response: ProbeRewriteCardResponse;
}>;

type PipelineProbeSectionProps = Readonly<{
  onProbeCard: (query: string) => Promise<Result<ProbeRewriteCardResponse>>;
  onPreviewCard: (cardId: number) => void;
  onProbeRecorded: (entry: RecordedProbeRun) => void;
}>;

const FATE_META: Readonly<Record<RewriteProbedCardFate, { label: string; cls: string }>> = {
  accepted: {
    label: 'Accepted',
    cls: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300',
  },
  rejected_by_validator: {
    label: 'Killed by Validator',
    cls: 'bg-rose-100 text-rose-800 dark:bg-rose-950/50 dark:text-rose-300',
  },
  not_selected_by_pass_b: {
    label: 'In candidate pool · Skipped by Pass B',
    cls: 'bg-amber-100 text-amber-900 dark:bg-amber-950/50 dark:text-amber-300',
  },
  synonym_overflow_cutoff: {
    label: 'Synonym match · Outside candidate pool',
    cls: 'bg-orange-100 text-orange-900 dark:bg-orange-950/50 dark:text-orange-300',
  },
  below_similarity_floor: {
    label: 'Below minimum similarity',
    cls: 'bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300',
  },
  below_retrieval_cutoff: {
    label: 'Below Retrieval Cutoff',
    cls: 'bg-gray-200 text-gray-700 dark:bg-gray-800 dark:text-gray-300',
  },
  excluded_by_lemma_overlap: {
    label: 'Excluded (Already in Draft)',
    cls: 'bg-purple-100 text-purple-800 dark:bg-purple-950/50 dark:text-purple-300',
  },
};

function ProbeItemDetails({ item }: Readonly<{ item: RewriteProbedCardItem }>): ReactElement {
  const rankText =
    item.globalEligibleRank !== null
      ? `Global #${String(item.globalEligibleRank)} / ${String(item.totalEligibleCards)}`
      : 'Excluded on all queries';
  const embeddedSuffix =
    item.bestQueryEmbeddedText !== null && item.bestQueryEmbeddedText !== item.bestQuerySpan
      ? ` → ${item.bestQueryEmbeddedText}`
      : '';
  return (
    <>
      <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-gray-500 dark:text-gray-400 font-mono">
        <span>{rankText}</span>
        {item.finalPoolRank !== null ? (
          <span>
            Pool #{item.finalPoolRank} ({item.channel ?? 'pool'})
          </span>
        ) : null}
        {item.bestScore !== null ? <span>cos={item.bestScore.toFixed(4)}</span> : null}
        <span className={item.cardLemmas.length === 0 ? 'text-rose-600 dark:text-rose-400' : ''}>
          lemmas=[{item.cardLemmas.join(', ')}]
        </span>
      </div>
      {item.bestQuerySpan !== null ? (
        <p className="text-[11px] text-gray-500 dark:text-gray-400">
          Closest query: <strong className="font-medium">&ldquo;{item.bestQuerySpan}&rdquo;</strong>
          {embeddedSuffix}
        </p>
      ) : null}
      {item.matchedSynonyms.length > 0 ? (
        <p className="text-[11px] text-emerald-700 dark:text-emerald-400">
          Matched synonyms: {item.matchedSynonyms.join(', ')}
        </p>
      ) : null}
      {item.excludedQuerySpans.length > 0 ? (
        <p className="text-[11px] text-amber-700 dark:text-amber-400">
          Overlap-excluded on: {item.excludedQuerySpans.map((s) => `"${s}"`).join(', ')}
        </p>
      ) : null}
    </>
  );
}

function ProbeItemCard({
  item,
  onPreviewCard,
}: Readonly<{ item: RewriteProbedCardItem; onPreviewCard: (id: number) => void }>): ReactElement {
  const meta = FATE_META[item.fate];
  const reasonSuffix =
    item.validatorRejectionReason !== undefined ? ` (${item.validatorRejectionReason})` : '';
  return (
    <li
      className="p-2.5 rounded-lg bg-white dark:bg-[#1a1b23] border border-gray-200/80 dark:border-gray-800 text-xs space-y-1"
      data-testid={`probe-result-card-${String(item.id)}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
          <button
            type="button"
            className="font-semibold text-gray-900 dark:text-gray-100 hover:underline cursor-pointer text-left"
            onClick={() => {
              onPreviewCard(item.id);
            }}
          >
            #{item.id} {item.expression}
          </button>
          <span className="px-1.5 py-0.5 rounded bg-gray-100 dark:bg-gray-800 text-[11px] text-gray-600 dark:text-gray-400">
            {item.kind}
          </span>
        </div>
        <span className={`px-2 py-0.5 rounded font-semibold text-[11px] ${meta.cls}`}>
          {meta.label}
          {reasonSuffix}
        </span>
      </div>
      {item.meaning.length > 0 ? (
        <p className="text-gray-600 dark:text-gray-400 line-clamp-2">{item.meaning}</p>
      ) : null}
      <ProbeItemDetails item={item} />
    </li>
  );
}

function ProbeResultsList({
  probeRes,
  onPreviewCard,
}: Readonly<{
  probeRes: ProbeRewriteCardResponse;
  onPreviewCard: (id: number) => void;
}>): ReactElement {
  if (probeRes.items.length === 0) {
    return (
      <p className="text-xs text-gray-500 dark:text-gray-400" data-testid="probe-empty">
        No matches in Useful Expressions ({probeRes.bankSize} total).
      </p>
    );
  }
  return (
    <div className="space-y-1.5">
      <p className="text-[11px] text-gray-500 dark:text-gray-400">
        Showing {probeRes.items.length} of {probeRes.totalMatchedInBank} matching card(s):
      </p>
      <ul className="space-y-2 list-none p-0 m-0">
        {probeRes.items.map((item) => (
          <ProbeItemCard key={item.id} item={item} onPreviewCard={onPreviewCard} />
        ))}
      </ul>
    </div>
  );
}

export function PipelineProbeSection({
  onProbeCard,
  onPreviewCard,
  onProbeRecorded,
}: PipelineProbeSectionProps): ReactElement {
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [probeRes, setProbeRes] = useState<ProbeRewriteCardResponse | null>(null);
  const [probeErr, setProbeErr] = useState<DomainError | null>(null);

  const runProbe = async (): Promise<void> => {
    const trimmed = query.trim();
    if (trimmed.length === 0 || loading) return;
    setLoading(true);
    setProbeErr(null);
    const res = await onProbeCard(trimmed);
    setLoading(false);
    if (res.ok) {
      setProbeRes(res.value);
      onProbeRecorded({ query: trimmed, response: res.value });
    } else {
      setProbeErr(res.error);
    }
  };

  return (
    <div className="p-3 rounded-xl bg-gray-50 dark:bg-[#15161c] border border-gray-200/80 dark:border-gray-800 space-y-2.5">
      <span className="block text-xs font-bold uppercase tracking-wider text-gray-600 dark:text-gray-300">
        Why Not Card X? (Single-Card Probe)
      </span>
      <div className="flex items-center gap-2">
        <input
          type="text"
          aria-label="Probe card in bank"
          placeholder="Search Useful Expressions by expression, meaning, or #id..."
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void runProbe();
          }}
          className="flex-1 px-3 py-1.5 rounded-lg bg-white dark:bg-[#1f2028] border border-gray-200 dark:border-gray-700 text-xs text-gray-800 dark:text-gray-200 outline-none focus:border-gray-400 dark:focus:border-gray-500"
        />
        <button
          type="button"
          disabled={query.trim().length === 0 || loading}
          onClick={() => {
            void runProbe();
          }}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-gray-900 hover:bg-black dark:bg-gray-100 dark:hover:bg-white text-white dark:text-gray-900 text-xs font-semibold cursor-pointer disabled:opacity-40"
        >
          {loading ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
          ) : (
            <Search className="w-3.5 h-3.5" aria-hidden="true" />
          )}
          Probe
        </button>
      </div>
      {probeErr !== null ? (
        <p className="text-xs text-rose-600 dark:text-rose-400">{probeErr.message}</p>
      ) : null}
      {probeRes !== null ? (
        <ProbeResultsList probeRes={probeRes} onPreviewCard={onPreviewCard} />
      ) : null}
    </div>
  );
}
