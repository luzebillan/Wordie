import { z } from 'zod';
import { isValidImageFilename, type NormalizedCardDraft } from '../../../domain/cards';
import type { CardBase, CardEntity, TaxonomyTag } from '../../../shared/contracts/cards';
import type { ReviewRating } from '../../../shared/contracts/ipc';
import { err, ok, type Result } from '../../../shared/contracts/result';
import { createLogger } from '../../../shared/logger';
import type { CardRow, ReviewLogRow } from './schema';

const logger = createLogger('boundary/db/mappers');
const STYLES = ['General', 'Formal', 'Informal', 'Academic', 'Spoken', 'Written'] as const;
const CATEGORIES = ['Noun Phrase', 'Verb Phrase', 'Adjective Phrase', 'Sentence'] as const;
const RATINGS = ['forgot', 'hard', 'good', 'easy'] as const;
const str = z.string().min(1);
const strList = z.array(str).nonempty();
const pos = z.number().int().positive();
const nonNeg = z.number().int().min(0);
const bit = z.union([z.literal(0), z.literal(1)]);
const srs = z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]);
const img = z.string().refine(isValidImageFilename, 'Invalid image filename');
const strictObj = <T extends z.ZodRawShape>(shape: T) => z.object(shape).strict();

const payloadSchema = z
  .discriminatedUnion('kind', [
    strictObj({
      kind: z.literal('useful_expression'),
      expression: str,
      definition: str,
      nuance: str.optional(),
      examples: z.array(str).default([]),
      style: z.enum(STYLES),
    }),
    strictObj({
      kind: z.literal('daily_word'),
      promptZh: str.optional(),
      candidates: strList,
      imageFilename: img.optional(),
    }),
    strictObj({ kind: z.literal('glossary'), termCn: str, termEn: str, defCn: str, defEn: str }),
    strictObj({
      kind: z.literal('ready_version'),
      sourceZh: str,
      translationsEn: strList,
      syntacticCategory: z.enum(CATEGORIES),
    }),
  ])
  .superRefine((p, ctx) => {
    if (p.kind === 'daily_word' && p.promptZh === undefined && p.imageFilename === undefined) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['promptZh'], message: 'Missing prompt' });
    }
  });

const cardRowMetaSchema = z.object({
  id: pos,
  language_pair: z.literal('zh-en'),
  kind: z.enum(['useful_expression', 'daily_word', 'glossary', 'ready_version']),
  expression: str,
  meaning: z.string(),
  style: z.enum(STYLES).nullable(),
  syntactic_category: z.enum(CATEGORIES).nullable(),
  image_filename: img.nullable(),
  encounter_count: nonNeg,
  use_count: nonNeg,
  manual_review_count: nonNeg,
  state: srs,
  repetitions: nonNeg,
  interval_days: nonNeg,
  ease_factor: z.number().min(1.3),
  lapses: nonNeg,
  next_review_date: str,
  created_at: str,
  updated_at: str,
});

const previousSrsStateSchema = strictObj({
  state: srs,
  repetitions: nonNeg,
  intervalDays: nonNeg,
  easeFactor: z.number().min(1.3),
  lapses: nonNeg,
  nextReviewDate: str,
});

const reviewLogMetaSchema = z.object({
  id: pos,
  card_id: pos,
  rating: z.enum(RATINGS),
  is_correct: bit,
  is_first_try: bit,
  reviewed_at: str,
});

export type PreviousSrsState = Readonly<z.infer<typeof previousSrsStateSchema>>;
export type ReviewLogRecord = Readonly<{
  id: number;
  cardId: number;
  rating: ReviewRating;
  isCorrect: boolean;
  isFirstTry: boolean;
  reviewedAt: string;
  previousState: PreviousSrsState;
}>;
type CardPayload = z.infer<typeof payloadSchema>;
type CardMeta = z.infer<typeof cardRowMetaSchema>;

const mapErr = (action: string, message: string): Result<never> => {
  logger.error('Database row mapping failed', { action, message });
  return err({ code: 'DB_ERROR', action, message });
};
const zodMsg = (e: z.ZodError): string =>
  e.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');

