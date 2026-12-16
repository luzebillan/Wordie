import { Bug, Check, ChevronDown, ChevronRight, Copy } from 'lucide-react';
import { useState, type ReactElement } from 'react';
import { REWRITE_DENSE_TOP_K } from '../../domain/rewrite/retrieval';
import type { PracticeRewriteResponse } from '../../shared/contracts/ipc';
import type { Result } from '../../shared/contracts/result';
import type {
  ProbeRewriteCardResponse,
  RewritePassATrace,
  RewritePassBTrace,
  RewritePipelineTrace,
  RewriteRetrievalTrace,
  RewriteValidationTrace,
} from '../../shared/contracts/rewrite-trace';
import { copyTextToClipboard } from '../boundary/ipc-client/clipboard';
import { PipelineProbeSection, type RecordedProbeRun } from './PipelineProbeSection';

type PipelineInspectorProps = Readonly<{
  result: PracticeRewriteResponse;
  trace: RewritePipelineTrace;
  onPreviewCard: (cardId: number) => void;
  onProbeCard?: (query: string) => Promise<Result<ProbeRewriteCardResponse>>;
}>;

const SECTION_CLS =
  'p-3 rounded-xl bg-gray-50 dark:bg-[#15161c] border border-gray-200/80 dark:border-gray-800 space-y-2';
const STAGE_TITLE_CLS =
  'text-xs font-bold uppercase tracking-wider text-gray-700 dark:text-gray-300 flex flex-wrap items-center justify-between gap-2';

