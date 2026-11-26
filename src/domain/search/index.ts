import type { CardEntity, CardKind, SrsState, TaxonomyTag } from '../../shared/contracts/cards';

export type TagFilterToken = Readonly<{ domain?: string; field: string }>;
export type ParsedSearchQuery = Readonly<{
  text: string;
  isDue: boolean;
  kind?: CardKind;
  state?: SrsState;
  tags: readonly TagFilterToken[];
}>;
export type VectorCandidate = Readonly<{ id: number; embedding: Float32Array }>;
export type RankedVectorMatch = Readonly<{ id: number; similarity: number }>;
export type RankCosineOptions = Readonly<{
  limit: number;
  minSimilarity?: number;
  excludeId?: number;
}>;

type QueryAcc = {
  tags: TagFilterToken[];
  isDue: boolean;
  kind?: CardKind;
  state?: SrsState;
};

function parseSrsState(value: string): SrsState | undefined {
  const states: Readonly<Record<string, SrsState>> = {
    new: 0,
    learning: 1,
    review: 2,
    relearning: 3,
  };
  return Object.hasOwn(states, value) ? states[value] : undefined;
}

function parseCardKind(value: string): CardKind | undefined {
  const aliases: readonly (readonly [CardKind, readonly string[]])[] = [
    ['useful_expression', ['useful_expression', 'useful', 'expression', 'ue']],
    ['daily_word', ['daily_word', 'daily', 'dw']],
    ['glossary', ['glossary', 'glos']],
    ['ready_version', ['ready_version', 'ready', 'rv']],
  ];
  return aliases.find(([, names]) => names.includes(value))?.[0];
}

function tokenizeQuery(raw: string): string[] {
  const tokens: string[] = [];
  let current = '';
  let inQuotes = false;
  for (const ch of raw) {
    if (ch === '"') inQuotes = !inQuotes;
    if (inQuotes || ch.trim() !== '') {
      current += ch;
    } else if (current !== '') {
      tokens.push(current);
      current = '';
    }
  }
  if (current !== '') tokens.push(current);
  return tokens;
}

function parseTagValue(rawValue: string): TagFilterToken | undefined {
  const unquoted =
    rawValue.startsWith('"') && rawValue.endsWith('"') ? rawValue.slice(1, -1) : rawValue;
  const slash = unquoted.indexOf('/');
  if (slash === -1) {
    const field = unquoted.trim();
    return field === '' ? undefined : { field };
  }
  const domain = unquoted.slice(0, slash).trim();
  const field = unquoted.slice(slash + 1).trim();
  return domain === '' || field === '' ? undefined : { domain, field };
}

function applyOperator(acc: QueryAcc, token: string): boolean {
  const colon = token.indexOf(':');
  if (colon === -1) return false;
  const key = token.slice(0, colon).toLowerCase();
  const value = token.slice(colon + 1);
  if (key === 'is') {
    const lower = value.toLowerCase();
    if (lower === 'due') {
      acc.isDue = true;
      return true;
    }
    const srs = parseSrsState(lower);
    if (srs === undefined) return false;
    acc.state = srs;
    return true;
  }
  if (key === 'type') {
    const kind = parseCardKind(value.toLowerCase());
    if (kind === undefined) return false;
    acc.kind = kind;
    return true;
  }
  const tag = key === 'tag' ? parseTagValue(value) : undefined;
  if (tag === undefined) return false;
  acc.tags.push(tag);
  return true;
}

export function parseSearchQuery(rawQuery: string): ParsedSearchQuery {
  const textParts: string[] = [];
  const acc: QueryAcc = { tags: [], isDue: false };
  for (const token of tokenizeQuery(rawQuery)) {
    if (!applyOperator(acc, token)) textParts.push(token);
  }
  return {
    text: textParts.join(' '),
    isDue: acc.isDue,
    ...(acc.kind !== undefined ? { kind: acc.kind } : {}),
    ...(acc.state !== undefined ? { state: acc.state } : {}),
    tags: acc.tags,
  };
}

function matchesSingleTagFilter(cardTags: readonly TaxonomyTag[], filter: TagFilterToken): boolean {
  const field = filter.field.toLowerCase();
  if (filter.domain !== undefined) {
    const domain = filter.domain.toLowerCase();
    return cardTags.some(
      (tag) => tag.domain.toLowerCase() === domain && tag.field.toLowerCase() === field,
    );
  }
  return cardTags.some(
    (tag) => tag.field.toLowerCase() === field || tag.domain.toLowerCase() === field,
  );
}

export function matchesTagFilters(card: CardEntity, tags: readonly TagFilterToken[]): boolean {
  if (tags.length === 0) return true;
  if (card.kind !== 'glossary') return false;
  return tags.every((filter) => matchesSingleTagFilter(card.tags, filter));
}

export function cosineSimilarity(a: Float32Array, b: Float32Array): number {
  if (a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i += 1) {
    const ai = a[i] ?? 0;
    const bi = b[i] ?? 0;
    dot += ai * bi;
    normA += ai * ai;
    normB += bi * bi;
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / Math.sqrt(normA * normB);
}

export function distanceToMinCosine(distance: number): number {
  return Math.max(-1, Math.min(1, 1 - distance / 2));
}

export function rankByCosine(
  query: Float32Array,
  candidates: readonly VectorCandidate[],
  options: RankCosineOptions,
): readonly RankedVectorMatch[] {
  if (options.limit <= 0) return [];
  const matches: RankedVectorMatch[] = [];
  for (const candidate of candidates) {
    if (candidate.id === options.excludeId) continue;
    const similarity = cosineSimilarity(query, candidate.embedding);
    if (options.minSimilarity !== undefined && similarity < options.minSimilarity) continue;
    matches.push({ id: candidate.id, similarity });
  }
  matches.sort((a, b) =>
    b.similarity !== a.similarity ? b.similarity - a.similarity : a.id - b.id,
  );
  return matches.slice(0, options.limit);
}
