import { join } from 'node:path';
import type {
  IpcChannel,
  IpcChannelMap,
  StartupUpgradeStatus,
} from '../../../shared/contracts/ipc';
import { err, ok, type Result } from '../../../shared/contracts/result';
import * as Backup from '../../services/backup-service';
import * as Card from '../../services/card-service';
import * as Rev from '../../services/revision-service';
import { applyClozeLimits, invalidateClozeOnRequeue } from '../../services/revision-prefetch';
import * as Rewrite from '../../services/rewrite-service';
import * as Draft from '../../services/draft-matches';
import * as Search from '../../services/search-service';
import * as Settings from '../../services/settings-service';
import * as Tax from '../../services/taxonomy-service';
import type { DbHandle } from '../db/connection';
import { handleUpdaterControl, type UpdaterAction, type UpdaterOptions } from '../updater';
import type { FilePickerFn } from './file-picker';
import type { ParsedPayloads as P } from './schemas';

export type StartupUpgradeBridge = Readonly<{
  getStatus: () => StartupUpgradeStatus;
  retry: () => StartupUpgradeStatus;
}>;

export type WindowControlTarget = Readonly<{
  minimize: () => void;
  isMaximized: () => boolean;
  maximize: () => void;
  unmaximize: () => void;
  close: () => void;
}>;

export type HandlerContext = Readonly<{
  db: DbHandle;
  imagesDir: string;
  defaultBackupDir: string;
  windowControl: WindowControlTarget;
  filePicker?: FilePickerFn;
  startupUpgrade?: StartupUpgradeBridge;
  appVersion?: string;
  updaterOptions: () => UpdaterOptions;
  onWindowMaximized: (isMaximized: boolean) => void;
  cardOptions: Card.CardServiceOptions;
  searchOptions: Search.SearchServiceOptions;
  revisionOptions: Rev.RevisionServiceOptions;
  rewriteOptions: Rewrite.RewriteServiceOptions;
  settingsOptions: Settings.SettingsServiceOptions;
}>;

export type HandlerMap = {
  readonly [C in IpcChannel]: (payload: P[C]) => Promise<Result<IpcChannelMap[C]['res']>>;
};

const opt = <K extends string, V>(k: K, v: V | undefined) =>
  (v !== undefined ? { [k]: v } : {}) as Partial<Record<K, V>>;

const stripUndefined = <T extends Record<string, unknown>>(
  obj: T | undefined,
): { [K in keyof T]?: Exclude<T[K], undefined> } => {
  if (obj === undefined) return {};
  return Object.fromEntries(Object.entries(obj).filter(([, value]) => value !== undefined)) as {
    [K in keyof T]?: Exclude<T[K], undefined>;
  };
};

const buildCardHandlers = (c: HandlerContext) => ({
  'get-cards': (p: P['get-cards']) =>
    Card.getCards(c.db, {
      ...opt('kind', p?.kind),
      ...opt('state', p?.state),
      ...opt('tag', p?.tag),
    }),
  'query-library-cards': (p: P['query-library-cards']) =>
    Search.queryLibraryCards(c.db, stripUndefined(p), c.searchOptions),
  'get-card': (p: P['get-card']) => Card.getCard(c.db, p),
  'create-card': (p: P['create-card']) => Card.createCard(c.db, p, c.cardOptions),
  'update-card': async (p: P['update-card']) => {
    const result = await Card.updateCard(c.db, p, c.cardOptions);
    if (result.ok && result.value.kind === 'useful_expression') invalidateClozeOnRequeue(p.id);
    return result;
  },
  'delete-cards': (p: P['delete-cards']) => Card.deleteCards(c.db, p),
  'reset-cards-progress': (p: P['reset-cards-progress']) => Card.resetCardsProgress(c.db, p),
  'search-cards': (p: P['search-cards']) =>
    Search.searchCards(c.db, { query: p.query, ...opt('limit', p.limit) }, c.searchOptions),
  'match-draft': (p: P['match-draft']) => Draft.matchDraft(c.db, p, c.searchOptions),
  'refine-draft-matches': (p: P['refine-draft-matches']) =>
    Draft.refineMatches(c.db, p, c.settingsOptions),
  'find-similar-cards': (p: P['find-similar-cards']) =>
    Search.findSimilarCards(
      c.db,
      { text: p.text, ...opt('limit', p.limit), ...opt('excludeId', p.excludeId) },
      c.searchOptions,
    ),
  'get-random-cards': (p: P['get-random-cards']) =>
    Search.getRandomCards(c.db, { limit: p.limit, ...opt('kind', p.kind) }),
  'increment-card-counter': (p: P['increment-card-counter']) => Card.incrementCardCounter(c.db, p),
  'upload-local-image': (p: P['upload-local-image']) => Card.uploadLocalImage(c.imagesDir, p),
  'download-image': (p: P['download-image']) =>
    Card.downloadCardImage(c.imagesDir, p, c.cardOptions),
});

