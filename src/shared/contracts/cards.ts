export type LanguagePair = 'zh-en';
export type CardKind = 'useful_expression' | 'daily_word' | 'glossary' | 'ready_version';
export type SrsState = 0 | 1 | 2 | 3;
export type RegisterStyle = 'General' | 'Formal' | 'Informal';
export type SyntacticCategory = 'Noun Phrase' | 'Verb Phrase' | 'Adjective Phrase' | 'Sentence';
export type TaxonomyTag = Readonly<{ domain: string; field: string }>;
export interface CardBase {
  readonly id: number;
  readonly languagePair: LanguagePair;
  readonly expression: string;
  readonly meaning: string;
  readonly encounterCount: number;
  readonly useCount: number;
  readonly manualReviewCount: number;
  readonly state: SrsState;
  readonly repetitions: number;
  readonly intervalDays: number;
  readonly easeFactor: number;
  readonly lapses: number;
  readonly nextReviewDate: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}
export interface UsefulExpressionCard extends CardBase {
  readonly kind: 'useful_expression';
  readonly definition: string;
  readonly nuance?: string;
  readonly examples: readonly string[];
  readonly style: RegisterStyle;
}
export interface DailyWordCard extends CardBase {
  readonly kind: 'daily_word';
  readonly promptZh?: string;
  readonly candidates: readonly [string, ...string[]];
  readonly imageFilename?: string;
}
export interface GlossaryCard extends CardBase {
  readonly kind: 'glossary';
  readonly termCn: string;
  readonly termEn: string;
  readonly defCn: string;
  readonly defEn: string;
  readonly tags: readonly TaxonomyTag[];
}
export interface ReadyVersionCard extends CardBase {
  readonly kind: 'ready_version';
  readonly sourceZh: string;
  readonly translationsEn: readonly [string, ...string[]];
  readonly syntacticCategory: SyntacticCategory;
}
export type CardEntity = UsefulExpressionCard | DailyWordCard | GlossaryCard | ReadyVersionCard;
export type CreateCardInput =
  | (Omit<UsefulExpressionCard, keyof CardBase | 'examples'> &
      Readonly<{ expression: string; examples?: readonly string[]; languagePair?: LanguagePair }>)
  | (Omit<DailyWordCard, keyof CardBase> & Readonly<{ languagePair?: LanguagePair }>)
  | (Omit<GlossaryCard, keyof CardBase> & Readonly<{ languagePair?: LanguagePair }>)
  | (Omit<ReadyVersionCard, keyof CardBase> & Readonly<{ languagePair?: LanguagePair }>);
export type UpdateCardInput = Readonly<{ id: number; patch: CreateCardInput }>;
export type LibrarySort = 'newest' | 'oldest' | 'expression_asc' | 'due_soonest';
export type LibraryQueryInput = Readonly<{
  query?: string;
  dueOnly?: boolean;
  kind?: CardKind;
  state?: SrsState;
  domain?: string;
  field?: string;
  style?: RegisterStyle;
  syntacticCategory?: SyntacticCategory;
  withImageOnly?: boolean;
  sort?: LibrarySort;
  offset?: number;
  limit?: number;
}>;
export type LibraryQueryResult = Readonly<{
  items: readonly CardEntity[];
  totalFiltered: number;
  hasMore: boolean;
  stageCounts: Readonly<Record<SrsState, number>>;
}>;
