import { buildC3Text, validateCreateCardInput, type NormalizedCardDraft } from '../../domain/cards';
import type { TaxonomyTag } from '../../shared/contracts/cards';
import { err, ok, type Result } from '../../shared/contracts/result';
import type { V2ImportReport } from '../../shared/contracts/settings';
import { enLanguagePack } from '../../text/lang/en';
import { zhLanguagePack } from '../../text/lang/zh';
import type { DbHandle, DbTransaction } from '../boundary/db/connection';
import { serializeCardPayload, serializePreviousState } from '../boundary/db/mappers';
import { listCards, syncCardsFts } from '../boundary/db/repos/cards-repo';
import { replaceLocalImages, type ImageAsset } from '../boundary/fs-archive/images';
import * as V2 from '../boundary/fs-archive/v2-loader';

export type EmbedBatchFn = (texts: readonly string[]) => Promise<Result<readonly Float32Array[]>>;
export type MigrateV2Options = Readonly<{
  sqlitePath: string;
  configJsonPath?: string;
  imagesDir?: string;
  embedBatch: EmbedBatchFn;
}>;

type Obj = Readonly<Record<string, unknown>>;
type Res<T> = Promise<Result<T>>;
type TagMap = ReadonlyMap<number, readonly TaxonomyTag[]>;
type PreparedCard = Readonly<{ row: V2.V2CardRow; draft: NormalizedCardDraft }>;
type EmbeddedCard = PreparedCard & Readonly<{ blob: Buffer }>;
type ReportAcc = {
  skippedCards: V2ImportReport['skippedCards'][number][];
  normalizedNewlineCardIds: number[];
  untaggedGlossaryIds: number[];
  clearedImageRefs: number[];
};

const MODEL_ID = 'Xenova/paraphrase-multilingual-MiniLM-L12-v2';
const EMBEDDING_DIM = 384;
const SQLITE_DT_RE = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;
const DROPPED_KEYS =
  'semantic_model_version aiKey sketchEngineKey easyThreshold goodThreshold srsReward srsPenalty';
const DROPPED = new Set(DROPPED_KEYS.split(' '));
const BOOL_KEYS = new Set(['skipSplashScreen', 'autoDownloadUpdates']);
const NUM_KEYS = new Set(['semanticMatchDistance', 'rewriteDivider', 'practiceUsageCount']);

export const normalizeV2Timestamp = (raw: string): string =>
  SQLITE_DT_RE.test(raw) ? `${raw.replace(' ', 'T')}.000Z` : raw;
const coerceSetting = (key: string, val: unknown): unknown => {
  if (BOOL_KEYS.has(key)) {
    if (val === true || val === 'true') return true;
    return val === false || val === 'false' ? false : undefined;
  }
  if (!NUM_KEYS.has(key)) return val;
  const n = Number(val);
  return Number.isFinite(n) ? n : undefined;
};
export const mergeV2Settings = (
  sqliteSettings: Readonly<Record<string, string>>,
  configSettings: Obj,
): Obj => {
  const out: Record<string, unknown> = {};
  const entries: readonly [string, unknown][] = [
    ...Object.entries(sqliteSettings),
    ...Object.entries(configSettings),
  ];
  for (const [key, raw] of entries) {
    if (DROPPED.has(key) || raw === undefined) continue;
    const coerced = coerceSetting(key, raw);
    if (coerced !== undefined) out[key] = coerced;
  }
  return out;
};
// Detect Han vs Latin via LanguagePack tokenizers to satisfy W4 without language regexes.
const hasHan = (t: string): boolean =>
  zhLanguagePack.ftsTokens(t).length > enLanguagePack.ftsTokens(t).length;
const hasLatin = (t: string): boolean => enLanguagePack.ftsTokens(t).length > 0;
const isReversedDailyWord = (front: string, back: string): boolean =>
  !hasHan(front) && hasLatin(front) && hasHan(back) && !hasLatin(back);
