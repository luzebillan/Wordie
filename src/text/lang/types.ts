export interface SentenceSpan {
  readonly text: string;
  readonly start: number;
  readonly end: number;
}

export interface LanguagePack {
  readonly code: 'en' | 'zh';
  contentLemmas(text: string): ReadonlySet<string>;
  ftsTokens(text: string): string[];
  splitSentences(text: string): SentenceSpan[];
}

export const foldLatin = (text: string): string =>
  text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

const pushTrimmedSpan = (spans: SentenceSpan[], text: string, from: number, to: number): void => {
  const raw = text.slice(from, to);
  const trimmed = raw.trim();
  if (trimmed.length === 0) return;
  const start = from + raw.indexOf(trimmed);
  spans.push({ text: trimmed, start, end: start + trimmed.length });
};

export const splitSentenceSpans = (text: string, boundary: RegExp): SentenceSpan[] => {
  const spans: SentenceSpan[] = [];
  let cursor = 0;
  for (const match of text.matchAll(boundary)) {
    const end = match.index + match[0].length;
    pushTrimmedSpan(spans, text, cursor, end);
    cursor = end;
  }
  pushTrimmedSpan(spans, text, cursor, text.length);
  return spans;
};