function PassASection({ passA }: Readonly<{ passA: RewritePassATrace }>): ReactElement {
  const keptCount = passA.intents.filter((i) => i.status === 'kept').length;
  return (
    <div className={SECTION_CLS} data-testid="trace-stage-pass-a">
      <div className={STAGE_TITLE_CLS}>
        <span>
          Stage 1 · Pass A Intents ({keptCount} / {passA.intents.length} kept)
        </span>
        <span className="font-mono font-normal text-[11px] text-gray-500 dark:text-gray-400">
          {passA.model} · {passA.latencyMs}ms · {passA.tokensUsed} tok
          {passA.isCustomPrompt ? ' · custom' : ''}
        </span>
      </div>
      {passA.intents.length === 0 ? (
        <p className="text-xs text-amber-700 dark:text-amber-400">
          Pass A extracted 0 intents (triggered Q3 sliding-window fallback).
        </p>
      ) : (
        <ul className="space-y-1.5 list-none p-0 m-0 text-xs">
          {passA.intents.map((intent, idx) => {
            const kept = intent.status === 'kept';
            return (
              <li
                key={`ia-${String(idx)}`}
                className="p-2 rounded-lg bg-white dark:bg-[#1a1b23] border border-gray-200/70 dark:border-gray-800 space-y-1"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <strong className="font-semibold text-gray-900 dark:text-gray-100">
                    &ldquo;{intent.span}&rdquo;
                  </strong>
                  <span
                    className={`px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase ${
                      kept
                        ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300'
                        : 'bg-rose-100 text-rose-800 dark:bg-rose-950/50 dark:text-rose-300'
                    }`}
                  >
                    {kept ? 'Kept' : 'Dropped (span mismatch)'}
                  </span>
                </div>
                <p className="text-gray-600 dark:text-gray-300">{intent.plainMeaning}</p>
                <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-gray-500 dark:text-gray-400">
                  <span>
                    Synonyms: {intent.synonyms.length > 0 ? intent.synonyms.join(', ') : '—'}
                  </span>
                  <span className="font-mono">lemmas=[{intent.spanLemmas.join(', ')}]</span>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function PerQueryMatchesDetails({
  retrieval,
  onPreviewCard,
}: Readonly<{
  retrieval: RewriteRetrievalTrace;
  onPreviewCard: (id: number) => void;
}>): ReactElement | null {
  if (retrieval.perQueryTopMatches.length === 0) return null;
  return (
    <details className="text-xs">
      <summary className="cursor-pointer font-semibold text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-gray-200">
        Per-query top-5 matches ({retrieval.perQueryTopMatches.length} queries)
      </summary>
      <div className="mt-2 space-y-2">
        {retrieval.perQueryTopMatches.map((q) => (
          <div
            key={`pq-${String(q.queryIndex)}`}
            className="p-2 rounded-lg bg-white dark:bg-[#1a1b23] border border-gray-200/70 dark:border-gray-800 space-y-1"
          >
            <div className="flex flex-wrap justify-between gap-2">
              <span className="font-semibold text-gray-800 dark:text-gray-200">
                #{q.queryIndex + 1} &ldquo;{q.querySpan}&rdquo;
              </span>
              <span className="text-[11px] text-gray-500 font-mono">
                overlap-excluded: {q.excludedByOverlapCount}
              </span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {q.topMatches.map((m) => (
                <button
                  key={`pqm-${String(q.queryIndex)}-${String(m.id)}`}
                  type="button"
                  onClick={() => {
                    onPreviewCard(m.id);
                  }}
                  className={`px-2 py-0.5 rounded border text-[11px] cursor-pointer ${
                    m.selectedInFinalPool
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-900 dark:bg-emerald-950/30 dark:border-emerald-800 dark:text-emerald-300'
                      : 'bg-gray-100 border-gray-200 text-gray-600 dark:bg-gray-800 dark:border-gray-700 dark:text-gray-400'
                  }`}
                  title={m.meaning}
                >
                  #{m.id} {m.expression} ({m.score.toFixed(3)}
                  {m.finalPoolRank !== null ? ` · pool #${String(m.finalPoolRank)}` : ' · cut'})
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
    </details>
  );
}

function RetrievalSection({
  retrieval,
  onPreviewCard,
}: Readonly<{
  retrieval: RewriteRetrievalTrace;
  onPreviewCard: (id: number) => void;
}>): ReactElement {
  const limit =
    retrieval.mode === 'q3_sliding_window'
      ? REWRITE_DENSE_TOP_K
      : retrieval.limits.rewriteMaxCandidates;
  const floor = retrieval.limits.rewriteMinSimilarity;
  return (
    <div className={SECTION_CLS} data-testid="trace-stage-retrieval">
      <div className={STAGE_TITLE_CLS}>
        <span>Stage 2 · Retrieval ({retrieval.bankSize} Useful Expressions)</span>
        <span className="font-mono font-normal text-[11px] text-gray-500 dark:text-gray-400">
          {retrieval.mode} · {retrieval.latencyMs}ms
        </span>
      </div>
      <p className="text-[11px] text-gray-500 dark:text-gray-400 font-mono">
        {retrieval.mode === 'empty_bank'
          ? 'Add a Useful Expression to enable vocabulary suggestions.'
          : `Top-${String(limit)} · ${String(retrieval.candidates.length)} selected for Pass B · Minimum similarity ${floor === null ? 'off' : String(floor) + '%'}`}
      </p>
      <PerQueryMatchesDetails retrieval={retrieval} onPreviewCard={onPreviewCard} />
      {retrieval.candidates.length === 0 ? (
        <p className="text-xs text-gray-500 dark:text-gray-400">0 candidates survived retrieval.</p>
      ) : (
        <div className="max-h-60 overflow-y-auto space-y-1 pr-1">
          {retrieval.candidates.map((c) => (
            <div
              key={`cand-${String(c.id)}`}
              className="p-2 rounded-lg bg-white dark:bg-[#1a1b23] border border-gray-200/70 dark:border-gray-800 text-xs flex flex-wrap items-baseline justify-between gap-2"
            >
              <div className="min-w-0 flex-1">
                <span className="font-mono text-[11px] text-gray-400 mr-1.5">#{c.rank}</span>
                <button
                  type="button"
                  onClick={() => {
                    onPreviewCard(c.id);
                  }}
                  className="font-semibold text-gray-900 dark:text-gray-100 hover:underline cursor-pointer"
                >
                  #{c.id} {c.expression}
                </button>{' '}
                <span className="text-[11px] text-gray-500">[{c.kind}]</span>
                {c.meaning.length > 0 ? (
                  <span className="text-gray-600 dark:text-gray-400"> — {c.meaning}</span>
                ) : null}
              </div>
              <div className="text-[11px] font-mono text-gray-500 dark:text-gray-400 shrink-0">
                {c.bestScore.toFixed(3)} · {c.channel}
                {c.cardLemmas.length === 0 ? (
                  <span className="ml-1.5 text-rose-600 dark:text-rose-400">lemmas=[]</span>
                ) : null}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function PassBAndValidatorSection({
  passB,
  validation,
}: Readonly<{
  passB: RewritePassBTrace;
  validation: RewriteValidationTrace;
}>): ReactElement {
  const accepted = validation.decisions.filter((d) => d.accepted).length;
  return (
    <div className={SECTION_CLS} data-testid="trace-stage-pass-b">
      <div className={STAGE_TITLE_CLS}>
        <span>
          Stage 3 & 4 · Pass B & Validator ({passB.rawEdits.length} raw → {accepted} accepted)
        </span>
        {passB.llm !== undefined ? (
          <span className="font-mono font-normal text-[11px] text-gray-500 dark:text-gray-400">
            {passB.llm.model} · {passB.llm.latencyMs}ms · {passB.llm.tokensUsed} tok
            {passB.llm.isCustomPrompt ? ' · custom' : ''}
          </span>
        ) : null}
      </div>
      {passB.skipped ? (
        <p className="text-xs text-gray-500 dark:text-gray-400">
          Pass B skipped (0 retrieved candidates).
        </p>
      ) : validation.decisions.length === 0 ? (
        <p className="text-xs text-amber-700 dark:text-amber-400">
          Pass B LLM returned 0 edits (<code>{`{"edits":[]}`}</code>) despite receiving candidates.
        </p>
      ) : (
        <ul className="space-y-1.5 list-none p-0 m-0 text-xs">
          {validation.decisions.map((d, idx) => (
            <li
              key={`vd-${String(idx)}`}
              className="p-2 rounded-lg bg-white dark:bg-[#1a1b23] border border-gray-200/70 dark:border-gray-800 space-y-1"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  <strong>{d.edit.span}</strong> → <strong>{d.edit.replacement}</strong> (card #
                  {d.edit.cardId}
                  {d.cardExpression !== undefined ? ` "${d.cardExpression}"` : ''})
                </span>
                <span
                  className={`px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase ${
                    d.accepted
                      ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300'
                      : 'bg-rose-100 text-rose-800 dark:bg-rose-950/50 dark:text-rose-300'
                  }`}
                >
                  {d.accepted ? 'Accepted' : `Rejected: ${d.rejectionReason ?? 'invalid'}`}
                </span>
              </div>
              <p className="text-[11px] font-mono text-gray-500 dark:text-gray-400">
                span=[{d.spanLemmas.join(', ')}] · rep=[{d.replacementLemmas.join(', ')}] · card=[
                {d.cardLemmas.join(', ')}]
              </p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function InspectorHeaderBar({
  open,
  copyStatus,
  probeCount,
  summaryText,
  onToggle,
  onCopyJson,
}: Readonly<{
  open: boolean;
  copyStatus: 'idle' | 'copied' | 'failed';
  probeCount: number;
  summaryText: string;
  onToggle: () => void;
  onCopyJson: () => void;
}>): ReactElement {
  const copyLabel =
    copyStatus === 'copied'
      ? probeCount > 0
        ? `Copied JSON (+${String(probeCount)} probes)`
        : 'Copied JSON'
      : copyStatus === 'failed'
        ? 'Copy failed'
        : probeCount > 0
          ? `Copy JSON (+${String(probeCount)} probes)`
          : 'Copy JSON';
  return (
    <div className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
      <button
        type="button"
        data-testid="pipeline-inspector-toggle"
        aria-expanded={open}
        onClick={onToggle}
        className="inline-flex items-center gap-2 text-xs font-semibold text-gray-700 dark:text-gray-200 hover:text-gray-950 dark:hover:text-white cursor-pointer"
      >
        {open ? (
          <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
        ) : (
          <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
        )}
        <Bug className="w-3.5 h-3.5 opacity-70" aria-hidden="true" />
        <span>Inspect Pipeline</span>
        <span className="font-mono font-normal text-[11px] text-gray-500 dark:text-gray-400">
          {summaryText}
        </span>
      </button>
      <button
        type="button"
        data-testid="pipeline-copy-json"
        onClick={onCopyJson}
        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium bg-gray-100 hover:bg-gray-200 dark:bg-gray-800 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-300 cursor-pointer"
      >
        {copyStatus === 'copied' ? (
          <Check className="w-3 h-3 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
        ) : (
          <Copy className="w-3 h-3" aria-hidden="true" />
        )}
        {copyLabel}
      </button>
    </div>
  );
}

export function PipelineInspector({
  result,
  trace,
  onPreviewCard,
  onProbeCard,
}: PipelineInspectorProps): ReactElement {
  const [open, setOpen] = useState(false);
  const [copyStatus, setCopyStatus] = useState<'idle' | 'copied' | 'failed'>('idle');
  const [probes, setProbes] = useState<readonly RecordedProbeRun[]>([]);

  const keptIntents = trace.passA.intents.filter((i) => i.status === 'kept').length;
  const summaryText = `(${String(keptIntents)}/${String(trace.passA.intents.length)} intents · ${String(trace.retrieval.candidates.length)} cands · ${String(trace.passB.rawEdits.length)} raw → ${String(result.vocabularyEdits.length)} accepted)`;

  const handleCopyJson = async (): Promise<void> => {
    const payload = {
      originalDraft: result.originalDraft,
      correctedDraft: result.correctedDraft,
      corrections: result.corrections,
      vocabularyEdits: result.vocabularyEdits,
      diagnostics: result.diagnostics,
      trace,
      ...(probes.length > 0 ? { probedQueries: probes } : {}),
    };
    const okCopy = await copyTextToClipboard(JSON.stringify(payload, null, 2));
    setCopyStatus(okCopy ? 'copied' : 'failed');
    setTimeout(() => {
      setCopyStatus('idle');
    }, 2000);
  };

  return (
    <section
      className="rounded-xl bg-white dark:bg-[#1a1b23] border border-gray-200/80 dark:border-gray-800 shadow-2xs overflow-hidden"
      aria-label="Rewrite pipeline inspector"
    >
      <InspectorHeaderBar
        open={open}
        copyStatus={copyStatus}
        probeCount={probes.length}
        summaryText={summaryText}
        onToggle={() => {
          setOpen((prev) => !prev);
        }}
        onCopyJson={() => {
          void handleCopyJson();
        }}
      />
      {open ? (
        <div
          className="px-3.5 pb-3.5 pt-1 border-t border-gray-100 dark:border-gray-800/80 space-y-3"
          data-testid="pipeline-inspector-body"
        >
          {onProbeCard !== undefined ? (
            <PipelineProbeSection
              onProbeCard={onProbeCard}
              onPreviewCard={onPreviewCard}
              onProbeRecorded={(entry) => {
                setProbes((prev) => [...prev.filter((p) => p.query !== entry.query), entry]);
              }}
            />
          ) : null}
          <PassASection passA={trace.passA} />
          <RetrievalSection retrieval={trace.retrieval} onPreviewCard={onPreviewCard} />
          <PassBAndValidatorSection passB={trace.passB} validation={trace.validation} />
        </div>
      ) : null}
    </section>
  );
}
