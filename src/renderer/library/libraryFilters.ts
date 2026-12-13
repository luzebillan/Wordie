import type {
  CardEntity,
  CardKind,
  RegisterStyle,
  SrsState,
  SyntacticCategory,
} from '../../shared/contracts/cards';

export type LibraryFilterState = Readonly<{
  kind: CardKind | 'all';
  state: SrsState | 'all';
  domain: string | null;
  field: string | null;
  style: RegisterStyle | 'all';
  syntacticCategory: SyntacticCategory | 'all';
  withImageOnly: boolean;
  query: string;
  dueOnly: boolean;
}>;
export const INITIAL_LIBRARY_FILTER: LibraryFilterState = {
  kind: 'all',
  state: 'all',
  domain: null,
  field: null,
  style: 'all',
  syntacticCategory: 'all',
  withImageOnly: false,
  query: '',
  dueOnly: false,
};
export const CARD_KIND_OPTIONS: ReadonlyArray<readonly [CardKind, string]> = [
  ['useful_expression', 'Useful Expressions'],
  ['daily_word', 'Daily Words'],
  ['glossary', 'Glossary'],
  ['ready_version', 'Ready Versions'],
];
export const CARD_KIND_LABELS: Readonly<Record<CardKind, string>> = {
  useful_expression: 'Useful Expression',
  daily_word: 'Daily Word',
  glossary: 'Glossary',
  ready_version: 'Ready Version',
};
export const SRS_STAGES: readonly SrsState[] = [0, 1, 2, 3];
export const SRS_STATE_LABELS: Readonly<Record<SrsState, string>> = {
  0: 'New',
  1: 'Learning',
  2: 'Review',
  3: 'Relearning',
};

export const hasActiveFilters = (f: LibraryFilterState): boolean =>
  f.kind !== 'all' ||
  f.state !== 'all' ||
  f.domain !== null ||
  f.field !== null ||
  f.style !== 'all' ||
  f.syntacticCategory !== 'all' ||
  f.withImageOnly ||
  f.dueOnly ||
  f.query.trim().length > 0;

export function applyKindChange(
  filter: LibraryFilterState,
  kind: CardKind | 'all',
): LibraryFilterState {
  const keepTaxonomy = kind === 'all' || kind === 'glossary';
  return {
    ...filter,
    kind,
    domain: keepTaxonomy ? filter.domain : null,
    field: keepTaxonomy ? filter.field : null,
    style: kind === 'useful_expression' ? filter.style : 'all',
    syntacticCategory: kind === 'ready_version' ? filter.syntacticCategory : 'all',
    withImageOnly: kind === 'daily_word' ? filter.withImageOnly : false,
  };
}

export function buildLibrarySearchQuery(filter: LibraryFilterState): string {
  const trimmed = filter.query.trim();
  if (!filter.dueOnly) return trimmed;
  if (trimmed.length === 0) return 'is:due';
  const hasDue = trimmed.split(/\s+/).some((tok) => tok.toLowerCase() === 'is:due');
  return hasDue ? trimmed : `${trimmed} is:due`;
}

function matchesTaxonomyFilter(card: CardEntity, filter: LibraryFilterState): boolean {
  if (filter.domain === null) return true;
  if (card.kind !== 'glossary') return false;
  return card.tags.some(
    (t) => t.domain === filter.domain && (filter.field === null || t.field === filter.field),
  );
}

function matchesKindSubFilter(card: CardEntity, filter: LibraryFilterState): boolean {
  if (filter.style !== 'all') {
    return card.kind === 'useful_expression' && card.style === filter.style;
  }
  if (filter.syntacticCategory !== 'all') {
    return card.kind === 'ready_version' && card.syntacticCategory === filter.syntacticCategory;
  }
  if (filter.withImageOnly) {
    return card.kind === 'daily_word' && card.imageFilename !== undefined;
  }
  return true;
}

function matchesNonStateFilters(card: CardEntity, filter: LibraryFilterState): boolean {
  if (filter.kind !== 'all' && card.kind !== filter.kind) return false;
  return matchesTaxonomyFilter(card, filter) && matchesKindSubFilter(card, filter);
}

export function computeStageCounts(
  cards: readonly CardEntity[],
  filter: LibraryFilterState,
): Readonly<Record<SrsState, number>> {
  const counts: Record<SrsState, number> = { 0: 0, 1: 0, 2: 0, 3: 0 };
  for (const card of cards) {
    if (matchesNonStateFilters(card, filter)) counts[card.state] += 1;
  }
  return counts;
}

export const filterLibraryCards = (
  cards: readonly CardEntity[],
  filter: LibraryFilterState,
): readonly CardEntity[] =>
  cards.filter(
    (card) =>
      matchesNonStateFilters(card, filter) &&
      (filter.state === 'all' || card.state === filter.state),
  );

export function summarizeCardSecondary(card: CardEntity): string {
  if (card.kind === 'useful_expression') return `${card.style} · ${card.definition}`;
  if (card.kind === 'daily_word')
    return (
      card.promptZh ??
      (card.imageFilename !== undefined ? `Image: ${card.imageFilename}` : card.meaning)
    );
  if (card.kind === 'glossary') return `${card.termCn} — ${card.defEn}`;
  return `${card.syntacticCategory} · ${card.sourceZh}`;
}

export function toNonEmptyIds(ids: readonly number[]): readonly [number, ...number[]] | null {
  const [first, ...rest] = ids;
  return first === undefined ? null : [first, ...rest];
}
