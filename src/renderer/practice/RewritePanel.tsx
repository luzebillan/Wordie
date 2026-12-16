import { Check, Edit3 } from 'lucide-react';
import type { ReactElement } from 'react';
import type { DomainError } from '../../shared/contracts/errors';
import type { PracticeRewriteResponse, VocabularyEdit } from '../../shared/contracts/ipc';
import type { Result } from '../../shared/contracts/result';
import type { ProbeRewriteCardResponse } from '../../shared/contracts/rewrite-trace';
import {
  PRACTICE_CARD_CLS,
  PRACTICE_HEADING_CLS,
  PRACTICE_HINT_CLS,
  PRACTICE_NOTE_LIST_CLS,
  PracticeErrorAlert,
} from './CompanionPanels';
import {
  buildAppliedPreviewText,
  buildCorrectionSegments,
  buildVocabularySegments,
  vocabEditKey,
} from './diffSegments';
import { PipelineInspector } from './PipelineInspector';

type VocabEditActions = Readonly<{
  appliedKeys: ReadonlySet<string>;
  applyingKey: string | null;
  onPreviewCard: (cardId: number) => void;
  onApplyEdit: (edit: VocabularyEdit) => void;
  onProbeCard?: (query: string) => Promise<Result<ProbeRewriteCardResponse>>;
}>;

type RewritePanelProps = VocabEditActions &
  Readonly<{
    showInspector: boolean;
    result: PracticeRewriteResponse | null;
    error: DomainError | null;
  }>;

const CORR_CHIP_CLS =
  'inline-flex items-baseline gap-1 px-1.5 py-0.5 mx-0.5 rounded-md bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200 border border-amber-200/80 dark:border-amber-800/60 text-xs font-medium';
const VOCAB_CHIP_BASE =
  'inline-flex items-baseline gap-1 px-2 py-0.5 mx-0.5 rounded-md border text-xs font-medium transition-colors cursor-pointer';
const VOCAB_CHIP_IDLE =
  'bg-purple-100/80 hover:bg-purple-200/80 dark:bg-purple-900/40 dark:hover:bg-purple-800/60 text-purple-900 dark:text-purple-200 border-purple-300/80 dark:border-purple-700/70';
const VOCAB_CHIP_APPLIED =
  'bg-emerald-100/80 hover:bg-emerald-200/80 dark:bg-emerald-900/40 dark:hover:bg-emerald-800/60 text-emerald-900 dark:text-emerald-200 border-emerald-300/80 dark:border-emerald-700/70';
const PREVIEW_BTN_CLS =
  'px-2.5 py-1 rounded-lg text-xs font-medium text-gray-600 dark:text-gray-300 bg-gray-100 hover:bg-gray-200 dark:bg-gray-800 dark:hover:bg-gray-700 transition-colors cursor-pointer';
const APPLY_BTN_IDLE =
  'inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold text-white bg-purple-600 hover:bg-purple-700 monochrome:bg-gray-900 monochrome:hover:bg-black dark:monochrome:bg-gray-100 dark:monochrome:text-gray-900 transition-colors cursor-pointer disabled:opacity-50';
const APPLY_BTN_DONE =
  'inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/60 cursor-not-allowed';

function CorrectionsBlock({
  result,
}: Readonly<{ result: PracticeRewriteResponse }>): ReactElement | null {
  if (result.corrections.length === 0) return null;
  const segments = buildCorrectionSegments(result.originalDraft, result.corrections);
  return (
    <section className={PRACTICE_CARD_CLS} aria-label="Pass A corrections">
      <h2 className={PRACTICE_HEADING_CLS}>Essential Corrections</h2>
      <p className="text-sm leading-7 text-gray-800 dark:text-gray-200 whitespace-pre-wrap">
        {segments.map((seg, idx) =>
          seg.kind === 'text' ? (
            <span key={`t-${String(idx)}`}>{seg.text}</span>
          ) : (
            <span
              key={`c-${String(seg.edit.start)}`}
              className={CORR_CHIP_CLS}
              data-edit-kind="correction"
              title={seg.edit.explanation}
            >
              <del className="opacity-65">{seg.edit.span}</del> →{' '}
              <ins className="no-underline font-semibold">{seg.edit.replacement}</ins>
            </span>
          ),
        )}
      </p>
      <ul className={PRACTICE_NOTE_LIST_CLS}>
        {result.corrections.map((correction) => (
          <li key={`cn-${String(correction.start)}`}>
            <strong className="font-semibold text-gray-800 dark:text-gray-200">
              {correction.span}
            </strong>{' '}
            →{' '}
            <strong className="font-semibold text-amber-800 dark:text-amber-300">
              {correction.replacement}
            </strong>
            : {correction.explanation}
          </li>
        ))}
      </ul>
    </section>
  );
}

