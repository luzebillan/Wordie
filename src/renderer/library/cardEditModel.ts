import { validateCreateCardInput, type NormalizedCardDraft } from '../../domain/cards';
import type {
  CardEntity,
  CreateCardInput,
  LanguagePair,
  RegisterStyle,
  SyntacticCategory,
  TaxonomyTag,
  UpdateCardInput,
} from '../../shared/contracts/cards';
import type { DomainError } from '../../shared/contracts/errors';
import { ok, type Result } from '../../shared/contracts/result';

export type IndexedEntry = Readonly<{ id: number; value: string }>;
type Base = Readonly<{ languagePair: LanguagePair }>;
export type CardEditDraft =
  | (Base &
      Readonly<{
        kind: 'useful_expression';
        expression: string;
        definition: string;
        nuance: string;
        examplesText: string;
        style: RegisterStyle;
      }>)
  | (Base &
      Readonly<{
        kind: 'daily_word';
        promptZh: string;
        candidates: readonly IndexedEntry[];
        imageFilename: string;
      }>)
  | (Base &
      Readonly<{
        kind: 'glossary';
        termCn: string;
        termEn: string;
        defCn: string;
        defEn: string;
        tags: readonly TaxonomyTag[];
      }>)
  | (Base &
      Readonly<{
        kind: 'ready_version';
        sourceZh: string;
        translationsEn: readonly IndexedEntry[];
        syntacticCategory: SyntacticCategory;
      }>);

export const REGISTER_STYLES: readonly RegisterStyle[] = [
  'General',
  'Formal',
  'Informal',
  'Academic',
  'Spoken',
  'Written',
];
export const SYNTACTIC_CATEGORIES: readonly SyntacticCategory[] = [
  'Noun Phrase',
  'Verb Phrase',
  'Adjective Phrase',
  'Sentence',
];
export const LANGUAGE_PAIRS: readonly LanguagePair[] = ['zh-en'];

export const parseRegisterStyle = (raw: string): RegisterStyle | null =>
  REGISTER_STYLES.find((s) => s === raw) ?? null;
export const parseSyntacticCategory = (raw: string): SyntacticCategory | null =>
  SYNTACTIC_CATEGORIES.find((c) => c === raw) ?? null;
export const parseLanguagePair = (raw: string): LanguagePair | null =>
  LANGUAGE_PAIRS.find((p) => p === raw) ?? null;

const toEntries = (values: readonly string[]): readonly IndexedEntry[] =>
  values.map((value, i) => ({ id: i + 1, value }));
const cleanEntries = (entries: readonly IndexedEntry[]): readonly string[] =>
  entries.map((e) => e.value.trim()).filter((v) => v.length > 0);

export function createEditDraft(card: CardEntity): CardEditDraft {
  if (card.kind === 'useful_expression') {
    const { kind, languagePair, expression, definition, style } = card;
    return {
      kind,
      languagePair,
      expression,
      definition,
      nuance: card.nuance ?? '',
      examplesText: card.examples.join('\n'),
      style,
    };
  }
  if (card.kind === 'daily_word') {
    return {
      kind: card.kind,
      languagePair: card.languagePair,
      promptZh: card.promptZh ?? '',
      candidates: toEntries(card.candidates),
      imageFilename: card.imageFilename ?? '',
    };
  }
  if (card.kind === 'glossary') {
    const { kind, languagePair, termCn, termEn, defCn, defEn, tags } = card;
    return { kind, languagePair, termCn, termEn, defCn, defEn, tags: [...tags] };
  }
  return {
    kind: card.kind,
    languagePair: card.languagePair,
    sourceZh: card.sourceZh,
    translationsEn: toEntries(card.translationsEn),
    syntacticCategory: card.syntacticCategory,
  };
}

export const initialEntryNextId = (draft: CardEditDraft): number =>
  draft.kind === 'daily_word'
    ? draft.candidates.length + 1
    : draft.kind === 'ready_version'
      ? draft.translationsEn.length + 1
      : 1;

function toRawCardInput(draft: CardEditDraft): Readonly<Record<string, unknown>> {
  if (draft.kind === 'useful_expression') {
    const { kind, languagePair, expression, definition, nuance, style } = draft;
    const examples = draft.examplesText
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.length > 0);
    return { kind, languagePair, expression, definition, nuance, examples, style };
  }
  if (draft.kind === 'daily_word') {
    const imageFilename = draft.imageFilename.trim();
    return {
      kind: draft.kind,
      languagePair: draft.languagePair,
      promptZh: draft.promptZh,
      candidates: cleanEntries(draft.candidates),
      ...(imageFilename.length > 0 ? { imageFilename } : {}),
    };
  }
  if (draft.kind === 'glossary') return draft;
  return {
    kind: draft.kind,
    languagePair: draft.languagePair,
    sourceZh: draft.sourceZh,
    translationsEn: cleanEntries(draft.translationsEn),
    syntacticCategory: draft.syntacticCategory,
  };
}

