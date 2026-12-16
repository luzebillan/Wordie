import { DEFAULT_REWRITE_LIMITS, type RewriteLimits } from '../../shared/contracts/settings';
import type { CardKind } from '../../shared/contracts/cards';
import type {
  RewriteCandidateChannel,
  RewritePoolCandidateTrace,
  RewriteQueryTrace,
  RewriteRetrievalMode,
  RewriteRetrievalTrace,
  RewriteScoredCandidateTrace,
  RewriteTracedIntent,
} from '../../shared/contracts/rewrite-trace';
import { enLanguagePack } from '../../text/lang/en';
import type { LanguagePack } from '../../text/lang/types';
import { cosineSimilarity } from '../search';
import {
  REWRITE_CARD_KIND,
  REWRITE_DENSE_TOP_K,
  hasLemmaOverlap,
  type Q3Chunk,
  type RawIntent,
  type RetrievedCandidate,
  type RewriteCardCandidate,
} from './retrieval';

const PER_QUERY_TOP_K = 5;
const MAX_TRACED_QUERIES = 20;
const CARD_SYN_COVERAGE_MIN = 0.6;
const SYN_TERM_COVERAGE_MIN = 0.5;
const REWRITE_PRIMARY_MIN_COSINE = 0.48;

export type RetrievalQuerySpec = Readonly<{
  queryIndex: number;
  querySpan: string;
  embeddedText: string;
  synonyms: readonly string[];
  spanLemmas: ReadonlySet<string>;
  synonymSets: readonly ReadonlySet<string>[];
  embedding: Float32Array;
}>;

export type ScoredCardDetail = Readonly<{
  card: RewriteCardCandidate;
  cardLemmas: ReadonlySet<string>;
  bestScore: number;
  bestQueryIndex: number;
  bestQuerySpan: string;
  bestQueryEmbeddedText: string;
  matchesSynonym: boolean;
}>;

type PoolSelection = Readonly<{
  rank: number;
  channel: RewriteCandidateChannel;
  detail: ScoredCardDetail;
}>;

export type EvaluatedRetrieval = Readonly<{
  limits: RewriteLimits;
  mode: RewriteRetrievalMode;
  bank: readonly RewriteCardCandidate[];
  queries: readonly RetrievalQuerySpec[];
  scored: readonly ScoredCardDetail[];
  pool: readonly PoolSelection[];
  poolByCardId: ReadonlyMap<number, PoolSelection>;
  candidates: readonly RetrievedCandidate[];
}>;

const roundScore = (n: number): number => Number(n.toFixed(4));

export function matchesSynonymPhrase(
  cardLemmas: ReadonlySet<string>,
  synLemmas: ReadonlySet<string>,
): boolean {
  if (cardLemmas.size === 0 || synLemmas.size === 0) return false;
  let shared = 0;
  for (const lemma of cardLemmas) {
    if (synLemmas.has(lemma)) shared += 1;
  }
  return (
    shared / cardLemmas.size >= CARD_SYN_COVERAGE_MIN &&
    shared / synLemmas.size >= SYN_TERM_COVERAGE_MIN
  );
}

function matchesAnySynonym(
  cardLemmas: ReadonlySet<string>,
  synonymSets: readonly ReadonlySet<string>[],
): boolean {
  return synonymSets.some((synSet) => matchesSynonymPhrase(cardLemmas, synSet));
}

function countBankByKind(
  cards: readonly Readonly<{ kind: CardKind }>[],
): Readonly<Record<CardKind, number>> {
  const counts: Record<CardKind, number> = {
    useful_expression: 0,
    daily_word: 0,
    glossary: 0,
    ready_version: 0,
  };
  for (const card of cards) counts[card.kind] += 1;
  return counts;
}

