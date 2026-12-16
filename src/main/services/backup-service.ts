import { validateCreateCardInput, type NormalizedCardDraft } from '../../domain/cards';
import type { CardEntity, CreateCardInput } from '../../shared/contracts/cards';
import { err, ok, type Result } from '../../shared/contracts/result';
import type { DbHandle, DbTransaction } from '../boundary/db/connection';
import { serializeCardPayload, serializePreviousState } from '../boundary/db/mappers';
import * as Cards from '../boundary/db/repos/cards-repo';
import { listReviewLogs } from '../boundary/db/repos/review-logs-repo';
import { getAllSettings } from '../boundary/db/repos/settings-repo';
import { listTaxonomyCounts } from '../boundary/db/repos/taxonomy-repo';
import * as Archive from '../boundary/fs-archive/backup-archive';
import * as Images from '../boundary/fs-archive/images';

export type ExportBackupResult = Readonly<{
  archivePath: string;
  cardCount: number;
  imageCount: number;
}>;
export type ImportBackupResult = Readonly<{
  cardCount: number;
  tagCount: number;
  reviewLogCount: number;
  imageCount: number;
}>;
export type ClearDataResult = Readonly<{ cleared: true }>;

type PreparedCard = Readonly<{ card: CardEntity; draft: NormalizedCardDraft; blob: Buffer }>;
type Res<T> = Promise<Result<T>>;
const SECRETS = ['aiKey', 'sketchEngineKey'] as const;
const SECRET_SET = new Set<string>(SECRETS);

const stripSecrets = (entries: Readonly<Record<string, unknown>>) =>
  Object.fromEntries(
    Object.entries(entries).filter(
      ([k, v]) => k !== 'sketchCheckedAt' && !SECRET_SET.has(k) && v !== undefined,
    ),
  );

const toCreateInput = (c: CardEntity): CreateCardInput => {
  if (c.kind === 'useful_expression') {
    const { kind, languagePair, expression, definition, style, nuance } = c;
    const opt = nuance !== undefined ? { nuance } : {};
    return { kind, languagePair, expression, definition, style, ...opt };
  }
  if (c.kind === 'daily_word') {
    const { kind, languagePair, candidates, promptZh, imageFilename } = c;
    const p = promptZh !== undefined ? { promptZh } : {};
    const i = imageFilename !== undefined ? { imageFilename } : {};
    return { kind, languagePair, candidates, ...p, ...i };
  }
  if (c.kind === 'glossary') {
    const { kind, languagePair, termCn, termEn, defCn, defEn, tags } = c;
    return { kind, languagePair, termCn, termEn, defCn, defEn, tags };
  }
  const { kind, languagePair, sourceZh, translationsEn, syntacticCategory } = c;
  return { kind, languagePair, sourceZh, translationsEn, syntacticCategory };
};

const toCardRow = ({ card: c, draft: d, blob }: PreparedCard) => ({
  id: c.id,
  embedding_blob: blob,
  language_pair: d.languagePair,
  kind: d.kind,
  expression: d.expression,
  meaning: d.meaning,
  encounter_count: c.encounterCount,
  use_count: c.useCount,
  manual_review_count: c.manualReviewCount,
  state: c.state,
  repetitions: c.repetitions,
  interval_days: c.intervalDays,
  ease_factor: c.easeFactor,
  lapses: c.lapses,
  next_review_date: c.nextReviewDate,
  created_at: c.createdAt,
  updated_at: c.updatedAt,
  image_filename: d.kind === 'daily_word' ? (d.imageFilename ?? null) : null,
  payload_json: serializeCardPayload(d),
  syntactic_category: d.kind === 'ready_version' ? d.syntacticCategory : null,
  style: d.kind === 'useful_expression' ? d.style : null,
});

const buildCardRows = (
  cards: readonly CardEntity[],
  embById: ReadonlyMap<number, Float32Array>,
): Result<readonly Archive.BackupCardRow[]> => {
  const rows: Archive.BackupCardRow[] = [];
  for (const card of cards) {
    const v = embById.get(card.id);
    if (v === undefined) {
      const message = `Missing embedding for card ${String(card.id)}`;
      return err({ code: 'DB_ERROR', action: 'export_backup', message });
    }
    const embeddingBase64 = Buffer.from(v.buffer, v.byteOffset, v.byteLength).toString('base64');
    rows.push({ card, embeddingBase64 });
  }
  return ok(rows);
};

const loadImages = async (
  dir: string,
  cards: readonly CardEntity[],
): Res<readonly Images.ImageAsset[]> => {
  const names = new Set<string>();
  for (const c of cards) {
    if (c.kind === 'daily_word' && c.imageFilename !== undefined) names.add(c.imageFilename);
  }
  const assets: Images.ImageAsset[] = [];
  for (const filename of [...names].sort()) {
    const img = await Images.readLocalImage(dir, filename);
    if (!img.ok) return img;
    assets.push(img.value);
  }
  return ok(assets);
};

