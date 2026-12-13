import { AlertTriangle, Loader2, RefreshCw, SkipForward } from 'lucide-react';
import type { ReactElement, ReactNode } from 'react';
import type { CardEntity, UsefulExpressionCard } from '../../shared/contracts/cards';
import type { DomainError } from '../../shared/contracts/errors';
import { TaxonomyTagBadge, taxonomyTagKey } from '../components/TaxonomyTagBadge';
import { CARD_KIND_LABELS, SRS_STATE_LABELS } from '../library/libraryFilters';
import { formatRevisionError } from './revisionModel';
import type { RevisionSession } from './useRevisionSession';

const CARD_SHELL_CLS =
  'max-w-2xl mx-auto w-full bg-white dark:bg-[#1f2028] border border-gray-200 dark:border-gray-800 rounded-3xl shadow-sm p-8 sm:p-10 flex flex-col min-h-[320px] gap-6 animate-in fade-in duration-300';
const KIND_PILL_CLS =
  'inline-flex items-center px-2.5 py-0.5 rounded-md bg-purple-50 dark:bg-purple-900/30 text-purple-600 dark:text-purple-300 text-xs font-bold uppercase tracking-wider';
const STATE_PILL_CLS =
  'inline-flex items-center px-2.5 py-0.5 rounded-md bg-gray-100 dark:bg-gray-800 text-gray-500 dark:text-gray-400 text-xs font-semibold uppercase tracking-wider';
const STYLE_LABEL_CLS =
  'text-xs font-bold text-purple-600 dark:text-purple-400 uppercase tracking-widest';
const SUB_BOX_CLS =
  'text-xs text-gray-600 dark:text-gray-300 bg-gray-50 dark:bg-[#16171d] px-3.5 py-2 rounded-xl border border-gray-100 dark:border-gray-800 leading-relaxed max-w-xl';
const RETRY_BTN_CLS =
  'inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-purple-600 hover:bg-purple-700 monochrome:bg-gray-900 monochrome:hover:bg-black dark:monochrome:bg-gray-100 dark:monochrome:text-gray-900 text-white text-xs font-semibold transition-colors shadow-2xs cursor-pointer disabled:opacity-50';
const GHOST_PILL_CLS =
  'inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-gray-100 hover:bg-gray-200 dark:bg-gray-800 dark:hover:bg-gray-700 text-gray-800 dark:text-gray-200 text-xs font-medium transition-colors cursor-pointer disabled:opacity-50';
const PROMPT_TEXT_CLS =
  'text-2xl sm:text-3xl font-bold text-gray-900 dark:text-gray-100 leading-snug max-w-xl';
const ANSWER_HEAD_CLS =
  'text-2xl font-bold tracking-normal leading-snug text-purple-600 dark:text-purple-400 m-0';
const CENTER_STACK_CLS = 'flex flex-col items-center gap-3 text-center';

const renderPillList = (items: readonly string[], prefix: string): ReactElement => (
  <ul className="list-none m-0 p-0 flex flex-col items-center gap-2 w-full max-w-xl">
    {items.map((item, idx) => (
      <li
        key={`${prefix}-${String(idx)}`}
        className="w-full px-4 py-2.5 rounded-xl bg-gray-50 dark:bg-[#16171d] border border-gray-100 dark:border-gray-800 text-base font-semibold text-gray-900 dark:text-gray-100 text-center leading-relaxed"
      >
        {item}
      </li>
    ))}
  </ul>
);

const renderNoteList = (items: readonly string[], prefix: string): ReactElement => (
  <ul className="list-none m-0 p-0 flex flex-col gap-1.5 w-full max-w-xl text-left">
    {items.map((item, idx) => (
      <li key={`${prefix}-${String(idx)}`} className={SUB_BOX_CLS}>
        {item}
      </li>
    ))}
  </ul>
);

