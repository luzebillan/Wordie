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
import { DEFAULT_SHORTCUTS } from './settings-service';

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
type PreparedCard = Readonly<{
  row: V2.V2CardRow;
  draft: NormalizedCardDraft;
  imageRef?: V2.V2ImageRef;
}>;
type EmbeddedCard = PreparedCard & Readonly<{ blob: Buffer }>;
type MigratableReviewLog = Readonly<
  Omit<V2.V2ReviewLogRow, 'previousState'> & {
    previousState: NonNullable<V2.V2ReviewLogRow['previousState']>;
  }
>;
type ReportAcc = {
  skippedCards: V2ImportReport['skippedCards'][number][];
  normalizedNewlineCardIds: number[];
  untaggedGlossaryIds: number[];
  clearedImageRefs: number[];
};

const MODEL_ID = 'Xenova/paraphrase-multilingual-MiniLM-L12-v2';
const EMBEDDING_DIM = 384;
const SQLITE_DT_RE = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;
const DROPPED_KEYS = 'semantic_model_version easyThreshold goodThreshold srsReward srsPenalty';
const DROPPED = new Set(DROPPED_KEYS.split(' '));
const BOOL_KEYS = new Set(['skipSplashScreen', 'autoDownloadUpdates']);
const STR_KEYS = new Set([
  'sketchEngineUrl',
  'sketchEngineKey',
  'sketchEngineValidUntil',
  'aiUrl',
  'aiKey',
  'aiModel',
]);
const THEMES = new Set(['system', 'light', 'dark']);
const VALID_SHORTCUT_IDS = new Set<string>(Object.keys(DEFAULT_SHORTCUTS));
const VALID_CATEGORIES = new Set(['Noun Phrase', 'Verb Phrase', 'Adjective Phrase', 'Sentence']);

export const normalizeV2Timestamp = (raw: string): string =>
  SQLITE_DT_RE.test(raw) ? `${raw.replace(' ', 'T')}.000Z` : raw;
const resolveV2Timestamp = (raw: string | null, fallbackIso: string): string =>
  raw !== null && raw.trim() !== '' ? normalizeV2Timestamp(raw.trim()) : fallbackIso;