const prepareCards = (rows: readonly Archive.BackupCardRow[]): Result<readonly PreparedCard[]> => {
  const out: PreparedCard[] = [];
  for (const row of rows) {
    const draft = validateCreateCardInput(toCreateInput(row.card));
    if (!draft.ok) return draft;
    const blob = Buffer.from(row.embeddingBase64, 'base64');
    out.push({ card: row.card, draft: draft.value, blob });
  }
  return ok(out);
};
const wipeForImport = async (trx: DbTransaction): Promise<void> => {
  await trx.deleteFrom('cards_fts').execute();
  await trx.deleteFrom('review_logs').execute();
  await trx.deleteFrom('card_tags').execute();
  await trx.deleteFrom('cards').execute();
  await trx.deleteFrom('taxonomy_fields').execute();
  await trx.deleteFrom('settings').where('key', 'not in', SECRETS).execute();
};
const writeRows = async (
  trx: DbTransaction,
  prepared: readonly PreparedCard[],
  data: Archive.BackupData,
): Promise<void> => {
  for (const { domain, field, sortOrder: sort_order } of data.taxonomyFields) {
    await trx.insertInto('taxonomy_fields').values({ domain, field, sort_order }).execute();
  }
  for (const item of prepared) await trx.insertInto('cards').values(toCardRow(item)).execute();
  for (const { cardId: card_id, domain, field } of data.cardTags) {
    await trx.insertInto('card_tags').values({ card_id, domain, field }).execute();
  }
  for (const r of data.reviewLogs) {
    const row = {
      id: r.id,
      card_id: r.cardId,
      rating: r.rating,
      is_correct: r.isCorrect ? 1 : 0,
      is_first_try: r.isFirstTry ? 1 : 0,
      reviewed_at: r.reviewedAt,
      previous_state_json: serializePreviousState(r.previousState),
    };
    await trx.insertInto('review_logs').values(row).execute();
  }
  for (const [key, raw] of Object.entries(stripSecrets(data.settings))) {
    const row = { key, value: JSON.stringify(raw) };
    await trx.insertInto('settings').values(row).execute();
  }
};

export const exportBackup = async (
  db: DbHandle,
  imagesDir: string,
  archivePath: string,
  exportedAt = new Date().toISOString(),
  appVersion?: string,
): Res<ExportBackupResult> => {
  const [cardsR, embR, taxR, logsR, setR] = await Promise.all([
    Cards.listCards(db),
    Cards.listCardEmbeddings(db),
    listTaxonomyCounts(db),
    listReviewLogs(db),
    getAllSettings(db),
  ]);
  if (!cardsR.ok) return cardsR;
  if (!embR.ok) return embR;
  if (!taxR.ok) return taxR;
  if (!logsR.ok) return logsR;
  if (!setR.ok) return setR;
  const embMap = new Map(embR.value.map((r) => [r.id, r.embedding]));
  const cardRows = buildCardRows(cardsR.value, embMap);
  if (!cardRows.ok) return cardRows;
  const images = await loadImages(imagesDir, cardsR.value);
  if (!images.ok) return images;
  const cardTags = cardsR.value.flatMap((c) =>
    c.kind === 'glossary' ? c.tags.map((t) => ({ cardId: c.id, ...t })) : [],
  );
  const taxonomyFields = taxR.value.map((t) => ({
    domain: t.domain,
    field: t.field,
    sortOrder: t.sortOrder,
  }));
  const data: Archive.BackupData = {
    cards: cardRows.value,
    taxonomyFields,
    cardTags,
    reviewLogs: logsR.value,
    settings: stripSecrets(setR.value),
  };
  const arg = {
    exportedAt,
    ...(appVersion !== undefined ? { appVersion } : {}),
    data,
    images: images.value,
  };
  const written = await Archive.writeBackupArchive(archivePath, arg);
  if (!written.ok) return written;
  const { cardCount, imageFiles } = written.value;
  return ok({ archivePath, cardCount, imageCount: imageFiles.length });
};

export const importBackup = async (
  db: DbHandle,
  imagesDir: string,
  archivePath: string,
): Res<ImportBackupResult> => {
  const archived = await Archive.readBackupArchive(archivePath);
  if (!archived.ok) return archived;
  const { data, images } = archived.value;
  const prepared = prepareCards(data.cards);
  if (!prepared.ok) return prepared;
  return db.runTransaction('backup_import', async (trx) => {
    await wipeForImport(trx);
    await writeRows(trx, prepared.value, data);
    const ids = prepared.value.map((p) => p.card.id);
    const synced = await Cards.syncCardsFts(trx, ids);
    if (!synced.ok) return synced;
    const replaced = await Images.replaceLocalImages(imagesDir, images);
    if (!replaced.ok) return replaced;
    const [cardCount, tagCount] = [data.cards.length, data.cardTags.length];
    const [reviewLogCount, imageCount] = [data.reviewLogs.length, images.length];
    return ok({ cardCount, tagCount, reviewLogCount, imageCount });
  });
};

export const clearData = async (
  db: DbHandle,
  imagesDir: string,
  input: Readonly<{ confirm: boolean }>,
): Res<ClearDataResult> => {
  if (!input.confirm) {
    const message = 'Data clearing requires explicit confirmation';
    return err({ code: 'VALIDATION_ERROR', message, issues: [{ path: 'confirm', message }] });
  }
  const wiped = await Cards.clearAllCards(db);
  if (!wiped.ok) return wiped;
  const imgs = await Images.clearLocalImages(imagesDir);
  return imgs.ok ? ok({ cleared: true }) : imgs;
};
