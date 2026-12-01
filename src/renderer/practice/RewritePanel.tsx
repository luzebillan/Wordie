import type { ReactElement } from 'react';
import type { DomainError } from '../../shared/contracts/errors';
import type { PracticeRewriteResponse, VocabularyEdit } from '../../shared/contracts/ipc';
import { PracticeErrorAlert } from './CompanionPanels';
import {
  buildAppliedPreviewText,
  buildCorrectionSegments,
  buildVocabularySegments,
  vocabEditKey,
} from './diffSegments';

type VocabEditActions = Readonly<{
  appliedKeys: ReadonlySet<string>;
  applyingKey: string | null;
  onPreviewCard: (cardId: number) => void;
  onApplyEdit: (edit: VocabularyEdit) => void;
}>;

type RewritePanelProps = VocabEditActions &
  Readonly<{
    result: PracticeRewriteResponse | null;
    error: DomainError | null;
  }>;

function CorrectionsBlock({
  result,
}: Readonly<{ result: PracticeRewriteResponse }>): ReactElement | null {
  if (result.corrections.length === 0) return null;
  const segments = buildCorrectionSegments(result.originalDraft, result.corrections);
  return (
    <section className="practice-card" aria-label="Pass A corrections">
      <h2>Essential Corrections</h2>
      <p className="diff-text">
        {segments.map((seg, idx) =>
          seg.kind === 'text' ? (
            <span key={`t-${String(idx)}`}>{seg.text}</span>
          ) : (
            <span
              key={`c-${String(seg.edit.start)}`}
              className="diff-chip diff-chip-correction"
              data-edit-kind="correction"
              title={seg.edit.explanation}
            >
              <del>{seg.edit.span}</del> → <ins>{seg.edit.replacement}</ins>
            </span>
          ),
        )}
      </p>
      <ul className="edit-notes">
        {result.corrections.map((correction) => (
          <li key={`cn-${String(correction.start)}`}>
            <strong>{correction.span}</strong> → <strong>{correction.replacement}</strong>:{' '}
            {correction.explanation}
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
    <ul className="edit-notes">
      {edits.map((edit) => {
        const key = vocabEditKey(edit);
        const applied = appliedKeys.has(key);
        return (
          <li key={`vl-${key}`} className="vocab-edit-row">
            <span>
              <strong>{edit.span}</strong> → <strong>{edit.replacement}</strong>: {edit.explanation}
            </span>
            <span className="vocab-edit-actions">
              <button
                type="button"
                onClick={() => {
                  onPreviewCard(edit.cardId);
                }}
              >
                Preview Card
              </button>
              <button
                type="button"
                disabled={applied || applyingKey === key}
                onClick={() => {
                  onApplyEdit(edit);
                }}
              >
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
      <div className="rewrite-empty-notice" role="status" data-testid="rewrite-empty-fit">
        No expressions in your bank fit this draft.
      </div>
    );
  }
  const segments = buildVocabularySegments(result.correctedDraft, result.vocabularyEdits);
  return (
    <section className="practice-card" aria-label="Vocabulary suggestions">
      <h2>Vocabulary Polishing</h2>
      <p className="diff-text">
        {segments.map((seg, idx) => {
          if (seg.kind === 'text') return <span key={`vt-${String(idx)}`}>{seg.text}</span>;
          const key = vocabEditKey(seg.edit);
          return (
            <button
              key={key}
              type="button"
              className="diff-chip diff-chip-vocabulary"
              data-edit-kind="vocabulary"
              data-card-id={seg.edit.cardId}
              data-applied={appliedKeys.has(key) ? 'true' : 'false'}
              onClick={() => {
                onPreviewCard(seg.edit.cardId);
              }}
            >
              <del>{seg.edit.span}</del> → <ins>{seg.edit.replacement}</ins>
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
    return <p className="practice-hint">Enter a draft and run Rewrite to see suggested edits.</p>;
  }
  const previewText = buildAppliedPreviewText(
    result.correctedDraft,
    result.vocabularyEdits,
    appliedKeys,
  );
  return (
    <div className="practice-results">
      <CorrectionsBlock result={result} />
      <VocabularyBlock {...props} result={result} />
      <section className="practice-card" aria-label="Rewritten preview">
        <h2>Rewritten Preview</h2>
        <p data-testid="rewrite-preview-text">{previewText}</p>
      </section>
    </div>
  );
}
