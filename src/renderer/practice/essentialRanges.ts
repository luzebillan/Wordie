import type { IpcChannelMap } from '../../shared/contracts/ipc';

export type Essentials = IpcChannelMap['practice-essentials']['res'];
type Issue = Essentials['issues'][number];
export type Note = Issue & { id: number; label: string; start: number };
type Range = { start: number; end: number; notes: Note[] };

export const categories = {
  'Tense Control': {
    letter: 'A',
    color: 'bg-violet-100 text-violet-900 dark:bg-violet-900/70 dark:text-violet-100',
  },
  'Reference Chain / Articles': {
    letter: 'B',
    color: 'bg-blue-100 text-blue-900 dark:bg-blue-900/70 dark:text-blue-100',
  },
  Collocation: {
    letter: 'C',
    color: 'bg-emerald-100 text-emerald-900 dark:bg-emerald-900/70 dark:text-emerald-100',
  },
} as const;

function locate(text: string, { anchor, occurrence }: Issue): number {
  if (!anchor.trim()) return -1;
  let start = -anchor.length;
  for (let n = 0; n < occurrence; n++) {
    start = text.indexOf(anchor, start + anchor.length);
    if (start < 0) return -1;
  }
  return start;
}

export function essentialRanges({ correctedText, issues }: Essentials) {
  const counts = new Map<string, number>();
  const notes = issues.map((issue, id) => {
    const { letter } = categories[issue.category];
    const number = (counts.get(letter) ?? 0) + 1;
    counts.set(letter, number);
    return { ...issue, id, label: letter + String(number), start: locate(correctedText, issue) };
  });
  const ranges: Range[] = [];
  // Keep the text selectable exactly once even when two explanations share words.
  for (const note of notes.filter((n) => n.start >= 0).sort((a, b) => a.start - b.start)) {
    const end = note.start + note.anchor.length;
    const last = ranges.at(-1);
    if (last && note.start < last.end) {
      last.end = Math.max(last.end, end);
      last.notes.push(note);
    } else ranges.push({ start: note.start, end, notes: [note] });
  }
  return { notes, ranges };
}