export function tracePassAIntents(
  correctedDraft: string,
  rawIntents: readonly RawIntent[],
  lang: LanguagePack = enLanguagePack,
): readonly RewriteTracedIntent[] {
  return rawIntents.map((intent) => {
    const trimmed = intent.span.trim();
    const status =
      trimmed === ''
        ? 'dropped_empty_span'
        : correctedDraft.includes(intent.span)
          ? 'kept'
          : 'dropped_span_not_in_corrected_draft';
    return {
      span: intent.span,
      plainMeaning: intent.plainMeaning,
      synonyms: intent.synonyms,
      status,
      spanLemmas: [...lang.contentLemmas(intent.span)],
    };
  });
}

export function buildP2QuerySpecs(
  intents: readonly RawIntent[],
  embeddings: readonly Float32Array[],
  lang: LanguagePack = enLanguagePack,
): readonly RetrievalQuerySpec[] {
  if (intents.length === 0 || intents.length !== embeddings.length) return [];
  const specs: RetrievalQuerySpec[] = [];
  for (let i = 0; i < intents.length; i += 1) {
    const intent = intents[i];
    const embedding = embeddings[i];
    if (intent === undefined || embedding === undefined) continue;
    specs.push({
      queryIndex: i,
      querySpan: intent.span,
      embeddedText: intent.plainMeaning,
      synonyms: intent.synonyms,
      spanLemmas: lang.contentLemmas(intent.span),
      synonymSets: intent.synonyms.map((s) => lang.contentLemmas(s)),
      embedding,
    });
  }
  return specs;
}

export function buildQ3QuerySpecs(
  chunks: readonly Q3Chunk[],
  embeddings: readonly Float32Array[],
  lang: LanguagePack = enLanguagePack,
): readonly RetrievalQuerySpec[] {
  if (chunks.length === 0 || chunks.length !== embeddings.length) return [];
  const specs: RetrievalQuerySpec[] = [];
  for (let i = 0; i < chunks.length; i += 1) {
    const chunk = chunks[i];
    const embedding = embeddings[i];
    if (chunk === undefined || embedding === undefined) continue;
    specs.push({
      queryIndex: i,
      querySpan: chunk.text,
      embeddedText: chunk.text,
      synonyms: [],
      spanLemmas: lang.contentLemmas(chunk.text),
      synonymSets: [],
      embedding,
    });
  }
  return specs;
}

type QueryHit = Readonly<{ cardId: number; score: number }>;

function rankCardsPerQuery(
  cards: readonly RewriteCardCandidate[],
  cardLemmasById: ReadonlyMap<number, ReadonlySet<string>>,
  queries: readonly RetrievalQuerySpec[],
): readonly (readonly QueryHit[])[] {
  return queries.map((q) => {
    const hits: QueryHit[] = [];
    for (const card of cards) {
      const lemmas = cardLemmasById.get(card.id) ?? new Set<string>();
      if (hasLemmaOverlap(lemmas, q.spanLemmas)) continue;
      hits.push({ cardId: card.id, score: cosineSimilarity(card.embedding, q.embedding) });
    }
    hits.sort((a, b) => (b.score !== a.score ? b.score - a.score : a.cardId - b.cardId));
    return hits;
  });
}

function evaluateOneCard(
  card: RewriteCardCandidate,
  cardLemmas: ReadonlySet<string>,
  queries: readonly RetrievalQuerySpec[],
): ScoredCardDetail | undefined {
  let best:
    { score: number; queryIndex: number; querySpan: string; embeddedText: string } | undefined;
  let matchesSynonym = false;
  for (const q of queries) {
    if (hasLemmaOverlap(cardLemmas, q.spanLemmas)) continue;
    const score = cosineSimilarity(card.embedding, q.embedding);
    if (best === undefined || score > best.score) {
      best = {
        score,
        queryIndex: q.queryIndex,
        querySpan: q.querySpan,
        embeddedText: q.embeddedText,
      };
    }
    if (matchesAnySynonym(cardLemmas, q.synonymSets)) matchesSynonym = true;
  }
  if (best === undefined) return undefined;
  return {
    card,
    cardLemmas,
    bestScore: best.score,
    bestQueryIndex: best.queryIndex,
    bestQuerySpan: best.querySpan,
    bestQueryEmbeddedText: best.embeddedText,
    matchesSynonym,
  };
}