const parseJsonWith = <T>(
  raw: string,
  schema: z.ZodType<T, z.ZodTypeDef, unknown>,
  action: string,
): Result<T> => {
  try {
    const parsed = schema.safeParse(JSON.parse(raw));
    return parsed.success ? ok(parsed.data) : mapErr(action, zodMsg(parsed.error));
  } catch (cause: unknown) {
    return mapErr(action, cause instanceof Error ? cause.message : 'Malformed JSON');
  }
};

const expectedCols = (p: CardPayload) => ({
  style: p.kind === 'useful_expression' ? p.style : null,
  syntactic: p.kind === 'ready_version' ? p.syntacticCategory : null,
  image: p.kind === 'daily_word' ? (p.imageFilename ?? null) : null,
});

const buildEntity = (m: CardMeta, p: CardPayload, tags: readonly TaxonomyTag[]): CardEntity => {
  const base: CardBase = {
    id: m.id,
    languagePair: m.language_pair,
    expression: m.expression,
    meaning: m.meaning,
    encounterCount: m.encounter_count,
    useCount: m.use_count,
    manualReviewCount: m.manual_review_count,
    state: m.state,
    repetitions: m.repetitions,
    intervalDays: m.interval_days,
    easeFactor: m.ease_factor,
    lapses: m.lapses,
    nextReviewDate: m.next_review_date,
    createdAt: m.created_at,
    updatedAt: m.updated_at,
  };
  if (p.kind === 'glossary') return { ...base, ...p, tags };
  if (p.kind === 'ready_version') return { ...base, ...p };
  if (p.kind === 'useful_expression') {
    const { kind, definition, examples, style, nuance } = p;
    const opt = nuance !== undefined ? { nuance } : {};
    return { ...base, kind, definition, examples, style, ...opt };
  }
  const { kind, candidates, promptZh, imageFilename } = p;
  const pOpt = promptZh !== undefined ? { promptZh } : {};
  const iOpt = imageFilename !== undefined ? { imageFilename } : {};
  return { ...base, kind, candidates, ...pOpt, ...iOpt };
};

export const serializeCardPayload = (d: NormalizedCardDraft): string => {
  if (d.kind === 'useful_expression') {
    const { kind, expression, definition, nuance, examples, style } = d;
    return JSON.stringify({ kind, expression, definition, nuance, examples, style });
  }
  if (d.kind === 'daily_word') {
    const { kind, promptZh, candidates, imageFilename } = d;
    return JSON.stringify({ kind, promptZh, candidates, imageFilename });
  }
  if (d.kind === 'glossary') {
    const { kind, termCn, termEn, defCn, defEn } = d;
    return JSON.stringify({ kind, termCn, termEn, defCn, defEn });
  }
  const { kind, sourceZh, translationsEn, syntacticCategory } = d;
  return JSON.stringify({ kind, sourceZh, translationsEn, syntacticCategory });
};

export const mapCardRowToEntity = (
  row: CardRow,
  tags: readonly TaxonomyTag[] = [],
): Result<CardEntity> => {
  const meta = cardRowMetaSchema.safeParse(row);
  if (!meta.success) return mapErr('map_card_row', zodMsg(meta.error));
  const payload = parseJsonWith(row.payload_json, payloadSchema, 'map_card_row');
  if (!payload.ok) return payload;
  const [m, p] = [meta.data, payload.value];
  const exp = expectedCols(p);
  if (m.kind !== p.kind || m.style !== exp.style) return mapErr('map_card_row', 'Row mismatch');
  if (m.syntactic_category !== exp.syntactic || m.image_filename !== exp.image) {
    return mapErr('map_card_row', 'Row column mismatch');
  }
  return ok(buildEntity(m, p, tags));
};

export const serializePreviousState = (state: PreviousSrsState): string => JSON.stringify(state);

export const mapReviewLogRow = (row: ReviewLogRow): Result<ReviewLogRecord> => {
  const meta = reviewLogMetaSchema.safeParse(row);
  if (!meta.success) return mapErr('map_review_log_row', zodMsg(meta.error));
  const prev = parseJsonWith(row.previous_state_json, previousSrsStateSchema, 'map_review_log_row');
  if (!prev.ok) return prev;
  const {
    id,
    card_id: cardId,
    rating,
    is_correct,
    is_first_try,
    reviewed_at: reviewedAt,
  } = meta.data;
  const [isCorrect, isFirstTry, previousState] = [is_correct === 1, is_first_try === 1, prev.value];
  return ok({ id, cardId, rating, isCorrect, isFirstTry, reviewedAt, previousState });
};