function ClozeErrorPanel(
  p: Readonly<{
    style: string;
    error: DomainError;
    disabled: boolean;
    onRetry: () => void;
    onPlain: () => void;
    onSkip: () => void;
  }>,
): ReactElement {
  return (
    <div
      className="w-full max-w-lg rounded-2xl bg-red-50/80 dark:bg-red-950/30 border border-red-200/80 dark:border-red-900/50 p-5 flex flex-col items-center gap-4"
      data-testid="cloze-error-panel"
    >
      <span className={STYLE_LABEL_CLS}>{p.style}</span>
      <div className="flex items-start gap-2 text-red-700 dark:text-red-300 text-sm font-medium">
        <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
        <p role="alert">{formatRevisionError(p.error)}</p>
      </div>
      <div className="flex flex-wrap items-center justify-center gap-2">
        <button type="button" className={RETRY_BTN_CLS} disabled={p.disabled} onClick={p.onRetry}>
          <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" /> Retry
        </button>
        <button type="button" className={GHOST_PILL_CLS} disabled={p.disabled} onClick={p.onPlain}>
          Review without cloze
        </button>
        <button type="button" className={GHOST_PILL_CLS} disabled={p.disabled} onClick={p.onSkip}>
          <SkipForward className="w-3.5 h-3.5" aria-hidden="true" /> Skip
        </button>
      </div>
    </div>
  );
}

function UeFront({ card: c, rev }: Readonly<{ card: UsefulExpressionCard; rev: RevisionSession }>) {
  const cloze = rev.c.activeCloze;
  if (!rev.plainOverride && cloze?.status === 'failed') {
    const onSkip = () => {
      rev.setS((p) => ({ ...p, queue: p.queue.slice(1), revealed: false, plainId: null }));
    };
    return (
      <ClozeErrorPanel
        style={c.style}
        error={cloze.error}
        disabled={rev.s.busy}
        onRetry={() => {
          rev.c.retry(c.id);
        }}
        onPlain={() => {
          rev.setS((p) => ({ ...p, plainId: c.id }));
        }}
        onSkip={onSkip}
      />
    );
  }
  if (!rev.plainOverride && cloze?.status === 'ready') {
    return (
      <div className={CENTER_STACK_CLS} data-testid="cloze-prompt">
        <span className={STYLE_LABEL_CLS}>{c.style}</span>
        <p className="text-xl sm:text-2xl font-medium text-gray-900 dark:text-gray-100 leading-relaxed max-w-xl">
          <strong className="font-semibold">{cloze.cloze.sentenceWithBlank}</strong>
        </p>
        <p className={SUB_BOX_CLS}>{`Hint: ${cloze.cloze.hintZh}`}</p>
      </div>
    );
  }
  return rev.plainOverride ? (
    <div className={CENTER_STACK_CLS} data-testid="plain-card-prompt">
      <span className={STYLE_LABEL_CLS}>{c.style}</span>
      <p className={PROMPT_TEXT_CLS}>
        <strong>{c.definition}</strong>
      </p>
    </div>
  ) : (
    <div className={CENTER_STACK_CLS} data-testid="cloze-pending">
      <span className={STYLE_LABEL_CLS}>{c.style}</span>
      <p
        className="inline-flex items-center gap-2 text-lg font-medium text-gray-400 dark:text-gray-500 animate-pulse"
        role="status"
      >
        <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" /> Generating cloze sentence...
      </p>
      <p className="text-sm text-gray-500 dark:text-gray-400 max-w-lg">{c.definition}</p>
    </div>
  );
}