function toCreateCardInput(n: NormalizedCardDraft): CreateCardInput {
  if (n.kind === 'useful_expression') {
    const { kind, languagePair, expression, definition, nuance, examples, style } = n;
    return {
      kind,
      languagePair,
      expression,
      definition,
      examples,
      style,
      ...(nuance !== undefined ? { nuance } : {}),
    };
  }
  if (n.kind === 'daily_word') {
    const { kind, languagePair, promptZh, candidates, imageFilename } = n;
    return {
      kind,
      languagePair,
      candidates,
      ...(promptZh !== undefined ? { promptZh } : {}),
      ...(imageFilename !== undefined ? { imageFilename } : {}),
    };
  }
  if (n.kind === 'glossary') {
    const { kind, languagePair, termCn, termEn, defCn, defEn, tags } = n;
    return { kind, languagePair, termCn, termEn, defCn, defEn, tags };
  }
  const { kind, languagePair, sourceZh, translationsEn, syntacticCategory } = n;
  return { kind, languagePair, sourceZh, translationsEn, syntacticCategory };
}

export function buildUpdateCardInput(
  cardId: number,
  draft: CardEditDraft,
): Result<UpdateCardInput> {
  const checked = validateCreateCardInput(toRawCardInput(draft));
  return checked.ok ? ok({ id: cardId, patch: toCreateCardInput(checked.value) }) : checked;
}

export function formatEditError(error: DomainError): string {
  if (error.code === 'VALIDATION_ERROR' && error.issues.length > 0) {
    const detail = error.issues
      .map((i) => (i.path.length > 0 ? `${i.path}: ${i.message}` : i.message))
      .join('; ');
    return `[${error.code}] ${detail}`;
  }
  return `[${error.code}] ${error.message}`;
}

type DraftOf<K extends CardEditDraft['kind']> = Extract<CardEditDraft, { kind: K }>;

const sameEntries = (a: readonly IndexedEntry[], b: readonly IndexedEntry[]): boolean =>
  a.length === b.length && a.every((item, i) => item.value === b[i]?.value);

const sameTags = (a: readonly TaxonomyTag[], b: readonly TaxonomyTag[]): boolean =>
  a.length === b.length &&
  a.every((tag, i) => {
    const other = b[i];
    return other !== undefined && tag.domain === other.domain && tag.field === other.field;
  });

const isExpressionDirty = (
  a: DraftOf<'useful_expression'>,
  b: DraftOf<'useful_expression'>,
): boolean =>
  a.expression !== b.expression ||
  a.definition !== b.definition ||
  a.nuance !== b.nuance ||
  a.examplesText !== b.examplesText ||
  a.style !== b.style;

const isDailyWordDirty = (a: DraftOf<'daily_word'>, b: DraftOf<'daily_word'>): boolean =>
  a.promptZh !== b.promptZh ||
  a.imageFilename !== b.imageFilename ||
  !sameEntries(a.candidates, b.candidates);

const isGlossaryDirty = (a: DraftOf<'glossary'>, b: DraftOf<'glossary'>): boolean =>
  a.termCn !== b.termCn ||
  a.termEn !== b.termEn ||
  a.defCn !== b.defCn ||
  a.defEn !== b.defEn ||
  !sameTags(a.tags, b.tags);

const isReadyVersionDirty = (a: DraftOf<'ready_version'>, b: DraftOf<'ready_version'>): boolean =>
  a.sourceZh !== b.sourceZh ||
  a.syntacticCategory !== b.syntacticCategory ||
  !sameEntries(a.translationsEn, b.translationsEn);

export function isEditDraftDirty(initial: CardEditDraft, current: CardEditDraft): boolean {
  if (initial.kind !== current.kind) return true;
  if (initial.kind === 'useful_expression' && current.kind === 'useful_expression') {
    return isExpressionDirty(initial, current);
  }
  if (initial.kind === 'daily_word' && current.kind === 'daily_word') {
    return isDailyWordDirty(initial, current);
  }
  if (initial.kind === 'glossary' && current.kind === 'glossary') {
    return isGlossaryDirty(initial, current);
  }
  if (initial.kind === 'ready_version' && current.kind === 'ready_version') {
    return isReadyVersionDirty(initial, current);
  }
  return true;
}