const groupCardTags = (rows: readonly V2.V2CardTagRow[]): TagMap => {
  const map = new Map<number, TaxonomyTag[]>();
  const seen = new Set<string>();
  for (const { cardId, domain, field } of rows) {
    const key = `${String(cardId)}\0${domain}\0${field}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const list = map.get(cardId);
    if (list === undefined) map.set(cardId, [{ domain, field }]);
    else list.push({ domain, field });
  }
  return map;
};
const buildDailyWordInput = (
  row: V2.V2CardRow,
  existingImages: ReadonlySet<string>,
  acc: ReportAcc,
): Obj | undefined => {
  let imageFilename: string | undefined;
  if (row.imageUrl !== null && row.imageUrl !== '') {
    if (existingImages.has(row.imageUrl)) imageFilename = row.imageUrl;
    else acc.clearedImageRefs.push(row.id);
  }
  const isPlaceholder = row.front.trim().toLowerCase() === '[image only]';
  if (isPlaceholder && imageFilename === undefined) {
    acc.skippedCards.push({ id: row.id, reason: 'image_only_missing_asset' });
    return undefined;
  }
  if (isReversedDailyWord(row.front, row.back)) {
    acc.skippedCards.push({ id: row.id, reason: 'reversed_language_fields' });
    return undefined;
  }
  return {
    kind: 'daily_word',
    candidates: [row.back.trim()],
    ...(isPlaceholder ? {} : { promptZh: row.front }),
    ...(imageFilename !== undefined ? { imageFilename } : {}),
  };
};
const toRawCardInput = (
  row: V2.V2CardRow,
  tagsByCard: TagMap,
  existingImages: ReadonlySet<string>,
  acc: ReportAcc,
): Obj | undefined => {
  if (row.type === 'Daily Words') return buildDailyWordInput(row, existingImages, acc);
  if (row.type === 'Useful Expressions') {
    if (row.back.includes('\n')) acc.normalizedNewlineCardIds.push(row.id);
    const definition = row.back.replace(/\s*\n\s*/g, ' ').trim();
    return { kind: 'useful_expression', expression: row.front, definition, style: row.style };
  }
  if (row.type === 'Glossary') {
    const [[termCn, termEn], [defCn, defEn]] = [row.front.split('\n'), row.back.split('\n')];
    const tags = tagsByCard.get(row.id) ?? [];
    if (tags.length === 0) acc.untaggedGlossaryIds.push(row.id);
    return { kind: 'glossary', termCn, termEn, defCn, defEn, tags };
  }
  if (row.type === 'Ready Versions') {
    const [sourceZh, translationsEn] = [row.front.trim(), [row.back.trim()]];
    return { kind: 'ready_version', sourceZh, translationsEn, syntacticCategory: row.label };
  }
  return { kind: row.type };
};
const embErr = (cause: string): Result<never> => {
  const message = `Invalid embeddings: ${cause}`;
  return err({ code: 'EMBEDDER_ERROR', modelId: MODEL_ID, cause, message });
};
const embedCards = async (
  prepared: readonly PreparedCard[],
  embedBatch: EmbedBatchFn,
): Res<readonly EmbeddedCard[]> => {
  const embRes = await embedBatch(prepared.map((c) => buildC3Text(c.draft)));
  if (!embRes.ok) return embRes;
  const vecs = embRes.value;
  if (vecs.length !== prepared.length) return embErr('count_mismatch');
  const items: EmbeddedCard[] = [];
  for (let i = 0; i < prepared.length; i += 1) {
    const [item, v] = [prepared[i], vecs[i]];
    if (item === undefined || v === undefined || v.length !== EMBEDDING_DIM)
      return embErr('dimension_mismatch');
    items.push({ ...item, blob: Buffer.from(v.buffer, v.byteOffset, v.byteLength) });
  }
  return ok(items);
};
const ensureEmptyLibrary = async (db: DbHandle): Res<void> => {
  const existing = await listCards(db, { limit: 1 });
  if (!existing.ok) return existing;
  if (existing.value.length === 0) return ok(undefined);
  const message = 'Target library must be empty before v2 migration';
  return err({ code: 'VALIDATION_ERROR', message, issues: [{ path: 'cards', message }] });
};
const loadMigrationImages = (items: readonly PreparedCard[], opts: MigrateV2Options) => {
  if (opts.imagesDir === undefined) return Promise.resolve(ok<readonly ImageAsset[]>([]));
  const names: string[] = [];
  for (const { draft: d } of items)
    if (d.kind === 'daily_word' && d.imageFilename !== undefined) names.push(d.imageFilename);
  return V2.loadV2ImageAssets(opts.sqlitePath, names);
};
const buildDbCardRow = ({ row, draft, blob }: EmbeddedCard) => ({
  id: row.id,
  kind: draft.kind,
  language_pair: draft.languagePair,
  expression: draft.expression,
  meaning: draft.meaning,
  payload_json: serializeCardPayload(draft),
  style: draft.kind === 'useful_expression' ? draft.style : null,
  syntactic_category: draft.kind === 'ready_version' ? draft.syntacticCategory : null,
  image_filename: draft.kind === 'daily_word' ? (draft.imageFilename ?? null) : null,
  encounter_count: row.encounterCount,
  use_count: row.useCount,
  manual_review_count: row.manualReviewCount,
  state: row.state,
  repetitions: row.repetitions,
  interval_days: row.interval,
  ease_factor: row.easeFactor,
  lapses: row.lapses,
  next_review_date: normalizeV2Timestamp(row.nextReviewDate),
  created_at: normalizeV2Timestamp(row.createdAt),
  updated_at: normalizeV2Timestamp(row.updatedAt),
  embedding_blob: blob,
});
const collectTaxonomy = (items: readonly EmbeddedCard[]) => {
  const tags: Array<{ card_id: number; domain: string; field: string }> = [];
  const fields: Array<{ domain: string; field: string; sort_order: number }> = [];
  const seen = new Set<string>();
  for (const { row, draft } of items) {
    if (draft.kind !== 'glossary') continue;
    for (const { domain, field } of draft.tags) {
      tags.push({ card_id: row.id, domain, field });
      const key = `${domain}\0${field}`;
      if (seen.has(key)) continue;
      seen.add(key);
      fields.push({ domain, field, sort_order: 0 });
    }
  }
  return { tags, fields };
};
const writeMigration = async (
  trx: DbTransaction,
  items: readonly EmbeddedCard[],
  logs: readonly V2.V2ReviewLogRow[],
  settings: Obj,
): Res<number> => {
  const { tags, fields } = collectTaxonomy(items);
  for (const f of fields) {
    const ins = trx.insertInto('taxonomy_fields').values(f);
    await ins.onConflict((oc) => oc.columns(['domain', 'field']).doNothing()).execute();
  }
  for (const item of items) await trx.insertInto('cards').values(buildDbCardRow(item)).execute();
  for (const tag of tags) await trx.insertInto('card_tags').values(tag).execute();
  const ids = items.map((p) => p.row.id);
  const synced = await syncCardsFts(trx, ids);
  if (!synced.ok) return synced;
  for (const r of logs) {
    const row = {
      id: r.id,
      card_id: r.cardId,
      rating: r.rating === 'again' ? 'forgot' : r.rating,
      is_correct: r.isCorrect ? 1 : 0,
      is_first_try: r.isFirstTry ? 1 : 0,
      reviewed_at: normalizeV2Timestamp(r.reviewDate),
      previous_state_json: serializePreviousState(r.previousState),
    };
    await trx.insertInto('review_logs').values(row).execute();
  }
  for (const [key, raw] of Object.entries(settings)) {
    const value = JSON.stringify(raw);
    const ins = trx.insertInto('settings').values({ key, value });
    await ins.onConflict((oc) => oc.column('key').doUpdateSet({ value })).execute();
  }
  return ok(tags.length);
};
export const importV2Archive = async (
  db: DbHandle,
  opts: MigrateV2Options,
): Res<V2ImportReport> => {
  const empty = await ensureEmptyLibrary(db);
  if (!empty.ok) return empty;
  const loaded = await V2.loadV2Archive(opts.sqlitePath, opts.configJsonPath);
  if (!loaded.ok) return loaded;
  const snap = loaded.value;
  const tagsByCard = groupCardTags(snap.cardTags);
  const acc: ReportAcc = {
    skippedCards: [],
    normalizedNewlineCardIds: [],
    untaggedGlossaryIds: [],
    clearedImageRefs: [],
  };
  const prepared: PreparedCard[] = [];
  for (const row of snap.cards) {
    const raw = toRawCardInput(row, tagsByCard, snap.existingImages, acc);
    if (raw === undefined) continue;
    const valid = validateCreateCardInput(raw);
    if (!valid.ok) return valid;
    prepared.push({ row, draft: valid.value });
  }
  const images = await loadMigrationImages(prepared, opts);
  if (!images.ok) return images;
  const embedded = await embedCards(prepared, opts.embedBatch);
  if (!embedded.ok) return embedded;
  const importedIds = new Set(prepared.map((p) => p.row.id));
  const [keptLogs, skippedReviewLogIds]: [V2.V2ReviewLogRow[], number[]] = [[], []];
  for (const l of snap.reviewLogs)
    if (importedIds.has(l.cardId)) keptLogs.push(l);
    else skippedReviewLogIds.push(l.id);
  const settings = mergeV2Settings(snap.sqliteSettings, snap.configSettings);
  const written = await db.runTransaction('v2_migrate', async (trx) => {
    const tagCount = await writeMigration(trx, embedded.value, keptLogs, settings);
    if (!tagCount.ok) return tagCount;
    if (opts.imagesDir !== undefined && images.value.length > 0) {
      const copied = await replaceLocalImages(opts.imagesDir, images.value);
      if (!copied.ok) return copied;
    }
    return tagCount;
  });
  if (!written.ok) return written;
  return ok({
    sourceCardCount: snap.cards.length,
    importedCardCount: prepared.length,
    ...acc,
    importedTagCount: written.value,
    importedReviewLogCount: keptLogs.length,
    skippedReviewLogIds,
  });
};
