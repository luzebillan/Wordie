import { matchesTagFilters, parseSearchQuery } from '../../src/domain/search';
import type {
  CardEntity,
  LibraryQueryInput,
  LibraryQueryResult,
  LibrarySort,
  SrsState,
} from '../../src/shared/contracts/cards';

function matchesTaxonomy(card: CardEntity, req: LibraryQueryInput): boolean {
  if (req.domain === undefined) return true;
  if (card.kind !== 'glossary') return false;
  return card.tags.some(
    (t) => t.domain === req.domain && (req.field === undefined || t.field === req.field),
  );
}

function matchesSubFilters(card: CardEntity, req: LibraryQueryInput): boolean {
  if (req.style !== undefined && (card.kind !== 'useful_expression' || card.style !== req.style)) {
    return false;
  }
  if (
    req.syntacticCategory !== undefined &&
    (card.kind !== 'ready_version' || card.syntacticCategory !== req.syntacticCategory)
  ) {
    return false;
  }
  if (
    req.withImageOnly === true &&
    (card.kind !== 'daily_word' || card.imageFilename === undefined)
  ) {
    return false;
  }
  return matchesTaxonomy(card, req);
}

function compareCards(a: CardEntity, b: CardEntity, sort: LibrarySort): number {
  if (sort === 'oldest') {
    return a.createdAt !== b.createdAt ? a.createdAt.localeCompare(b.createdAt) : a.id - b.id;
  }
  if (sort === 'expression_asc') {
    const cmp = a.expression.toLowerCase().localeCompare(b.expression.toLowerCase());
    return cmp !== 0 ? cmp : a.id - b.id;
  }
  if (sort === 'due_soonest') {
    return a.nextReviewDate !== b.nextReviewDate
      ? a.nextReviewDate.localeCompare(b.nextReviewDate)
      : b.id - a.id;
  }
  if (sort === 'used_most') {
    return a.useCount !== b.useCount ? b.useCount - a.useCount : b.id - a.id;
  }
  return a.createdAt !== b.createdAt ? b.createdAt.localeCompare(a.createdAt) : b.id - a.id;
}

export function mockQueryLibraryCards(
  cards: readonly CardEntity[],
  rawReq: LibraryQueryInput | undefined,
  nowIso: string,
): LibraryQueryResult {
  const req = rawReq ?? {};
  const parsed = parseSearchQuery(req.query ?? '');
  const emptyStages: Record<SrsState, number> = { 0: 0, 1: 0, 2: 0, 3: 0 };
  if (req.kind !== undefined && parsed.kind !== undefined && req.kind !== parsed.kind) {
    return { items: [], totalFiltered: 0, hasMore: false, stageCounts: emptyStages };
  }
  const kind = req.kind ?? parsed.kind;
  const dueOnly = req.dueOnly === true || parsed.isDue;
  const needle = parsed.text.toLowerCase();
  const baseMatched = cards.filter((c) => {
    if (kind !== undefined && c.kind !== kind) return false;
    if (parsed.state !== undefined && c.state !== parsed.state) return false;
    if (dueOnly && c.nextReviewDate > nowIso) return false;
    if (!matchesSubFilters(c, req)) return false;
    if (!matchesTagFilters(c, parsed.tags)) return false;
    return needle === '' || `${c.expression}\0${c.meaning}`.toLowerCase().includes(needle);
  });
  const stageCounts: Record<SrsState, number> = { 0: 0, 1: 0, 2: 0, 3: 0 };
  for (const c of baseMatched) stageCounts[c.state] += 1;
  const filtered =
    req.state !== undefined ? baseMatched.filter((c) => c.state === req.state) : baseMatched;
  const sorted = [...filtered].sort((a, b) => compareCards(a, b, req.sort ?? 'newest'));
  const offset = req.offset ?? 0;
  const limit = req.limit ?? 60;
  const items = sorted.slice(offset, offset + limit);
  return {
    items,
    totalFiltered: sorted.length,
    hasMore: offset + items.length < sorted.length,
    stageCounts,
  };
}
