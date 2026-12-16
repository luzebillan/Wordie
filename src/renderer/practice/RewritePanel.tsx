import { Copy, Edit3 } from 'lucide-react';
import { useState, Fragment, type ReactElement } from 'react';
import type { DomainError } from '../../shared/contracts/errors';
import type { PracticeRewriteResponse, VocabularyEdit } from '../../shared/contracts/ipc';
import type { Result } from '../../shared/contracts/result';
import type { ProbeRewriteCardResponse } from '../../shared/contracts/rewrite-trace';
import { copyTextToClipboard } from '../boundary/ipc-client/clipboard';
import { PRACTICE_HINT_CLS, PracticeErrorAlert } from './CompanionPanels';
import { buildRewriteSegments } from './diffSegments';
import { PipelineInspector } from './PipelineInspector';

type Actions = Readonly<{
  showInspector: boolean;
  onPreviewCard: (id: number) => void;
  onProbeCard: (query: string) => Promise<Result<ProbeRewriteCardResponse>>;
}>;
type RewritePanelProps = Actions &
  Readonly<{
    result: PracticeRewriteResponse | null;
    error: DomainError | null;
  }>;

const TOOL =
  'inline-flex items-center gap-1.5 rounded-lg border border-gray-200 dark:border-gray-700 px-3 py-1.5 text-xs font-medium hover:bg-gray-100 dark:hover:bg-gray-800 cursor-pointer';

function Highlight({
  edit,
  original,
  onPreviewCard,
}: Readonly<{
  edit: VocabularyEdit;
  original: string;
  onPreviewCard: Actions['onPreviewCard'];
}>): ReactElement {
  return (
    <button
      type="button"
      className="inline text-left rounded bg-purple-100 text-purple-900 hover:bg-purple-200 dark:bg-purple-900/60 dark:text-purple-100 dark:hover:bg-purple-800 cursor-pointer font-medium [font-size:inherit] [line-height:inherit]"
      title={original}
      data-edit-kind="vocabulary"
      aria-label={edit.replacement}
      aria-description={'Original: ' + original}
      onClick={() => {
        onPreviewCard(edit.cardId);
      }}
    >
      {edit.replacement}
    </button>
  );
}

function RewriteText({
  segments,
  compare,
  onPreviewCard,
}: Readonly<{
  segments: ReturnType<typeof buildRewriteSegments>;
  compare: boolean;
  onPreviewCard: Actions['onPreviewCard'];
}>): ReactElement {
  return (
    <p
      className="m-0 text-base leading-8 text-gray-800 dark:text-gray-100 whitespace-pre-wrap break-words"
      data-testid="rewrite-preview-text"
    >
      {segments.map(({ original, pieces }, index) => {
        const content = pieces.map(({ edit, text }, i) =>
          edit === undefined ? (
            text
          ) : (
            <Highlight
              key={i}
              original={pieces.length === 1 && original !== undefined ? original : edit.span}
              edit={edit}
              onPreviewCard={onPreviewCard}
            />
          ),
        );
        if (!compare || original === undefined) return <Fragment key={index}>{content}</Fragment>;
        return (
          <Fragment key={index}>
            <del className="text-gray-500 dark:text-gray-400">{original}</del>{' '}
            <ins
              data-edit-kind={
                pieces.some((p) => p.edit !== undefined) ? 'vocabulary' : 'correction'
              }
              className="decoration-purple-400 underline-offset-4"
            >
              {content}
            </ins>
          </Fragment>
        );
      })}
    </p>
  );
}

function RewriteResult({
  result,
  showInspector,
  onPreviewCard,
  onProbeCard,
}: Actions & Readonly<{ result: PracticeRewriteResponse }>): ReactElement {
  const [compare, setCompare] = useState(false);
  const [copyState, setCopyState] = useState('Copy');
  const segments = buildRewriteSegments(result);
  const count = new Set(result.vocabularyEdits.map((edit) => edit.cardId)).size;
  const copy = async () => {
    const text = segments.flatMap((s) => s.pieces.map((p) => p.text)).join('');
    const success = await copyTextToClipboard(text);
    setCopyState(success ? 'Copied' : 'Copy failed — retry');
  };
  return (
    <div className="flex flex-col gap-4">
      <section
        className="flex flex-col gap-4 p-5 rounded-2xl border border-gray-200 bg-white dark:border-gray-700 dark:bg-[#1f2028]"
        aria-label="Rewritten draft"
      >
        <div className="flex flex-wrap gap-2 items-center justify-end">
          <button
            type="button"
            aria-pressed={compare}
            onClick={() => {
              setCompare(!compare);
            }}
            className={TOOL + ' aria-pressed:bg-purple-100 dark:aria-pressed:bg-purple-900'}
          >
            Compare
          </button>
          <button className={TOOL} type="button" onClick={() => void copy()}>
            <Copy aria-hidden="true" className="size-3.5" />
            <span aria-live="polite">{copyState}</span>
          </button>
        </div>
        <RewriteText segments={segments} compare={compare} onPreviewCard={onPreviewCard} />
        <div className="border-t border-gray-100 dark:border-gray-700 pt-3 text-xs text-gray-500 dark:text-gray-400">
          {count === 0 ? (
            <p role="status" data-testid="rewrite-empty-fit">
              {result.trace?.retrieval.mode === 'empty_bank'
                ? 'Add a card to Useful Expressions to get vocabulary suggestions.'
                : 'No expressions from Useful Expressions fit this draft.'}
            </p>
          ) : (
            <span>
              {count} {count === 1 ? 'expression' : 'expressions'} from your vocabulary bank
            </span>
          )}
        </div>
      </section>
      {showInspector && result.trace !== undefined ? (
        <PipelineInspector
          result={result}
          trace={result.trace}
          onPreviewCard={onPreviewCard}
          onProbeCard={onProbeCard}
        />
      ) : null}
    </div>
  );
}

export function RewritePanel({ error, result, ...actions }: RewritePanelProps): ReactElement {
  if (error !== null) return <PracticeErrorAlert error={error} testId="rewrite-error" />;
  if (result === null)
    return (
      <div className={PRACTICE_HINT_CLS}>
        <Edit3 className="w-6 h-6 opacity-40" aria-hidden="true" />
        <p>Run Rewrite to see your revised draft.</p>
      </div>
    );
  return (
    <RewriteResult
      key={JSON.stringify([result.originalDraft, result.correctedDraft, result.vocabularyEdits])}
      result={result}
      {...actions}
    />
  );
}
