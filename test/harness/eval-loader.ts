import { readFileSync } from 'node:fs';
import { z } from 'zod';
import type { CardKind } from '../../src/shared/contracts/cards';

const CARD_KINDS = [
  'useful_expression',
  'daily_word',
  'glossary',
  'ready_version',
] as const satisfies readonly CardKind[];
const ERROR_TYPES = ['grammar', 'spelling', 'punctuation', 'fragment'] as const;
const CATEGORIES = ['positive_fit', 'collision_trap', 'zero_fit', 'real_regression'] as const;
const SPLITS = ['visible', 'hidden'] as const;

const nonEmpty = z.string().min(1);
const cardIdSchema = z.number().int().min(1).max(1066);
const hasUniqueNumbers = (ids: readonly number[]): boolean => new Set(ids).size === ids.length;
const uniqueCardIds = (min: number, message: string): z.ZodEffects<z.ZodArray<z.ZodNumber>> =>
  z.array(cardIdSchema).min(min).refine(hasUniqueNumbers, { message });
const addIssue = (ctx: z.RefinementCtx, path: (string | number)[], message: string): void => {
  ctx.addIssue({ code: z.ZodIssueCode.custom, path, message });
};
const expectedCorrectionSchema = z
  .object({
    span: nonEmpty,
    acceptableReplacements: z.array(nonEmpty).min(1),
    errorType: z.enum(ERROR_TYPES),
  })
  .strict();
const acceptableEditSchema = z
  .object({
    targetSpan: nonEmpty,
    acceptableCardIds: uniqueCardIds(1, 'acceptableCardIds must be unique'),
    referenceReplacements: z.array(nonEmpty).min(1),
    cardKind: z.enum(CARD_KINDS),
  })
  .strict();
const rawEvalCaseSchema = z
  .object({
    id: z.string().regex(/^RW-(?:VIS|HID)-\d{3}$/),
    split: z.enum(SPLITS),
    category: z.enum(CATEGORIES),
    draft: nonEmpty,
    cleanDraft: nonEmpty,
    expectedCorrections: z.array(expectedCorrectionSchema),
    acceptableEdits: z.array(acceptableEditSchema),
    forbiddenCardIds: uniqueCardIds(0, 'forbiddenCardIds must be unique'),
    notes: nonEmpty,
  })
  .strict();

export type ExpectedCorrection = Readonly<z.infer<typeof expectedCorrectionSchema>>;
export type AcceptableEdit = Readonly<z.infer<typeof acceptableEditSchema>>;
export type RewriteEvalCase = Readonly<z.infer<typeof rawEvalCaseSchema>>;
const validateCaseInvariants = (item: RewriteEvalCase, ctx: z.RefinementCtx): void => {
  const prefix = item.split === 'visible' ? 'RW-VIS-' : 'RW-HID-';
  if (!item.id.startsWith(prefix))
    addIssue(ctx, ['split'], `split '${item.split}' does not match id '${item.id}'`);
  if (item.expectedCorrections.length > 0 === (item.draft === item.cleanDraft))
    addIssue(ctx, ['expectedCorrections'], 'expectedCorrections empty iff draft equals cleanDraft');
  item.expectedCorrections.forEach((c, i) => {
    if (!item.draft.includes(c.span))
      addIssue(ctx, ['expectedCorrections', i, 'span'], 'correction span not found in draft');
  });
  item.acceptableEdits.forEach((e, i) => {
    if (!item.cleanDraft.includes(e.targetSpan))
      addIssue(ctx, ['acceptableEdits', i, 'targetSpan'], 'targetSpan not found in cleanDraft');
  });
};
const evalSetSchema = z
  .array(rawEvalCaseSchema.superRefine(validateCaseInvariants))
  .min(1)
  .superRefine((cases, ctx) => {
    const seen = new Set<string>();
    cases.forEach((item, i) => {
      if (seen.has(item.id)) addIssue(ctx, [i, 'id'], `duplicate case id '${item.id}'`);
      seen.add(item.id);
    });
  });
const formatZodIssue = (issue: z.ZodIssue): string => {
  const loc = issue.path.length > 0 ? issue.path.join('.') : '<root>';
  // Omit raw values from enum diagnostics so holdout text never leaks into errors.
  const detail =
    issue.code === z.ZodIssueCode.invalid_enum_value
      ? `invalid enum value (expected ${issue.options.join(', ')})`
      : issue.message;
  return `${loc}: ${detail}`;
};
const wrapError = (prefix: string, filePath: string, err: unknown): Error =>
  new Error(`${prefix} at ${filePath}: ${err instanceof Error ? err.message : String(err)}`, {
    cause: err,
  });
const readRawJson = (filePath: string): unknown => {
  let raw: string;
  try {
    raw = readFileSync(filePath, 'utf8');
  } catch (err) {
    throw wrapError('Failed to read eval dataset', filePath, err);
  }
  try {
    return JSON.parse(raw) as unknown;
  } catch (err) {
    throw wrapError('Invalid eval dataset JSON', filePath, err);
  }
};
export const loadRewriteEvalSet = (filePath: string): readonly RewriteEvalCase[] => {
  const result = evalSetSchema.safeParse(readRawJson(filePath));
  if (!result.success) {
    const summary = result.error.issues.map(formatZodIssue).join('; ');
    throw new Error(`Invalid eval dataset schema at ${filePath}: ${summary}`);
  }
  return result.data;
};
