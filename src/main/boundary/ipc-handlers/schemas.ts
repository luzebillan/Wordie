import { rewriteLimitsSchema } from '../rewrite-limits';
import { z } from 'zod';
import { isValidImageFilename, validateCreateCardInput } from '../../../domain/cards';
import type { CreateCardInput } from '../../../shared/contracts/cards';
import type { IpcChannel } from '../../../shared/contracts/ipc';
import { err, ok, type Result } from '../../../shared/contracts/result';

const obj = <T extends z.ZodRawShape>(shape: T) => z.object(shape).strict();
const pos = z.number().int().positive();
const nn = z.number().int().min(0);
const req = z.string().trim().min(1);
const [optPos, optReq, optStr, optBool] = [
  pos.optional(),
  req.optional(),
  z.string().optional(),
  z.boolean().optional(),
];
const kind = z.enum(['useful_expression', 'daily_word', 'glossary', 'ready_version']);
const state = z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]);
const registerStyle = z.enum(['General', 'Formal', 'Informal']);
const syntacticCategory = z.enum(['Noun Phrase', 'Verb Phrase', 'Adjective Phrase', 'Sentence']);
const librarySort = z.enum(['newest', 'oldest', 'expression_asc', 'due_soonest', 'used_most']);
const tag = obj({ domain: req, field: req });
const ids = obj({ ids: z.array(pos).min(1) });
const draft = obj({ draft: req });
const probeIntent = obj({
  span: z.string(),
  plainMeaning: z.string(),
  synonyms: z.array(z.string()),
});
const probeRawEdit = obj({
  span: z.string(),
  replacement: z.string(),
  cardId: z.number().int(),
  explanation: z.string(),
});
const probeCardReq = obj({
  limits: rewriteLimitsSchema.optional(),
  query: req,
  correctedDraft: req,
  validIntents: z.array(probeIntent),
  rawPassBEdits: z.array(probeRawEdit),
});
const empty = z.undefined();
const taxItem = obj({ domain: req, field: req, sortOrder: nn });
const counters = z.enum(['encounterCount', 'useCount', 'manualReviewCount']);
const ratings = z.enum(['forgot', 'hard', 'good', 'easy']);
const winActions = z.enum(['minimize', 'toggle-maximize', 'close', 'is-maximized']);
const pickModes = z.enum(['save-backup', 'open-backup', 'open-image']);
const updActions = z.enum([
  'get-version',
  'check',
  'start-download',
  'cancel-download',
  'quit-and-install',
]);

// Delegate full BANK-3 structural checks to domain/cards so boundary & domain share one rule set.
const createCardPayload = z.unknown().superRefine((val, ctx) => {
  const checked = validateCreateCardInput(val);
  if (checked.ok) return;
  if (checked.error.code === 'VALIDATION_ERROR') {
    for (const issue of checked.error.issues) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: issue.path.length > 0 ? issue.path.split('.') : [],
        message: issue.message,
      });
    }
    return;
  }
  ctx.addIssue({ code: z.ZodIssueCode.custom, path: [], message: checked.error.message });
}) as z.ZodType<CreateCardInput>;