function collectRoundRobin(
  perQuery: readonly (readonly QueryHit[])[],
  detailById: ReadonlyMap<number, ScoredCardDetail>,
  seen: Set<number>,
  limit: number,
  minScore: number,
): ScoredCardDetail[] {
  const picked: ScoredCardDetail[] = [];
  const maxDepth = perQuery.reduce((m, list) => Math.max(m, list.length), 0);
  for (let depth = 0; depth < maxDepth && picked.length < limit; depth += 1) {
    for (const list of perQuery) {
      if (picked.length >= limit) break;
      const hit = list[depth];
      if (hit === undefined || hit.score < minScore || seen.has(hit.cardId)) continue;
      const detail = detailById.get(hit.cardId);
      if (detail === undefined) continue;
      seen.add(hit.cardId);
      picked.push(detail);
    }
  }
  return picked;
}

function selectP2Pool(
  scored: readonly ScoredCardDetail[],
  perQuery: readonly (readonly QueryHit[])[],
  maxCandidates: number,
): readonly PoolSelection[] {
  const detailById = new Map(scored.map((d) => [d.card.id, d]));
  const seen = new Set<number>();
  const primary = collectRoundRobin(
    perQuery,
    detailById,
    seen,
    REWRITE_DENSE_TOP_K,
    REWRITE_PRIMARY_MIN_COSINE,
  ).map((detail) => ({ channel: 'dense_top20' as const, detail }));
  const synSlots = maxCandidates - primary.length;
  const synPicked: Array<{ channel: 'synonym_union'; detail: ScoredCardDetail }> = [];
  for (const detail of scored) {
    if (synPicked.length >= synSlots) break;
    if (seen.has(detail.card.id) || !detail.matchesSynonym) continue;
    seen.add(detail.card.id);
    synPicked.push({ channel: 'synonym_union', detail });
  }
  const remHi = maxCandidates - primary.length - synPicked.length;
  const hiOverflow =
    remHi > 0
      ? collectRoundRobin(perQuery, detailById, seen, remHi, REWRITE_PRIMARY_MIN_COSINE).map(
          (detail) => ({ channel: 'dense_fill' as const, detail }),
        )
      : [];
  const remLo = maxCandidates - primary.length - synPicked.length - hiOverflow.length;
  const loOverflow =
    remLo > 0
      ? collectRoundRobin(perQuery, detailById, seen, remLo, -Infinity).map((detail) => ({
          channel: 'dense_fill' as const,
          detail,
        }))
      : [];
  return [...primary, ...synPicked, ...hiOverflow, ...loOverflow].map((item, idx) => ({
    rank: idx + 1,
    channel: item.channel,
    detail: item.detail,
  }));
}

export function evaluateRetrieval(
  mode: RewriteRetrievalMode,
  cards: readonly RewriteCardCandidate[],
  queries: readonly RetrievalQuerySpec[],
  lang: LanguagePack = enLanguagePack,
  limits: RewriteLimits = DEFAULT_REWRITE_LIMITS,
): EvaluatedRetrieval {
  const activeCards = cards.filter((card) => card.kind === REWRITE_CARD_KIND);
  if (activeCards.length === 0 || queries.length === 0 || mode === 'empty_bank') {
    return {
      limits,
      mode: activeCards.length === 0 ? 'empty_bank' : mode,
      bank: activeCards,
      queries,
      scored: [],
      pool: [],
      poolByCardId: new Map(),
      candidates: [],
    };
  }
  const cardLemmasById = new Map(activeCards.map((c) => [c.id, lang.contentLemmas(c.expression)]));
  const scored: ScoredCardDetail[] = [];
  for (const card of activeCards) {
    const lemmas = cardLemmasById.get(card.id) ?? new Set<string>();
    const detail = evaluateOneCard(card, lemmas, queries);
    if (detail !== undefined) scored.push(detail);
  }
  scored.sort((a, b) =>
    b.bestScore !== a.bestScore ? b.bestScore - a.bestScore : a.card.id - b.card.id,
  );
  const floor = limits.rewriteMinSimilarity;
  const eligible = floor === null ? scored : scored.filter((d) => d.bestScore >= floor / 100);
  const pool: readonly PoolSelection[] =
    mode === 'q3_sliding_window'
      ? eligible.slice(0, REWRITE_DENSE_TOP_K).map((detail, idx) => ({
          rank: idx + 1,
          channel: 'q3_dense_top20',
          detail,
        }))
      : selectP2Pool(
          eligible,
          rankCardsPerQuery(
            eligible.map((d) => d.card),
            cardLemmasById,
            queries,
          ),
          limits.rewriteMaxCandidates,
        );
  const poolByCardId = new Map(pool.map((item) => [item.detail.card.id, item]));
  const candidates = pool.map(({ detail: { card } }) => ({
    id: card.id,
    kind: card.kind,
    expression: card.expression,
    meaning: card.meaning,
  }));
  return { limits, mode, bank: activeCards, queries, scored, pool, poolByCardId, candidates };
}

