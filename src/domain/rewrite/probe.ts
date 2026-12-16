import type {
  ProbeRewriteCardResponse,
  RewriteProbedCardFate,
  RewriteProbedCardItem,
  RewriteRawEditInput,
  RewriteRejectionReason,
  RewriteValidatorDecision,
} from '../../shared/contracts/rewrite-trace';
import { enLanguagePack } from '../../text/lang/en';
import type { LanguagePack } from '../../text/lang/types';
import { hasLemmaOverlap, type RewriteCardCandidate } from './retrieval';
import {
  matchesSynonymPhrase,
  type EvaluatedRetrieval,
  type RetrievalQuerySpec,
  type ScoredCardDetail,
} from './trace';
import { tracePassBValidation } from './validate';

const MAX_PROBED_CARDS = 8;
const roundScore = (n: number): number => Number(n.toFixed(4));

type ProbeRetrievalInput = Readonly<{
  query: string;
  correctedDraft: string;
  evaluated: EvaluatedRetrieval;
  rawPassBEdits: readonly RewriteRawEditInput[];
}>;

function parsePositiveCardId(trimmed: string): number | null {
  const raw = trimmed.startsWith('#') ? trimmed.slice(1).trim() : trimmed;
  if (raw.length === 0) return null;
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i);
    if (code < 48 || code > 57) return null;
  }
  const parsed = Number(raw);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

function matchTier(card: RewriteCardCandidate, targetId: number | null, needle: string): number {
  if (targetId !== null && card.id === targetId) return 0;
  const exprLow = card.expression.toLowerCase();
  if (exprLow.trim() === needle) return 1;
  if (exprLow.includes(needle)) return 2;
  if (card.meaning.toLowerCase().includes(needle)) return 3;
  return -1;
}

function findMatchingBankCards(
  cards: readonly RewriteCardCandidate[],
  rawQuery: string,
): { totalMatched: number; matched: readonly RewriteCardCandidate[] } {
  const trimmed = rawQuery.trim();
  if (trimmed.length === 0) return { totalMatched: 0, matched: [] };
  const targetId = parsePositiveCardId(trimmed);
  const needle = trimmed.toLowerCase();
  const hits: Array<{ tier: number; card: RewriteCardCandidate }> = [];
  for (const card of cards) {
    const tier = matchTier(card, targetId, needle);
    if (tier >= 0) hits.push({ tier, card });
  }
  hits.sort((a, b) => (a.tier !== b.tier ? a.tier - b.tier : a.card.id - b.card.id));
  return {
    totalMatched: hits.length,
    matched: hits.slice(0, MAX_PROBED_CARDS).map((h) => h.card),
  };
}

function collectQueryDiagnostics(
  cardLemmas: ReadonlySet<string>,
  queries: readonly RetrievalQuerySpec[],
  lang: LanguagePack,
): { excludedQuerySpans: readonly string[]; matchedSynonyms: readonly string[] } {
  const excluded: string[] = [];
  const synonyms = new Set<string>();
  for (const q of queries) {
    if (hasLemmaOverlap(cardLemmas, q.spanLemmas)) {
      excluded.push(q.querySpan);
      continue;
    }
    for (const syn of q.synonyms) {
      if (matchesSynonymPhrase(cardLemmas, lang.contentLemmas(syn))) synonyms.add(syn);
    }
  }
  return { excludedQuerySpans: excluded, matchedSynonyms: [...synonyms] };
}

function resolveCardFate(
  inFinalPool: boolean,
  detail: ScoredCardDetail | undefined,
  evaluated: EvaluatedRetrieval,
  decisions: readonly RewriteValidatorDecision[],
): { fate: RewriteProbedCardFate; reason?: RewriteRejectionReason } {
  if (decisions.some((d) => d.accepted)) return { fate: 'accepted' };
  const rejected = decisions.find((d) => d.rejectionReason !== undefined);
  if (rejected?.rejectionReason !== undefined) {
    return { fate: 'rejected_by_validator', reason: rejected.rejectionReason };
  }
  if (inFinalPool) return { fate: 'not_selected_by_pass_b' };
  if (detail === undefined) return { fate: 'excluded_by_lemma_overlap' };
  const floor = evaluated.limits.rewriteMinSimilarity;
  if (floor !== null && detail.bestScore < floor / 100) return { fate: 'below_similarity_floor' };
  if (evaluated.mode === 'p2_union_synonyms' && detail.matchesSynonym)
    return { fate: 'synonym_overflow_cutoff' };
  return { fate: 'below_retrieval_cutoff' };
}