const CHANNEL_SCHEMAS = {
  'get-cards': obj({
    kind: kind.optional(),
    state: state.optional(),
    tag: tag.optional(),
  }).optional(),
  'query-library-cards': obj({
    query: optStr,
    dueOnly: optBool,
    kind: kind.optional(),
    state: state.optional(),
    domain: optReq,
    field: optReq,
    style: registerStyle.optional(),
    syntacticCategory: syntacticCategory.optional(),
    withImageOnly: optBool,
    sort: librarySort.optional(),
    offset: nn.optional(),
    limit: optPos,
  }).optional(),
  'get-card': obj({ id: pos }),
  'create-card': createCardPayload,
  'update-card': obj({ id: pos, patch: createCardPayload }),
  'delete-cards': ids,
  'reset-cards-progress': ids,
  'search-cards': obj({ query: z.string(), limit: optPos }),
  'match-draft': obj({
    kind,
    terms: z.array(req).min(1).max(24),
    text: req,
    semantic: z.boolean(),
  }),
  'refine-draft-matches': obj({ text: req, ids: z.array(pos).min(1).max(6) }),
  'find-similar-cards': obj({ text: z.string(), limit: optPos, excludeId: optPos }),
  'get-random-cards': obj({ limit: pos, kind: kind.optional() }),
  'increment-card-counter': obj({ id: pos, counter: counters }),
  'upload-local-image': obj({ sourcePath: req }),
  'download-image': obj({ url: req }),
  'get-due-cards': obj({ limit: optPos }).optional(),
  'review-card': obj({ id: pos, rating: ratings }),
  'undo-review': obj({ reviewLogId: pos }),
  'sync-revision-prefetch': obj({
    upcomingCardIds: z.array(pos),
    activeCardId: optPos,
    resumePaused: optBool,
    retryFailed: optBool,
  }),
  'get-dashboard-stats': empty,
  'generate-expression': obj({ expression: req, context: optStr }),
  'generate-daily-word': obj({
    promptZh: z.string().trim(),
    imageFilename: req.refine(isValidImageFilename).optional(),
    context: optStr,
  }).refine(
    (p) => p.promptZh.length > 0 || p.imageFilename !== undefined,
    'Provide a concept or image',
  ),
  'generate-glossary': obj({ term: req, context: optStr }),
  'generate-ready-version': obj({ text: req }),
  'generate-revision-cloze': obj({ cardId: pos, forceRegenerate: optBool }),
  'practice-essentials': draft,
  'practice-ai-version': draft,
  'practice-rewrite': draft,
  'probe-rewrite-card': probeCardReq,
  'get-settings': empty,
  'save-settings': z.record(z.unknown()),
  'validate-sketch-engine': obj({ url: req, apiKey: req }),
  'validate-ai-api': obj({ url: z.string(), apiKey: z.string(), model: z.string() }),
  'list-ai-models': obj({ url: z.string(), apiKey: z.string() }),
  'check-ai-balance': obj({ url: z.string(), apiKey: z.string() }),
  'get-taxonomy-counts': empty,
  'upsert-taxonomy-field': obj({ domain: req, field: req, sortOrder: nn.optional() }),
  'delete-taxonomy-field': obj({ domain: req, field: optReq }),
  'reorder-taxonomy-fields': obj({ items: z.array(taxItem) }),
  'migrate-glossary-domain': obj({ fromDomain: req, toDomain: req }),
  'migrate-glossary-field': obj({
    domain: req,
    fromField: req,
    toField: req,
    targetDomain: optReq,
  }),
  'get-orphaned-glossary-tags': empty,
  'batch-migrate-glossary-tags': obj({ mappings: z.array(obj({ from: tag, to: tag.nullable() })) }),
  'restore-default-taxonomy': empty,
  'export-data': obj({ destinationPath: optReq }).optional(),
  'import-data': obj({ archivePath: req }),
  'pick-file': obj({ mode: pickModes, defaultPath: optReq }),
  'clear-data': obj({ confirm: z.literal(true) }),
  'window-control': obj({ action: winActions }),
  'updater-control': obj({ action: updActions }),
  'open-logs': empty,
  'get-app-info': empty,
  ping: empty,
} as const satisfies Record<IpcChannel, z.ZodTypeAny>;

export type ParsedPayloads = {
  readonly [C in IpcChannel]: z.infer<(typeof CHANNEL_SCHEMAS)[C]>;
};

export const IPC_CHANNELS: readonly IpcChannel[] = Object.keys(
  CHANNEL_SCHEMAS,
) as readonly IpcChannel[];

export function parseChannelPayload<C extends IpcChannel>(
  channel: C,
  raw: unknown,
): Result<ParsedPayloads[C]> {
  const res = CHANNEL_SCHEMAS[channel].safeParse(raw);
  if (res.success) return ok(res.data as ParsedPayloads[C]);
  const issues = res.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
  return err({ code: 'VALIDATION_ERROR', issues, message: `Invalid payload for ${channel}` });
}