const buildRevisionAndAiHandlers = (c: HandlerContext) => ({
  'get-due-cards': (p: P['get-due-cards']) =>
    Rev.getDueCards(c.db, p?.limit !== undefined ? { limit: p.limit } : undefined),
  'review-card': (p: P['review-card']) => Rev.reviewCard(c.db, p),
  'undo-review': (p: P['undo-review']) => Rev.undoReview(c.db, p),
  'sync-revision-prefetch': (p: P['sync-revision-prefetch']) =>
    Rev.syncRevisionPrefetch(
      c.db,
      {
        upcomingCardIds: p.upcomingCardIds,
        ...opt('activeCardId', p.activeCardId),
        ...opt('resumePaused', p.resumePaused),
      },
      c.revisionOptions,
    ),
  'get-dashboard-stats': () => Rev.getDashboardStats(c.db),
  'generate-expression': (p: P['generate-expression']) =>
    Card.generateExpression(
      c.db,
      { expression: p.expression, ...opt('context', p.context) },
      c.cardOptions,
    ),
  'generate-daily-word': (p: P['generate-daily-word']) =>
    Card.generateDailyWord(
      c.db,
      {
        promptZh: p.promptZh,
        ...opt('imageFilename', p.imageFilename),
        ...opt('context', p.context),
      },
      { ...c.cardOptions, imagesDir: c.imagesDir },
    ),
  'generate-glossary': (p: P['generate-glossary']) =>
    Card.generateGlossary(c.db, { term: p.term, ...opt('context', p.context) }, c.cardOptions),
  'generate-ready-version': (p: P['generate-ready-version']) =>
    Card.generateReadyVersion(c.db, p, c.cardOptions),
  'generate-revision-cloze': (p: P['generate-revision-cloze']) =>
    Rev.generateRevisionCloze(
      c.db,
      { cardId: p.cardId, ...opt('forceRegenerate', p.forceRegenerate) },
      c.revisionOptions,
    ),
  'practice-essentials': (p: P['practice-essentials']) =>
    Rewrite.practiceEssentials(c.db, p, c.rewriteOptions),
  'practice-ai-version': (p: P['practice-ai-version']) =>
    Rewrite.practiceAiVersion(c.db, p, c.rewriteOptions),
  'practice-rewrite': (p: P['practice-rewrite']) =>
    Rewrite.practiceRewrite(c.db, p, c.rewriteOptions),
  'probe-rewrite-card': ({ limits, ...p }: P['probe-rewrite-card']) =>
    Rewrite.probeRewriteCard(c.db, { ...p, ...opt('limits', limits) }, c.rewriteOptions),
});

const buildSettingsAndTaxonomyHandlers = (c: HandlerContext) => ({
  'get-settings': () => Settings.getSettings(c.db, c.settingsOptions),
  'save-settings': async (p: P['save-settings']) => {
    const result = await Settings.saveSettings(c.db, p);
    if (result.ok && (p.clozeLookahead !== undefined || p.clozeConcurrency !== undefined)) {
      applyClozeLimits(result.value);
    }
    return result;
  },
  'validate-sketch-engine': (p: P['validate-sketch-engine']) =>
    Settings.validateSettingsSketchEngine(p),
  'validate-ai-api': (p: P['validate-ai-api']) => Settings.validateSettingsAiApi(p),
  'list-ai-models': (p: P['list-ai-models']) => Settings.listSettingsAiModels(p),
  'check-ai-balance': (p: P['check-ai-balance']) => Settings.checkAiBalance(p),
  'get-taxonomy-counts': () => Tax.getTaxonomyCounts(c.db),
  'upsert-taxonomy-field': (p: P['upsert-taxonomy-field']) =>
    Tax.upsertTaxonomyField(c.db, {
      domain: p.domain,
      field: p.field,
      ...opt('sortOrder', p.sortOrder),
    }),
  'delete-taxonomy-field': (p: P['delete-taxonomy-field']) =>
    Tax.deleteTaxonomyField(c.db, { domain: p.domain, ...opt('field', p.field) }),
  'reorder-taxonomy-fields': (p: P['reorder-taxonomy-fields']) =>
    Tax.reorderTaxonomyFields(c.db, p),
  'migrate-glossary-domain': (p: P['migrate-glossary-domain']) =>
    Tax.migrateGlossaryDomain(c.db, p),
  'migrate-glossary-field': (p: P['migrate-glossary-field']) =>
    Tax.migrateGlossaryField(c.db, {
      domain: p.domain,
      fromField: p.fromField,
      toField: p.toField,
      ...opt('targetDomain', p.targetDomain),
    }),
  'get-orphaned-glossary-tags': () => Tax.getOrphanedGlossaryTags(c.db),
  'batch-migrate-glossary-tags': (p: P['batch-migrate-glossary-tags']) =>
    Tax.batchMigrateGlossaryTags(c.db, p),
  'restore-default-taxonomy': () => Tax.restoreDefaultTaxonomy(c.db),
});

