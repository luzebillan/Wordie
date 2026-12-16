import type { PracticeRewriteResponse, VocabularyEdit } from '../../shared/contracts/ipc';
type MilestoneProgress = Readonly<{
  count: number;
  target: number;
  progress: number;
  reached: number;
}>;

const MILESTONE_STEP = 50;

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

type Piece = Readonly<{ text: string; edit?: VocabularyEdit }>;
type Segment = Readonly<{ original?: string; pieces: readonly Piece[] }>;
type Change = { start: number; end: number; delta: number; edit?: VocabularyEdit };

function correctedRanges(result: PracticeRewriteResponse): Change[] {
  let shift = 0;
  return result.corrections.map((c) => {
    const start = c.start + shift;
    const delta = c.replacement.length - (c.end - c.start);
    shift += delta;
    return { start, end: start + c.replacement.length, delta };
  });
}

// Both passes can change the same phrase. Group overlaps in corrected coordinates
// so Compare shows the original once, even if a later edit spans a correction.
export function buildRewriteSegments(result: PracticeRewriteResponse): readonly Segment[] {
  const { correctedDraft, originalDraft, vocabularyEdits } = result;
  const corrections = correctedRanges(result);
  const groups: { start: number; end: number; edits: VocabularyEdit[]; delta: number }[] = [];
  const changes: Change[] = [
    ...corrections,
    ...vocabularyEdits.map((edit) => ({ start: edit.start, end: edit.end, edit, delta: 0 })),
  ];

  for (const item of changes.sort((a, b) => a.start - b.start)) {
    let group = groups.at(-1);
    if (group === undefined || item.start >= group.end) {
      group = { start: item.start, end: item.end, edits: [], delta: 0 };
      groups.push(group);
    }
    group.end = Math.max(group.end, item.end);
    if (item.edit !== undefined) group.edits.push(item.edit);
    group.delta += item.delta;
  }
  const segments: Segment[] = [];
  let cursor = 0,
    shift = 0;
  for (const group of groups) {
    if (group.start > cursor)
      segments.push({ pieces: [{ text: correctedDraft.slice(cursor, group.start) }] });
    const start = group.start - shift;
    shift += group.delta;
    const original = originalDraft.slice(start, group.end - shift);
    const pieces: Piece[] = [];
    cursor = group.start;
    for (const edit of group.edits) {
      if (edit.start > cursor) pieces.push({ text: correctedDraft.slice(cursor, edit.start) });
      pieces.push({ text: edit.replacement, edit });
      cursor = edit.end;
    }
    if (group.end > cursor) pieces.push({ text: correctedDraft.slice(cursor, group.end) });
    cursor = group.end;
    segments.push({ original, pieces });
  }
  if (cursor < correctedDraft.length)
    segments.push({ pieces: [{ text: correctedDraft.slice(cursor) }] });
  return segments;
}
