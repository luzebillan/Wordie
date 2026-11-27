import type { CardKind } from '../../shared/contracts/cards';
import { enLanguagePack } from '../../text/lang/en';
import type { LanguagePack } from '../../text/lang/types';
import { cosineSimilarity } from '../search';

export const REWRITE_DENSE_TOP_K = 20;
export const REWRITE_MAX_CANDIDATES = 30;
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

type PreparedQuery = Readonly<{
  spanLemmas: ReadonlySet<string>;
  synonymLemmas?: ReadonlySet<string>;
  embedding: Float32Array;
}>;

type ScoredCard = Readonly<{
  card: RewriteCardCandidate;
  score: number;
  matchesSynonym: boolean;
}>;

export function hasLemmaOverlap(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  for (const lemma of a) {
    if (b.has(lemma)) return true;
  }
  return false;
}

function toRetrievedCandidate(card: RewriteCardCandidate): RetrievedCandidate {
  return {
    id: card.id,
    kind: card.kind,
    expression: card.expression,
    meaning: card.meaning,
  };
}

function buildQueryEntries(
  texts: readonly string[],
  embeddings: readonly Float32Array[],
  lang: LanguagePack,
  synonymTexts?: readonly string[],
): readonly PreparedQuery[] {
  const queries: PreparedQuery[] = [];
  for (let i = 0; i < texts.length; i += 1) {
    const text = texts[i];
    const embedding = embeddings[i];
    if (text === undefined || embedding === undefined) continue;
    const synonymText = synonymTexts?.[i];
    queries.push({
      spanLemmas: lang.contentLemmas(text),
      ...(synonymText !== undefined ? { synonymLemmas: lang.contentLemmas(synonymText) } : {}),
      embedding,
    });
  }
  return queries;
}

function scoreCardAgainstQueries(
  card: RewriteCardCandidate,
  queries: readonly PreparedQuery[],
  lang: LanguagePack,
): ScoredCard | undefined {
  const cardLemmas = lang.contentLemmas(card.expression);
  let bestScore: number | undefined;
  let matchesSynonym = false;
  for (const query of queries) {
    if (hasLemmaOverlap(cardLemmas, query.spanLemmas)) continue;
    const similarity = cosineSimilarity(card.embedding, query.embedding);
    bestScore = bestScore === undefined ? similarity : Math.max(bestScore, similarity);
    if (query.synonymLemmas !== undefined && hasLemmaOverlap(cardLemmas, query.synonymLemmas)) {
      matchesSynonym = true;
    }
  }
  return bestScore === undefined ? undefined : { card, score: bestScore, matchesSynonym };
}

function scoreAndSortCards(
  cards: readonly RewriteCardCandidate[],
  queries: readonly PreparedQuery[],
  lang: LanguagePack,
): readonly ScoredCard[] {
  const scored: ScoredCard[] = [];
  for (const card of cards) {
    const entry = scoreCardAgainstQueries(card, queries, lang);
    if (entry !== undefined) scored.push(entry);
  }
  scored.sort((a, b) => (b.score !== a.score ? b.score - a.score : a.card.id - b.card.id));
  return scored;
}

export function rankP2UnionSynonyms(
  cards: readonly RewriteCardCandidate[],
  intents: readonly RawIntent[],
  intentEmbeddings: readonly Float32Array[],
  lang: LanguagePack = enLanguagePack,
): readonly RetrievedCandidate[] {
  if (cards.length === 0 || intents.length === 0 || intents.length !== intentEmbeddings.length) {
    return [];
  }
  const queries = buildQueryEntries(
    intents.map((intent) => intent.span),
    intentEmbeddings,
    lang,
    intents.map((intent) => intent.synonyms.join(' ')),
  );
  const scored = scoreAndSortCards(cards, queries, lang);
  const channel1 = scored.slice(0, REWRITE_DENSE_TOP_K);
  const channel2 = scored.slice(REWRITE_DENSE_TOP_K).filter((entry) => entry.matchesSynonym);
  return [...channel1, ...channel2]
    .slice(0, REWRITE_MAX_CANDIDATES)
    .map((entry) => toRetrievedCandidate(entry.card));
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

export function rankDenseQ3(
  cards: readonly RewriteCardCandidate[],
  chunks: readonly Q3Chunk[],
  chunkEmbeddings: readonly Float32Array[],
  lang: LanguagePack = enLanguagePack,
): readonly RetrievedCandidate[] {
  if (cards.length === 0 || chunks.length === 0 || chunks.length !== chunkEmbeddings.length) {
    return [];
  }
  const queries = buildQueryEntries(
    chunks.map((chunk) => chunk.text),
    chunkEmbeddings,
    lang,
  );
  return scoreAndSortCards(cards, queries, lang)
    .slice(0, REWRITE_DENSE_TOP_K)
    .map((entry) => toRetrievedCandidate(entry.card));
}
