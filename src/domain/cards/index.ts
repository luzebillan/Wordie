import { z } from 'zod';
import type {
  CardBase,
  CardEntity,
  DailyWordCard,
  GlossaryCard,
  ReadyVersionCard,
  TaxonomyTag,
  UsefulExpressionCard,
} from '../../shared/contracts/cards';
import { err, ok, type Result } from '../../shared/contracts/result';

export type CardCounter = 'encounterCount' | 'useCount' | 'manualReviewCount';
export type NewCardDefaults = Omit<CardBase, 'id' | 'languagePair' | 'expression' | 'meaning'>;
type PersistedCardFields = 'id' | keyof NewCardDefaults;

export type NormalizedCardDraft =
  | Omit<UsefulExpressionCard, PersistedCardFields>
  | Omit<DailyWordCard, PersistedCardFields>
  | Omit<GlossaryCard, PersistedCardFields>
  | Omit<ReadyVersionCard, PersistedCardFields>;

const IMAGE_FILENAME_RE = /^img_\d{13}_[0-9a-f]{8}\.(?:png|jpg|jpeg|webp)$/;

export const isValidImageFilename = (filename: string): boolean => IMAGE_FILENAME_RE.test(filename);

const hasUniqueCaseInsensitive = (items: readonly string[]): boolean =>
  new Set(items.map((item) => item.toLowerCase())).size === items.length;

const hasUniqueTags = (tags: readonly TaxonomyTag[]): boolean =>
  new Set(tags.map((tag) => `${tag.domain}\0${tag.field}`)).size === tags.length;

const languagePairSchema = z.literal('zh-en').default('zh-en');
const nonEmptyTrimmed = z.string().trim().min(1);
const optionalTrimmed = z
  .string()
  .trim()
  .transform((value) => (value === '' ? undefined : value))
  .optional();

const singleLineText = nonEmptyTrimmed.refine(
  (value) => !/[\r\n]/.test(value),
  'Expression must be single-line',
);

const uniqueNonEmptyList = z
  .array(nonEmptyTrimmed)
  .nonempty()
  .refine(hasUniqueCaseInsensitive, 'Entries must be distinct');

const STYLES = ['General', 'Formal', 'Informal', 'Academic', 'Spoken', 'Written'] as const;
const CATEGORIES = ['Noun Phrase', 'Verb Phrase', 'Adjective Phrase', 'Sentence'] as const;
const taxonomyTagSchema = z.object({ domain: nonEmptyTrimmed, field: nonEmptyTrimmed }).strict();

const usefulExpressionSchema = z
  .object({
    kind: z.literal('useful_expression'),
    languagePair: languagePairSchema,
    expression: singleLineText,
    definition: nonEmptyTrimmed,
    nuance: optionalTrimmed,
    examples: z.array(nonEmptyTrimmed).default([]),
    style: z.enum(STYLES),
  })
  .strict();

const dailyWordSchema = z
  .object({
    kind: z.literal('daily_word'),
    languagePair: languagePairSchema,
    promptZh: optionalTrimmed.refine(
      (value) => value?.toLowerCase() !== '[image only]',
      'Placeholder promptZh is not allowed',
    ),
    candidates: uniqueNonEmptyList,
    imageFilename: z.string().refine(isValidImageFilename, 'Invalid image filename').optional(),
  })
  .strict();

const glossarySchema = z
  .object({
    kind: z.literal('glossary'),
    languagePair: languagePairSchema,
    termCn: nonEmptyTrimmed,
    termEn: nonEmptyTrimmed,
    defCn: nonEmptyTrimmed,
    defEn: nonEmptyTrimmed,
    tags: z.array(taxonomyTagSchema).refine(hasUniqueTags, 'Duplicate taxonomy tags'),
  })
  .strict();

const readyVersionSchema = z
  .object({
    kind: z.literal('ready_version'),
    languagePair: languagePairSchema,
    sourceZh: nonEmptyTrimmed,
    translationsEn: uniqueNonEmptyList,
    syntacticCategory: z.enum(CATEGORIES),
  })
  .strict();

const createCardSchema = z
  .discriminatedUnion('kind', [
    usefulExpressionSchema,
    dailyWordSchema,
    glossarySchema,
    readyVersionSchema,
  ])
  .superRefine((card, ctx) => {
    if (card.kind !== 'daily_word') return;
    if (card.promptZh === undefined && card.imageFilename === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['promptZh'],
        message: 'Daily word requires promptZh or imageFilename',
      });
    }
  });

const normalizeCardDraft = (card: z.infer<typeof createCardSchema>): NormalizedCardDraft => {
  switch (card.kind) {
    case 'useful_expression': {
      const { nuance, ...rest } = card;
      return { ...rest, meaning: rest.definition, ...(nuance !== undefined ? { nuance } : {}) };
    }
    case 'daily_word': {
      const { promptZh, imageFilename, ...rest } = card;
      return {
        ...rest,
        expression: rest.candidates.join(' / '),
        meaning: promptZh ?? '',
        ...(promptZh !== undefined ? { promptZh } : {}),
        ...(imageFilename !== undefined ? { imageFilename } : {}),
      };
    }
    case 'glossary':
      return { ...card, expression: card.termEn, meaning: card.defEn };
    case 'ready_version':
      return { ...card, expression: card.translationsEn.join(' / '), meaning: card.sourceZh };
  }
};

export const validateCreateCardInput = (input: unknown): Result<NormalizedCardDraft> => {
  const parsed = createCardSchema.safeParse(input);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((issue) => ({
      path: issue.path.join('.'),
      message: issue.message,
    }));
    return err({ code: 'VALIDATION_ERROR', message: 'Invalid card input', issues });
  }
  return ok(normalizeCardDraft(parsed.data));
};

export const buildC3Text = (card: Readonly<{ expression: string; meaning: string }>): string =>
  card.meaning !== '' ? `${card.expression} \u2014 ${card.meaning}` : card.expression;

export const createNewCardDefaults = (nowIso: string): NewCardDefaults => ({
  encounterCount: 0,
  useCount: 0,
  manualReviewCount: 0,
  state: 0,
  repetitions: 0,
  intervalDays: 0,
  easeFactor: 2.5,
  lapses: 0,
  nextReviewDate: nowIso,
  createdAt: nowIso,
  updatedAt: nowIso,
});

export const incrementCardCounter = (
  card: CardEntity,
  counter: CardCounter,
  nowIso: string,
): CardEntity => ({
  ...card,
  [counter]: card[counter] + 1,
  updatedAt: nowIso,
});