const VALID_RATINGS = new Set(['forgot', 'hard', 'good', 'easy']);
const normalizeV2Rating = (raw: string | null, isCorrect: boolean): string => {
  const norm = raw?.trim().toLowerCase() ?? '';
  if (norm === 'again') return 'forgot';
  if (VALID_RATINGS.has(norm)) return norm;
  return isCorrect ? 'good' : 'forgot';
};
const parseFiniteNumber = (val: unknown): number | undefined => {
  if (typeof val === 'number') return Number.isFinite(val) ? val : undefined;
  if (typeof val !== 'string' || val.trim() === '') return undefined;
  const n = Number(val);
  return Number.isFinite(n) ? n : undefined;
};
const coerceNumericSetting = (key: string, val: unknown): number | undefined => {
  const n = parseFiniteNumber(val);
  if (n === undefined) return undefined;
  if (key === 'semanticMatchDistance') return n >= 0.1 && n <= 2.0 ? n : undefined;
  if (key === 'rewriteDivider') return Number.isInteger(n) && n >= 5 && n <= 30 ? n : undefined;
  if (key === 'practiceUsageCount') return Number.isInteger(n) && n >= 0 ? n : undefined;
  return undefined;
};
const coerceBoolean = (val: unknown): boolean | undefined => {
  if (val === true || val === 'true') return true;
  return val === false || val === 'false' ? false : undefined;
};
const coerceCustomShortcuts = (val: unknown): Readonly<Record<string, string>> | undefined => {
  if (typeof val !== 'object' || val === null || Array.isArray(val)) return undefined;
  const rawObj = val as Record<string, unknown>;
  const out: Record<string, string> = {};
  for (const [id, combo] of Object.entries(rawObj)) {
    if (!VALID_SHORTCUT_IDS.has(id) || typeof combo !== 'string') continue;
    const trimmed = combo.trim();
    if (trimmed !== '') out[id] = trimmed;
  }
  if (!('revision.easy' in rawObj) && out['revision.edit']?.toUpperCase() === 'E') {
    out['revision.edit'] = DEFAULT_SHORTCUTS['revision.edit'];
  }
  return Object.keys(out).length > 0 ? out : undefined;
};
const coerceStringSetting = (key: string, val: unknown): string | undefined => {
  if (typeof val !== 'string') return undefined;
  if (key === 'theme') return THEMES.has(val) ? val : undefined;
  if (key === 'themeColor') return val.trim() !== '' ? val.trim() : undefined;
  return STR_KEYS.has(key) ? val : undefined;
};
const coerceSetting = (key: string, val: unknown): unknown => {
  if (BOOL_KEYS.has(key)) return coerceBoolean(val);
  if (key === 'customShortcuts') return coerceCustomShortcuts(val);
  return coerceStringSetting(key, val) ?? coerceNumericSetting(key, val);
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
    else Reflect.deleteProperty(out, key);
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
const collapseNewlines = (raw: string): string => raw.replace(/\s*[\r\n]+\s*/g, ' ').trim();
const splitUniqueLines = (raw: string): readonly string[] => {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    const lower = trimmed.toLowerCase();
    if (trimmed === '' || seen.has(lower)) continue;
    seen.add(lower);
    out.push(trimmed);
  }
  return out;
};
const splitBilingualPair = (raw: string): readonly [string, string] | null => {
  const lines = raw
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (lines.length < 2) return null;
  const [first = '', ...rest] = lines;
  return [first, rest.join(' ')];
};
const resolveImageRef = (
  rawUrl: string | null,
  snap: V2.V2ArchiveSnapshot,
): V2.V2ImageRef | null => {
  if (rawUrl === null || rawUrl === '') return null;
  const mapped = snap.resolvedImages?.get(rawUrl);
  if (mapped !== undefined) return { sourceFilename: rawUrl, targetFilename: mapped };
  return snap.existingImages.has(rawUrl)
    ? { sourceFilename: rawUrl, targetFilename: rawUrl }
    : null;
};
const buildDailyWordInput = (
  row: V2.V2CardRow,
  snap: V2.V2ArchiveSnapshot,
  acc: ReportAcc,
): Readonly<{ raw: Obj; imageRef?: V2.V2ImageRef }> | undefined => {
  let imageRef: V2.V2ImageRef | undefined;
  if (row.imageUrl !== null && row.imageUrl !== '') {
    const resolved = resolveImageRef(row.imageUrl, snap);
    if (resolved !== null) imageRef = resolved;
    else acc.clearedImageRefs.push(row.id);
  }
  const isPlaceholder = row.front.trim().toLowerCase() === '[image only]';
  if (isPlaceholder && imageRef === undefined) {
    acc.skippedCards.push({ id: row.id, reason: 'image_only_missing_asset' });
    return undefined;
  }
  if (isReversedDailyWord(row.front, row.back)) {
    acc.skippedCards.push({ id: row.id, reason: 'reversed_language_fields' });
    return undefined;
  }
  const promptZh = collapseNewlines(row.front);
  const raw: Obj = {
    kind: 'daily_word',
    candidates: splitUniqueLines(row.back),
    ...(isPlaceholder ? {} : { promptZh }),
    ...(imageRef !== undefined ? { imageFilename: imageRef.targetFilename } : {}),
  };
  return imageRef !== undefined ? { raw, imageRef } : { raw };
};
const buildUsefulExpressionInput = (row: V2.V2CardRow, acc: ReportAcc): Readonly<{ raw: Obj }> => {
  if (/[\r\n]/.test(row.front) || /[\r\n]/.test(row.back)) {
    acc.normalizedNewlineCardIds.push(row.id);
  }
  const [expression, definition] = [collapseNewlines(row.front), collapseNewlines(row.back)];
  const trimmedStyle = row.style?.trim() ?? '';
  const style = trimmedStyle !== '' ? trimmedStyle : 'General';
  return { raw: { kind: 'useful_expression', expression, definition, style } };
};
const buildGlossaryInput = (
  row: V2.V2CardRow,
  tagsByCard: TagMap,
  acc: ReportAcc,
): Readonly<{ raw: Obj }> | undefined => {
  const [frontPair, backPair] = [splitBilingualPair(row.front), splitBilingualPair(row.back)];
  if (frontPair === null || backPair === null) {
    acc.skippedCards.push({ id: row.id, reason: 'malformed_v2_card' });
    return undefined;
  }
  const [[termCn, termEn], [defCn, defEn]] = [frontPair, backPair];
  const tags = tagsByCard.get(row.id) ?? [];
  return { raw: { kind: 'glossary', termCn, termEn, defCn, defEn, tags } };
};
const buildReadyVersionInput = (row: V2.V2CardRow): Readonly<{ raw: Obj }> => {
  const [sourceZh, translationsEn] = [collapseNewlines(row.front), splitUniqueLines(row.back)];
  const rawCat = row.label?.trim() ?? '';
  const syntacticCategory = VALID_CATEGORIES.has(rawCat) ? rawCat : 'Noun Phrase';
  return { raw: { kind: 'ready_version', sourceZh, translationsEn, syntacticCategory } };
};
const toRawCardInput = (
  row: V2.V2CardRow,
  tagsByCard: TagMap,
  snap: V2.V2ArchiveSnapshot,
  acc: ReportAcc,
): Readonly<{ raw: Obj; imageRef?: V2.V2ImageRef }> | undefined => {
  if (row.type === 'Daily Words') return buildDailyWordInput(row, snap, acc);
  if (row.type === 'Useful Expressions') return buildUsefulExpressionInput(row, acc);
  if (row.type === 'Glossary') return buildGlossaryInput(row, tagsByCard, acc);
  if (row.type === 'Ready Versions') return buildReadyVersionInput(row);
  return { raw: { kind: row.type } };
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
  const refs: V2.V2ImageRef[] = [];
  for (const { imageRef } of items) if (imageRef !== undefined) refs.push(imageRef);
  return V2.loadV2ImageAssets(opts.sqlitePath, refs);
};
const buildDbCardRow = ({ row, draft, blob }: EmbeddedCard, nowIso: string) => {
  const createdAt = resolveV2Timestamp(row.createdAt, nowIso);
  const updatedAt = resolveV2Timestamp(row.updatedAt, createdAt);
  const nextReviewDate = resolveV2Timestamp(row.nextReviewDate, createdAt);
  return {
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
    next_review_date: nextReviewDate,
    created_at: createdAt,
    updated_at: updatedAt,
    embedding_blob: blob,
  };
};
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
  logs: readonly MigratableReviewLog[],
  settings: Obj,
  nowIso: string,
): Res<number> => {
  const { tags, fields } = collectTaxonomy(items);
  for (const f of fields) {
    const ins = trx.insertInto('taxonomy_fields').values(f);
    await ins.onConflict((oc) => oc.columns(['domain', 'field']).doNothing()).execute();
  }
  for (const item of items)
    await trx.insertInto('cards').values(buildDbCardRow(item, nowIso)).execute();
  for (const tag of tags) await trx.insertInto('card_tags').values(tag).execute();
  const ids = items.map((p) => p.row.id);
  const synced = await syncCardsFts(trx, ids);
  if (!synced.ok) return synced;
  for (const r of logs) {
    const prev = {
      ...r.previousState,
      nextReviewDate: normalizeV2Timestamp(r.previousState.nextReviewDate),
    };
    const row = {
      id: r.id,
      card_id: r.cardId,
      rating: normalizeV2Rating(r.rating, r.isCorrect),
      is_correct: r.isCorrect ? 1 : 0,
      is_first_try: r.isFirstTry ? 1 : 0,
      reviewed_at: normalizeV2Timestamp(r.reviewDate),
      previous_state_json: serializePreviousState(prev),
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
const prepareMigrationCards = (
  snap: V2.V2ArchiveSnapshot,
  tagsByCard: TagMap,
  acc: ReportAcc,
): readonly PreparedCard[] => {
  const prepared: PreparedCard[] = [];
  for (const row of snap.cards) {
    const built = toRawCardInput(row, tagsByCard, snap, acc);
    if (built === undefined) continue;
    const valid = validateCreateCardInput(built.raw);
    if (!valid.ok) {
      acc.skippedCards.push({ id: row.id, reason: 'malformed_v2_card' });
      continue;
    }
    if (valid.value.kind === 'glossary' && valid.value.tags.length === 0) {
      acc.untaggedGlossaryIds.push(row.id);
    }
    prepared.push({
      row,
      draft: valid.value,
      ...(built.imageRef !== undefined ? { imageRef: built.imageRef } : {}),
    });
  }
  return prepared;
};
const partitionReviewLogs = (
  logs: readonly V2.V2ReviewLogRow[],
  importedIds: ReadonlySet<number>,
): readonly [readonly MigratableReviewLog[], readonly number[]] => {
  const [kept, skipped]: [MigratableReviewLog[], number[]] = [[], []];
  for (const l of logs) {
    if (importedIds.has(l.cardId) && l.previousState !== null) {
      kept.push({ ...l, previousState: l.previousState });
    } else {
      skipped.push(l.id);
    }
  }
  return [kept, skipped];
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
  const acc: ReportAcc = {
    skippedCards: [],
    normalizedNewlineCardIds: [],
    untaggedGlossaryIds: [],
    clearedImageRefs: [],
  };
  const prepared = prepareMigrationCards(snap, groupCardTags(snap.cardTags), acc);
  const images = await loadMigrationImages(prepared, opts);
  if (!images.ok) return images;
  const embedded = await embedCards(prepared, opts.embedBatch);
  if (!embedded.ok) return embedded;
  const nowIso = new Date().toISOString();
  const importedIds = new Set(prepared.map((p) => p.row.id));
  const [keptLogs, skippedReviewLogIds] = partitionReviewLogs(snap.reviewLogs, importedIds);
  const settings = mergeV2Settings(snap.sqliteSettings, snap.configSettings);
  const written = await db.runTransaction('v2_migrate', async (trx) => {
    const tagCount = await writeMigration(trx, embedded.value, keptLogs, settings, nowIso);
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
    skippedReviewLogIds: [...skippedReviewLogIds],
  });
};
