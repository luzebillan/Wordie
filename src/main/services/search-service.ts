import {
  distanceToMinCosine,
  matchesTagFilters,
  parseSearchQuery,
  rankByCosine,
  type ParsedSearchQuery,
} from '../../domain/search';
import type { CardEntity, CardKind } from '../../shared/contracts/cards';
import { err, ok, type DegradedReason, type Result } from '../../shared/contracts/result';
import type { DbHandle } from '../boundary/db/connection';
import {
  getRandomCards as getRandomCardsRepo,
  listCardEmbeddings,
  listCards,
  searchCardsFts,
  type CardFilter,
} from '../boundary/db/repos/cards-repo';
import { getSetting } from '../boundary/db/repos/settings-repo';
import { embedTextOrDegrade, type EmbedderOptions } from '../boundary/embedder';

export const DEFAULT_SIMILAR_LIMIT = 10;
export const DEFAULT_SEMANTIC_MATCH_DISTANCE = 1.4;

export type SearchCardsInput = Readonly<{ query: string; limit?: number }>;
export type FindSimilarCardsInput = Readonly<{ text: string; limit?: number; excludeId?: number }>;
export type SimilarCardMatch = Readonly<{ card: CardEntity; similarity: number }>;
export type GetRandomCardsInput = Readonly<{ limit: number; kind?: CardKind }>;
export type EmbedQueryFn = (text: string) => Promise<Result<Float32Array | null>>;
export type SearchServiceOptions = Readonly<{
  nowIso?: string;
  embedder?: EmbedderOptions;
  embedQuery?: EmbedQueryFn;
}>;

const isPositiveInt = (value: number): boolean => Number.isInteger(value) && value >= 1;

const validationError = (path: string, message: string): Result<never> =>
  err({ code: 'VALIDATION_ERROR', issues: [{ path, message }], message });

const validateOptPosInt = (value: number | undefined, path: string): Result<undefined> =>
  value === undefined || isPositiveInt(value)
    ? ok(undefined)
    : validationError(path, `${path} must be a positive integer`);

const isEmptyQuery = (p: ParsedSearchQuery): boolean =>
  p.text.length === 0 &&
  !p.isDue &&
  p.kind === undefined &&
  p.state === undefined &&
  p.tags.length === 0;

function buildCardFilter(
  p: ParsedSearchQuery,
  limit: number | undefined,
  nowIso?: string,
): CardFilter {
  const dueBeforeIso = p.isDue ? (nowIso ?? new Date().toISOString()) : undefined;
  return {
    ...(p.kind !== undefined ? { kind: p.kind } : {}),
    ...(p.state !== undefined ? { state: p.state } : {}),
    ...(dueBeforeIso !== undefined ? { dueBeforeIso } : {}),
    ...(p.tags.length === 0 && limit !== undefined ? { limit } : {}),
  };
}

async function loadSemanticMatchDistance(db: DbHandle): Promise<Result<number>> {
  const res = await getSetting(db, 'semanticMatchDistance');
  if (!res.ok) return res;
  const raw = res.value;
  if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0.1 && raw <= 2.0) {
    return ok(raw);
  }
  return ok(DEFAULT_SEMANTIC_MATCH_DISTANCE);
}

async function fallbackSimilarFts(
  db: DbHandle,
  query: string,
  limit: number,
  excludeId: number | undefined,
  degraded: readonly DegradedReason[],
): Promise<Result<readonly SimilarCardMatch[]>> {
  const ftsRes = await searchCardsFts(db, { query });
  if (!ftsRes.ok) return ftsRes;
  const filtered =
    excludeId === undefined ? ftsRes.value : ftsRes.value.filter((card) => card.id !== excludeId);
  return ok(
    filtered.slice(0, limit).map((card) => ({ card, similarity: 0 })),
    degraded,
  );
}

async function rankSimilarByVector(
  db: DbHandle,
  queryVector: Float32Array,
  limit: number,
  excludeId: number | undefined,
  degraded: readonly DegradedReason[] | undefined,
): Promise<Result<readonly SimilarCardMatch[]>> {
  const distanceRes = await loadSemanticMatchDistance(db);
  if (!distanceRes.ok) return distanceRes;
  const embRes = await listCardEmbeddings(db);
  if (!embRes.ok) return embRes;
  const ranked = rankByCosine(queryVector, embRes.value, {
    limit,
    minSimilarity: distanceToMinCosine(distanceRes.value),
    ...(excludeId !== undefined ? { excludeId } : {}),
  });
  if (ranked.length === 0) return ok([], degraded);
  const cardsRes = await listCards(db, { ids: ranked.map((match) => match.id) });
  if (!cardsRes.ok) return cardsRes;
  const byId = new Map(cardsRes.value.map((card) => [card.id, card]));
  const matches: SimilarCardMatch[] = [];
  for (const match of ranked) {
    const card = byId.get(match.id);
    if (card !== undefined) matches.push({ card, similarity: match.similarity });
  }
  return ok(matches, degraded);
}

export async function searchCards(
  db: DbHandle,
  input: SearchCardsInput,
  options?: SearchServiceOptions,
): Promise<Result<readonly CardEntity[]>> {
  const limitCheck = validateOptPosInt(input.limit, 'limit');
  if (!limitCheck.ok) return limitCheck;
  const parsed = parseSearchQuery(input.query);
  if (isEmptyQuery(parsed)) return ok([]);
  const filter = buildCardFilter(parsed, input.limit, options?.nowIso);
  const res =
    parsed.text.length > 0
      ? await searchCardsFts(db, { ...filter, query: parsed.text })
      : await listCards(db, filter);
  if (!res.ok || parsed.tags.length === 0) return res;
  const filtered = res.value.filter((card) => matchesTagFilters(card, parsed.tags));
  return ok(input.limit !== undefined ? filtered.slice(0, input.limit) : filtered);
}

export async function findSimilarCards(
  db: DbHandle,
  input: FindSimilarCardsInput,
  options?: SearchServiceOptions,
): Promise<Result<readonly SimilarCardMatch[]>> {
  const limitCheck = validateOptPosInt(input.limit, 'limit');
  if (!limitCheck.ok) return limitCheck;
  const excludeCheck = validateOptPosInt(input.excludeId, 'excludeId');
  if (!excludeCheck.ok) return excludeCheck;
  const trimmed = input.text.trim();
  if (trimmed.length === 0) return ok([]);
  const limit = input.limit ?? DEFAULT_SIMILAR_LIMIT;
  const embedQuery: EmbedQueryFn =
    options?.embedQuery ?? ((text) => embedTextOrDegrade(text, options?.embedder));
  const embedRes = await embedQuery(trimmed);
  if (!embedRes.ok) return embedRes;
  if (embedRes.value === null) {
    const degraded: readonly DegradedReason[] =
      embedRes.degraded !== undefined && embedRes.degraded.length > 0
        ? embedRes.degraded
        : ['embedder_unavailable'];
    return fallbackSimilarFts(db, trimmed, limit, input.excludeId, degraded);
  }
  return rankSimilarByVector(db, embedRes.value, limit, input.excludeId, embedRes.degraded);
}

export async function getRandomCards(
  db: DbHandle,
  input: GetRandomCardsInput,
): Promise<Result<readonly CardEntity[]>> {
  if (!isPositiveInt(input.limit)) {
    return validationError('limit', 'limit must be a positive integer');
  }
  return getRandomCardsRepo(db, input.limit, input.kind);
}