function buildSingleQueryTrace(
  q: RetrievalQuerySpec,
  cards: readonly RewriteCardCandidate[],
  poolByCardId: ReadonlyMap<number, PoolSelection>,
  lang: LanguagePack,
): RewriteQueryTrace {
  let excludedByOverlapCount = 0;
  const hits: Array<{ card: RewriteCardCandidate; score: number; matchesSynonym: boolean }> = [];
  for (const card of cards) {
    const lemmas = lang.contentLemmas(card.expression);
    if (hasLemmaOverlap(lemmas, q.spanLemmas)) {
      excludedByOverlapCount += 1;
      continue;
    }
    const score = cosineSimilarity(card.embedding, q.embedding);
    const matchesSynonym = matchesAnySynonym(lemmas, q.synonymSets);
    hits.push({ card, score, matchesSynonym });
  }
  hits.sort((a, b) => (b.score !== a.score ? b.score - a.score : a.card.id - b.card.id));
  const topMatches: RewriteScoredCandidateTrace[] = hits.slice(0, PER_QUERY_TOP_K).map((h) => {
    const inPool = poolByCardId.get(h.card.id);
    return {
      id: h.card.id,
      kind: h.card.kind,
      expression: h.card.expression,
      meaning: h.card.meaning,
      score: roundScore(h.score),
      matchesSynonym: h.matchesSynonym,
      selectedInFinalPool: inPool !== undefined,
      finalPoolRank: inPool !== undefined ? inPool.rank : null,
    };
  });
  return {
    queryIndex: q.queryIndex,
    querySpan: q.querySpan,
    embeddedText: q.embeddedText,
    synonyms: q.synonyms,
    excludedByOverlapCount,
    topMatches,
  };
}

export function buildRetrievalTrace(
  evaluated: EvaluatedRetrieval,
  latencyMs: number,
  lang: LanguagePack = enLanguagePack,
): RewriteRetrievalTrace {
  const cards = evaluated.bank;
  const perQueryTopMatches = evaluated.queries
    .slice(0, MAX_TRACED_QUERIES)
    .map((q) => buildSingleQueryTrace(q, cards, evaluated.poolByCardId, lang));
  const candidates: RewritePoolCandidateTrace[] = evaluated.pool.map((p) => ({
    rank: p.rank,
    channel: p.channel,
    id: p.detail.card.id,
    kind: p.detail.card.kind,
    expression: p.detail.card.expression,
    meaning: p.detail.card.meaning,
    bestScore: roundScore(p.detail.bestScore),
    bestQueryIndex: p.detail.bestQueryIndex,
    bestQuerySpan: p.detail.bestQuerySpan,
    matchesSynonym: p.detail.matchesSynonym,
    cardLemmas: [...p.detail.cardLemmas],
  }));
  return {
    limits: evaluated.limits,
    mode: evaluated.mode,
    bankSize: cards.length,
    bankByKind: countBankByKind(cards),
    latencyMs,
    perQueryTopMatches,
    candidates,
  };
}
