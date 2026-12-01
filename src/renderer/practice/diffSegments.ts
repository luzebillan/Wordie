import type { CorrectionEdit, VocabularyEdit } from '../../shared/contracts/ipc';

type TextOrEdit<E> = Readonly<{ kind: 'text'; text: string }> | Readonly<{ kind: 'edit'; edit: E }>;

type MilestoneProgress = Readonly<{
  count: number;
  target: number;
  progress: number;
  reached: number;
}>;

const MILESTONE_STEP = 50;

export const vocabEditKey = (edit: VocabularyEdit): string =>
  `${String(edit.cardId)}:${String(edit.start)}:${String(edit.end)}`;

export function computeMilestone(count: number): MilestoneProgress {
  const safe = Math.max(0, Math.floor(count));
  const reached = Math.floor(safe / MILESTONE_STEP);
  return {
    count: safe,
    target: (reached + 1) * MILESTONE_STEP,
    progress: safe % MILESTONE_STEP,
    reached,
  };
}

function sliceByOffsets<E extends Readonly<{ start: number; end: number }>>(
  text: string,
  edits: readonly E[],
): readonly TextOrEdit<E>[] {
  const sorted = [...edits].sort((a, b) => a.start - b.start);
  const out: TextOrEdit<E>[] = [];
  let cursor = 0;
  for (const edit of sorted) {
    if (edit.start < cursor || edit.end > text.length || edit.start >= edit.end) continue;
    if (edit.start > cursor) out.push({ kind: 'text', text: text.slice(cursor, edit.start) });
    out.push({ kind: 'edit', edit });
    cursor = edit.end;
  }
  if (cursor < text.length) out.push({ kind: 'text', text: text.slice(cursor) });
  return out;
}

export const buildCorrectionSegments = (
  originalDraft: string,
  corrections: readonly CorrectionEdit[],
): readonly TextOrEdit<CorrectionEdit>[] => sliceByOffsets(originalDraft, corrections);

export const buildVocabularySegments = (
  correctedDraft: string,
  vocabularyEdits: readonly VocabularyEdit[],
): readonly TextOrEdit<VocabularyEdit>[] => sliceByOffsets(correctedDraft, vocabularyEdits);

export function buildAppliedPreviewText(
  correctedDraft: string,
  vocabularyEdits: readonly VocabularyEdit[],
  appliedKeys: ReadonlySet<string>,
): string {
  const applied = vocabularyEdits.filter((edit) => appliedKeys.has(vocabEditKey(edit)));
  if (applied.length === 0) return correctedDraft;
  return sliceByOffsets(correctedDraft, applied)
    .map((seg) => (seg.kind === 'text' ? seg.text : seg.edit.replacement))
    .join('');
}