function buildProbedItem(
  card: RewriteCardCandidate,
  evaluated: EvaluatedRetrieval,
  rankByCardId: ReadonlyMap<number, { rank: number; detail: ScoredCardDetail }>,
  decisionsByCardId: ReadonlyMap<number, readonly RewriteValidatorDecision[]>,
  lang: LanguagePack,
): RewriteProbedCardItem {
  const cardLemmasSet = lang.contentLemmas(card.expression);
  const ranked = rankByCardId.get(card.id);
  const poolEntry = evaluated.poolByCardId.get(card.id);
  const cardDecisions = decisionsByCardId.get(card.id) ?? [];
  const { excludedQuerySpans, matchedSynonyms } = collectQueryDiagnostics(
    cardLemmasSet,
    evaluated.queries,
    lang,
  );
  const { fate, reason } = resolveCardFate(
    poolEntry !== undefined,
    ranked?.detail,
    evaluated,
    cardDecisions,
  );
  return {
    id: card.id,
    kind: card.kind,
    expression: card.expression,
    meaning: card.meaning,
    cardLemmas: [...cardLemmasSet],
    fate,
    globalEligibleRank: ranked !== undefined ? ranked.rank : null,
    totalEligibleCards: evaluated.scored.length,
    finalPoolRank: poolEntry !== undefined ? poolEntry.rank : null,
    channel: poolEntry !== undefined ? poolEntry.channel : null,
    bestScore: ranked !== undefined ? roundScore(ranked.detail.bestScore) : null,
    bestQuerySpan: ranked !== undefined ? ranked.detail.bestQuerySpan : null,
    bestQueryEmbeddedText: ranked !== undefined ? ranked.detail.bestQueryEmbeddedText : null,
    matchesSynonym: ranked !== undefined ? ranked.detail.matchesSynonym : false,
    matchedSynonyms,
    excludedQuerySpans,
    ...(reason !== undefined ? { validatorRejectionReason: reason } : {}),
  };
}

export function probeCardsInRetrieval(
  input: ProbeRetrievalInput,
  lang: LanguagePack = enLanguagePack,
): ProbeRewriteCardResponse {
  const cards = input.evaluated.bank;
  if (cards.length === 0) {
    return { mode: 'empty_bank', bankSize: 0, totalMatchedInBank: 0, items: [] };
  }
  const { totalMatched, matched } = findMatchingBankCards(cards, input.query);
  if (matched.length === 0) {
    return {
      mode: input.evaluated.mode,
      bankSize: cards.length,
      totalMatchedInBank: 0,
      items: [],
    };
  }
  const rankByCardId = new Map(
    input.evaluated.scored.map((detail, idx) => [detail.card.id, { rank: idx + 1, detail }]),
  );
  const validation = tracePassBValidation(
    input.correctedDraft,
    input.rawPassBEdits,
    input.evaluated.candidates,
    lang,
  );
  const decisionsByCardId = new Map<number, RewriteValidatorDecision[]>();
  for (const decision of validation.validationTrace.decisions) {
    const existing = decisionsByCardId.get(decision.edit.cardId);
    if (existing !== undefined) existing.push(decision);
    else decisionsByCardId.set(decision.edit.cardId, [decision]);
  }
  const items = matched.map((card) =>
    buildProbedItem(card, input.evaluated, rankByCardId, decisionsByCardId, lang),
  );
  return {
    mode: input.evaluated.mode,
    bankSize: cards.length,
    totalMatchedInBank: totalMatched,
    items,
  };
}
