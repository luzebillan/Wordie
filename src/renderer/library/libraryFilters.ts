import type { CardEntity, CardKind, SrsState, TaxonomyTag } from '../../shared/contracts/cards';
import { taxonomyTagKey } from '../components/TaxonomyTagBadge';

export type LibraryFilterState = Readonly<{
  kind: CardKind | 'all';
  state: SrsState | 'all';
  tag: TaxonomyTag | null;
  query: string;
}>;
export const INITIAL_LIBRARY_FILTER: LibraryFilterState = {
  kind: 'all',
  state: 'all',
  tag: null,
  query: '',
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
  f.kind !== 'all' || f.state !== 'all' || f.tag !== null || f.query.trim().length > 0;

function collectSearchableFields(card: CardEntity): readonly string[] {
  if (card.kind === 'useful_expression')
    return [
      card.expression,
      card.definition,
      card.style,
      ...(card.nuance !== undefined ? [card.nuance] : []),
      ...card.examples,
    ];
  if (card.kind === 'daily_word')
    return [
      card.expression,
      ...card.candidates,
      ...(card.promptZh !== undefined ? [card.promptZh] : []),
      ...(card.imageFilename !== undefined ? [card.imageFilename] : []),
    ];
  if (card.kind === 'glossary')
    return [
      card.termCn,
      card.termEn,
      card.defCn,
      card.defEn,
      ...card.tags.map((t) => `${t.domain} / ${t.field}`),
    ];
  return [card.sourceZh, card.syntacticCategory, ...card.translationsEn];
}

function matchesNonStateFilters(card: CardEntity, filter: LibraryFilterState): boolean {
  if (filter.kind !== 'all' && card.kind !== filter.kind) return false;
  if (filter.tag !== null) {
    if (card.kind !== 'glossary') return false;
    const key = taxonomyTagKey(filter.tag);
    if (!card.tags.some((t) => taxonomyTagKey(t) === key)) return false;
  }
  const needle = filter.query.trim().toLowerCase();
  return needle.length === 0
    ? true
    : collectSearchableFields(card).some((val) => val.toLowerCase().includes(needle));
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
