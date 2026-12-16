import { DEFAULT_REWRITE_LIMITS } from '../../shared/contracts/settings';
import type { CardKind } from '../../shared/contracts/cards';
import { enLanguagePack } from '../../text/lang/en';
import type { LanguagePack } from '../../text/lang/types';

export const REWRITE_DENSE_TOP_K = 20;
export const REWRITE_MAX_CANDIDATES = DEFAULT_REWRITE_LIMITS.rewriteMaxCandidates;
export const REWRITE_CARD_KIND = 'useful_expression';
export const Q3_WINDOW_SIZES: readonly number[] = [4, 6, 8, 10];
export const Q3_WINDOW_STRIDE = 2;

export type RawIntent = Readonly<{
  span: string;
  plainMeaning: string;
  synonyms: readonly string[];
}>;

export type RetrievedCandidate = Readonly<{
  id: number;
  kind: CardKind;
  expression: string;
  meaning: string;
}>;

export type RewriteCardCandidate = RetrievedCandidate &
  Readonly<{
    embedding: Float32Array;
  }>;

export type Q3Chunk = Readonly<{
  text: string;
  start: number;
  end: number;
}>;

export function hasLemmaOverlap(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  for (const lemma of a) {
    if (b.has(lemma)) return true;
  }
  return false;
}

function pushSlidingWindows(trimmed: string, chunks: Q3Chunk[]): void {
  const tokens = Array.from(trimmed.matchAll(/\S+/g));
  for (const size of Q3_WINDOW_SIZES) {
    for (let i = 0; i + size <= tokens.length; i += Q3_WINDOW_STRIDE) {
      const first = tokens[i];
      const last = tokens[i + size - 1];
      if (first === undefined || last === undefined) continue;
      const start = first.index;
      const end = last.index + last[0].length;
      chunks.push({ text: trimmed.slice(start, end), start, end });
    }
  }
}

export function buildQ3Chunks(
  draft: string,
  lang: LanguagePack = enLanguagePack,
): readonly Q3Chunk[] {
  const trimmed = draft.trim();
  if (trimmed === '') return [];
  const chunks: Q3Chunk[] = [...lang.splitSentences(trimmed)];
  pushSlidingWindows(trimmed, chunks);
  return chunks;
}