function VocabEditList({
  edits,
  appliedKeys,
  applyingKey,
  onPreviewCard,
  onApplyEdit,
}: VocabEditActions & Readonly<{ edits: readonly VocabularyEdit[] }>): ReactElement {
  return (
    <ul className={PRACTICE_NOTE_LIST_CLS}>
      {edits.map((edit) => {
        const key = vocabEditKey(edit);
        const applied = appliedKeys.has(key);
        return (
          <li
            key={`vl-${key}`}
            className="flex flex-wrap items-center justify-between gap-2 py-1.5 border-t border-gray-100 dark:border-gray-800/80 first:border-t-0 first:pt-0"
          >
            <span className="min-w-0 flex-1">
              <strong className="font-semibold text-gray-800 dark:text-gray-200">
                {edit.span}
              </strong>{' '}
              →{' '}
              <strong className="font-semibold text-purple-700 dark:text-purple-300">
                {edit.replacement}
              </strong>
              : {edit.explanation}
            </span>
            <span className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                className={PREVIEW_BTN_CLS}
                onClick={() => {
                  onPreviewCard(edit.cardId);
                }}
              >
                Preview Card
              </button>
              <button
                type="button"
                className={applied ? APPLY_BTN_DONE : APPLY_BTN_IDLE}
                disabled={applied || applyingKey === key}
                onClick={() => {
                  onApplyEdit(edit);
                }}
              >
                {applied ? <Check className="w-3 h-3" aria-hidden="true" /> : null}
                {applied ? 'Applied' : 'Apply'}
              </button>
            </span>
          </li>
        );
      })}
    </ul>
  );
}

function VocabularyBlock(
  props: VocabEditActions & Readonly<{ result: PracticeRewriteResponse }>,
): ReactElement {
  const { result, appliedKeys, onPreviewCard } = props;
  if (result.vocabularyEdits.length === 0) {
    return (
      <div
        className="px-4 py-3 rounded-xl bg-blue-50/80 dark:bg-blue-950/30 border border-blue-200/70 dark:border-blue-800/50 text-sm text-blue-800 dark:text-blue-300 monochrome:bg-gray-100 monochrome:text-gray-700 monochrome:border-gray-200 dark:monochrome:bg-gray-800/80 dark:monochrome:text-gray-300 dark:monochrome:border-gray-700"
        role="status"
        data-testid="rewrite-empty-fit"
      >
        {result.trace?.retrieval.mode === 'empty_bank'
          ? 'Add a card to Useful Expressions to get vocabulary suggestions.'
          : 'No expressions from Useful Expressions fit this draft.'}
      </div>
    );
  }
  const segments = buildVocabularySegments(result.correctedDraft, result.vocabularyEdits);
  return (
    <section className={PRACTICE_CARD_CLS} aria-label="Vocabulary suggestions">
      <h2 className={PRACTICE_HEADING_CLS}>Vocabulary Polishing</h2>
      <p className="text-sm leading-7 text-gray-800 dark:text-gray-200 whitespace-pre-wrap">
        {segments.map((seg, idx) => {
          if (seg.kind === 'text') return <span key={`vt-${String(idx)}`}>{seg.text}</span>;
          const key = vocabEditKey(seg.edit);
          const applied = appliedKeys.has(key);
          return (
            <button
              key={key}
              type="button"
              className={`${VOCAB_CHIP_BASE} ${applied ? VOCAB_CHIP_APPLIED : VOCAB_CHIP_IDLE}`}
              data-edit-kind="vocabulary"
              data-card-id={seg.edit.cardId}
              data-applied={applied ? 'true' : 'false'}
              onClick={() => {
                onPreviewCard(seg.edit.cardId);
              }}
            >
              <del className="opacity-65">{seg.edit.span}</del> →{' '}
              <ins className="no-underline font-semibold">{seg.edit.replacement}</ins>
            </button>
          );
        })}
      </p>
      <VocabEditList {...props} edits={result.vocabularyEdits} />
    </section>
  );
}

export function RewritePanel(props: RewritePanelProps): ReactElement {
  const { result, error, appliedKeys } = props;
  if (error !== null) return <PracticeErrorAlert error={error} testId="rewrite-error" />;
  if (result === null) {
    return (
      <div className={PRACTICE_HINT_CLS}>
        <Edit3 className="w-6 h-6 opacity-40" aria-hidden="true" />
        <p>Enter a draft and run Rewrite to see suggested edits.</p>
      </div>
    );
  }
  const previewText = buildAppliedPreviewText(
    result.correctedDraft,
    result.vocabularyEdits,
    appliedKeys,
  );
  return (
    <div className="flex flex-col gap-4">
      {props.showInspector && result.trace !== undefined ? (
        <PipelineInspector
          key={`${result.originalDraft}\0${String(result.trace.passA.latencyMs)}`}
          result={result}
          trace={result.trace}
          onPreviewCard={props.onPreviewCard}
          {...(props.onProbeCard !== undefined ? { onProbeCard: props.onProbeCard } : {})}
        />
      ) : null}
      <CorrectionsBlock result={result} />
      <VocabularyBlock {...props} result={result} />
      <section className={PRACTICE_CARD_CLS} aria-label="Rewritten preview">
        <h2 className={PRACTICE_HEADING_CLS}>Rewritten Preview</h2>
        <p
          className="text-sm leading-relaxed text-gray-800 dark:text-gray-200 whitespace-pre-wrap"
          data-testid="rewrite-preview-text"
        >
          {previewText}
        </p>
      </section>
    </div>
  );
}