export function runWindowControl(
  c: Pick<HandlerContext, 'windowControl' | 'onWindowMaximized'>,
  action: P['window-control']['action'],
): Result<IpcChannelMap['window-control']['res']> {
  const w = c.windowControl;
  if (action === 'minimize') return (w.minimize(), ok({ isMaximized: w.isMaximized() }));
  if (action === 'close') return (w.close(), ok({ isMaximized: w.isMaximized() }));
  if (action === 'toggle-maximize') {
    if (w.isMaximized()) w.unmaximize();
    else w.maximize();
    const isMaximized = w.isMaximized();
    c.onWindowMaximized(isMaximized);
    return ok({ isMaximized });
  }
  return ok({ isMaximized: w.isMaximized() });
}

async function runUpdaterAction(
  c: HandlerContext,
  action: UpdaterAction,
): Promise<Result<IpcChannelMap['updater-control']['res']>> {
  const opts = c.updaterOptions();
  if (action !== 'check') return handleUpdaterControl({ action }, opts);
  const res = await Settings.getSettings(c.db, c.settingsOptions);
  if (!res.ok) return res;
  const autoDownload = res.value.settings.autoDownloadUpdates;
  return handleUpdaterControl({ action }, { ...opts, autoDownload });
}

const IDLE_UPGRADE: StartupUpgradeStatus = { status: 'idle' };

const pickFileNotReady = (): Promise<Result<Readonly<{ filePath: string | null }>>> =>
  Promise.resolve(
    err({
      code: 'FS_ARCHIVE_ERROR',
      action: 'read',
      message: 'Native file dialog is unavailable in this environment',
    }),
  );

const buildSystemHandlers = (c: HandlerContext) => ({
  'export-data': (p: P['export-data']) => {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const path = p?.destinationPath ?? join(c.defaultBackupDir, `${stamp}.wordie-backup.zip`);
    return Backup.exportBackup(c.db, c.imagesDir, path, undefined, c.appVersion);
  },
  'import-data': (p: P['import-data']) => Backup.importBackup(c.db, c.imagesDir, p.archivePath),
  'pick-file': (p: P['pick-file']) =>
    c.filePicker !== undefined
      ? c.filePicker({ mode: p.mode, ...opt('defaultPath', p.defaultPath) })
      : pickFileNotReady(),
  'get-startup-upgrade-status': () =>
    Promise.resolve(
      ok(c.startupUpgrade !== undefined ? c.startupUpgrade.getStatus() : IDLE_UPGRADE),
    ),
  'retry-startup-upgrade': () =>
    Promise.resolve(ok(c.startupUpgrade !== undefined ? c.startupUpgrade.retry() : IDLE_UPGRADE)),
  'clear-data': (p: P['clear-data']) => Backup.clearData(c.db, c.imagesDir, p),
  'window-control': (p: P['window-control']) => Promise.resolve(runWindowControl(c, p.action)),
  'updater-control': (p: P['updater-control']) => runUpdaterAction(c, p.action),
  ping: () => Promise.resolve(ok('pong' as const)),
});

export function buildHandlerMap(ctx: HandlerContext): HandlerMap {
  return {
    ...buildCardHandlers(ctx),
    ...buildRevisionAndAiHandlers(ctx),
    ...buildSettingsAndTaxonomyHandlers(ctx),
    ...buildSystemHandlers(ctx),
  };
}