function nonUeFaces(
  c: Exclude<CardEntity, UsefulExpressionCard>,
  r: boolean,
): readonly [ReactNode, ReactNode] {
  if (c.kind === 'daily_word') {
    return [
      <div className={CENTER_STACK_CLS}>
        {c.promptZh !== undefined ? <p className={PROMPT_TEXT_CLS}>{c.promptZh}</p> : null}
        {c.imageFilename !== undefined ? (
          <div className="flex flex-col items-center gap-2">
            <img
              src={`local-asset://${c.imageFilename}`}
              alt={c.promptZh ?? c.expression}
              className="max-h-56 max-w-full rounded-2xl object-contain border border-gray-200/80 dark:border-gray-700/80 bg-white dark:bg-[#1f2028] p-1.5 shadow-2xs"
            />
            <p className={`${SUB_BOX_CLS} font-mono`}>{`Image: ${c.imageFilename}`}</p>
          </div>
        ) : null}
      </div>,
      renderPillList(c.candidates, 'c'),
    ];
  }
  if (c.kind === 'glossary') {
    const [q, qd, a, ad] = r
      ? [c.termEn, c.defEn, c.termCn, c.defCn]
      : [c.termCn, c.defCn, c.termEn, c.defEn];
    return [
      <div className={CENTER_STACK_CLS}>
        {c.tags.length > 0 ? (
          <div className="flex flex-wrap items-center justify-center gap-1.5">
            {c.tags.map((t) => (
              <TaxonomyTagBadge key={taxonomyTagKey(t)} tag={t} />
            ))}
          </div>
        ) : null}
        <p className={PROMPT_TEXT_CLS}>
          <strong>{q}</strong>
        </p>
        <p className="text-base text-gray-500 dark:text-gray-400 leading-relaxed max-w-xl">{qd}</p>
      </div>,
      <div className={CENTER_STACK_CLS}>
        <h2 className={ANSWER_HEAD_CLS}>{a}</h2>
        <p className="text-base text-gray-600 dark:text-gray-300 leading-relaxed max-w-xl">{ad}</p>
      </div>,
    ];
  }
  const translations = renderPillList(c.translationsEn, 'tr');
  const sourceZh = (
    <p className={`${PROMPT_TEXT_CLS} text-center`}>
      <strong>{c.sourceZh}</strong>
    </p>
  );
  return [
    <div className={`${CENTER_STACK_CLS} w-full`}>
      <span className={STYLE_LABEL_CLS}>{c.syntacticCategory}</span>
      {r ? translations : sourceZh}
    </div>,
    r ? sourceZh : translations,
  ];
}

export function RevisionCardFace({
  card: c,
  rev,
}: Readonly<{ card: CardEntity; rev: RevisionSession }>): ReactElement {
  const clozeAns =
    !rev.plainOverride && rev.c.activeCloze?.status === 'ready'
      ? rev.c.activeCloze.cloze.answer
      : undefined;
  const tid = c.kind === 'useful_expression' ? undefined : 'revision-prompt';
  const [front, back]: readonly [ReactNode, ReactNode] =
    c.kind === 'useful_expression'
      ? [
          <UeFront card={c} rev={rev} />,
          <div className={`${CENTER_STACK_CLS} w-full`}>
            <h2 className={ANSWER_HEAD_CLS}>{c.expression}</h2>
            <p className="text-base text-gray-600 dark:text-gray-300 leading-relaxed max-w-xl">
              {c.definition}
            </p>
            {c.nuance !== undefined ? <p className={SUB_BOX_CLS}>{`Nuance: ${c.nuance}`}</p> : null}
            {clozeAns !== undefined ? (
              <p className="text-xs font-semibold text-purple-700 dark:text-purple-300 bg-purple-50 dark:bg-purple-950/30 px-3 py-1.5 rounded-lg">
                {`Cloze answer: ${clozeAns}`}
              </p>
            ) : null}
            {c.examples.length > 0 ? renderNoteList(c.examples, 'ex') : null}
          </div>,
        ]
      : nonUeFaces(c, rev.s.reversed);
  return (
    <article className={CARD_SHELL_CLS} data-testid={`revision-card-${String(c.id)}`}>
      <div className="flex items-center justify-between gap-2">
        <span className={KIND_PILL_CLS}>{CARD_KIND_LABELS[c.kind]}</span>
        <span className={STATE_PILL_CLS}>{SRS_STATE_LABELS[c.state]}</span>
      </div>
      <div
        className="flex-1 flex flex-col items-center justify-center min-h-[140px] w-full"
        data-testid={tid}
      >
        {front}
      </div>
      {rev.s.revealed ? (
        <div
          className="border-t border-dashed border-gray-200 dark:border-gray-800 pt-6 flex flex-col items-center justify-center gap-3 animate-in fade-in duration-200"
          data-testid="revision-answer"
        >
          {back}
        </div>
      ) : null}
      <div className="pt-3 border-t border-gray-100 dark:border-gray-800/80 flex items-center justify-between text-xs font-medium text-gray-400 dark:text-gray-500">
        <span>{`${String(c.encounterCount)} Encounters`}</span>
        <span>{`${String(c.repetitions)} Reviews`}</span>
      </div>
    </article>
  );
}
