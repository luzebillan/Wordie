import type {
  CardEntity,
  CardKind,
  LibraryQueryInput,
  LibrarySort,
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
export const LIBRARY_SORT_OPTIONS: ReadonlyArray<readonly [LibrarySort, string]> = [
  ['newest', 'Newest first'],
  ['oldest', 'Oldest first'],
  ['expression_asc', 'Expression (A–Z)'],
  ['due_soonest', 'Due soonest'],
  ['used_most', 'Used Most'],
];
export const DEFAULT_LIBRARY_SORT: LibrarySort = 'newest';
export const EMPTY_STAGE_COUNTS: Readonly<Record<SrsState, number>> = { 0: 0, 1: 0, 2: 0, 3: 0 };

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

export function buildLibraryQueryInput(
  filter: LibraryFilterState,
  sort: LibrarySort,
  offset: number,
  limit: number,
): LibraryQueryInput {
  const trimmed = filter.query.trim();
  return {
    ...(trimmed.length > 0 ? { query: trimmed } : {}),
    ...(filter.dueOnly ? { dueOnly: true } : {}),
    ...(filter.kind !== 'all' ? { kind: filter.kind } : {}),
    ...(filter.state !== 'all' ? { state: filter.state } : {}),
    ...(filter.domain !== null ? { domain: filter.domain } : {}),
    ...(filter.field !== null ? { field: filter.field } : {}),
    ...(filter.style !== 'all' ? { style: filter.style } : {}),
    ...(filter.syntacticCategory !== 'all' ? { syntacticCategory: filter.syntacticCategory } : {}),
    ...(filter.withImageOnly ? { withImageOnly: true } : {}),
    sort,
    offset,
    limit,
  };
}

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
