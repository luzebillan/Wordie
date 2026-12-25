import { selectPrefetchTargets } from '../../domain/srs';
import type { UsefulExpressionCard } from '../../shared/contracts/cards';
import type { DomainError } from '../../shared/contracts/errors';
import type {
  IpcChannelMap,
  RevisionCloze,
  RevisionClozeEntry,
  RevisionClozeEvent,
  RevisionPrefetchSnapshot,
} from '../../shared/contracts/ipc';
import { err, ok, type Result } from '../../shared/contracts/result';
import type { AppSettings } from '../../shared/contracts/settings';
import { createLogger, failureFields } from '../../shared/logger';
import type { DbHandle } from '../boundary/db/connection';
import { recentClozeHistory } from '../boundary/db/repos/cloze-history-repo';
import { getCardById, listCards } from '../boundary/db/repos/cards-repo';
import { DEFAULT_SETTINGS, loadAppSettings } from './settings-service';
import { clozeEvidence, needsSketch, sketchError, type Evidence } from './revision-corpus';
import { generateExercise, ready, isModelPause } from './revision-exercise';
import { SketchSchedule, temporarySketchFailure } from './sketch-schedule';

const logger = createLogger('revision-prefetch');
type Sync = IpcChannelMap['sync-revision-prefetch']['req'];
type PrefetchOptions = Readonly<{
  clozeTimeoutMs?: number;
  promptsDir?: string;
  onEvent?: (event: RevisionClozeEvent) => void;
}>;
type Output = Result<RevisionCloze>;
type Target = {
  card: UsefulExpressionCard;
  epoch: number;
  db: DbHandle;
  options: PrefetchOptions | undefined;
  queuedAt: number;
};
type Job = Target & { waiters: ((result: Output) => void)[] };
type Prepared = { job: Job; evidence: Evidence; history: readonly string[]; settings: AppSettings };
const cancelled: Output = err({
  code: 'CONFLICT_ERROR',
  reason: 'stale_cloze',
  message: 'This exercise is no longer current.',
});

class RevisionQueue {
  private epochs = new Map<number, number>();
  private cache = new Map<number, RevisionClozeEntry>();
  private targets: Target[] = [];
  private direct: Job[] = [];
  private running = new Set<Job>();
  private prepared: Prepared[] = [];
  private models = 0;
  private activeId: number | undefined;
  private modelPause: DomainError | undefined;
  private sketch = new SketchSchedule();
  private settings: AppSettings = DEFAULT_SETTINGS;
  private wake: ReturnType<typeof setTimeout> | undefined;
  private idle: (() => void)[] = [];
  private disposed = false;
  private version = 0;
  private onEvent: PrefetchOptions['onEvent'];

  private epoch(id: number) {
    return this.epochs.get(id) ?? 0;
  }
  private current(job: Target) {
    return !this.disposed && job.epoch === this.epoch(job.card.id);
  }
  private get pause() {
    if (this.modelPause) return this.modelPause;
    if (needsSketch(this.settings) && !this.settings.allowAiOnlyFallback) return this.sketch.paused;
    return undefined;
  }
  private store(job: Job, entry: RevisionClozeEntry) {
    if (!this.current(job)) return;
    this.cache.set(entry.cardId, entry);
    (job.options?.onEvent ?? this.onEvent)?.({ type: 'entry-updated', entry });
  }
  private evict(eligible: (e: DomainError, id: number) => boolean) {
    for (const [id, entry] of this.cache) {
      if (entry.status !== 'failed' || !eligible(entry.error, id)) continue;
      this.cache.delete(id);
      this.onEvent?.({ type: 'entry-removed', cardId: id, epoch: entry.epoch });
    }
  }
  private resumeIfPaused() {
    if (this.pause && (this.modelPause || !this.sketch.active)) this.resume();
  }
  private probe() {
    // Keep other failed cards visible until this lookup confirms recovery.
    const target = this.targets.find((t) => {
      const e = this.cache.get(t.card.id);
      return e?.status === 'failed' && temporarySketchFailure(e.error);
    });
    if (!target && !this.next()) return;
    this.sketch.resume();
    if (target) this.evict((_, id) => target.card.id === id);
    this.publishPause();
    this.pump();
  }
  private resume() {
    if (this.modelPause) {
      this.modelPause = undefined;
      this.evict(isModelPause);
    } else if (this.sketch.paused) {
      this.sketch.resume();
      this.evict(
        (e) =>
          temporarySketchFailure(e) ||
          (e.code === 'EXTERNAL_API_ERROR' &&
            e.statusCode !== undefined &&
            [401, 402, 403, 429].includes(e.statusCode)),
      );
    }
    this.publishPause();
  }
  private publishPause() {
    const error = this.pause;
    this.onEvent?.(error ? { type: 'circuit-paused', error } : { type: 'circuit-resumed' });
    logger.info('Revision circuit changed', {
      stage: this.modelPause ? 'generate-revision-exercise' : 'sketch_engine',
      paused: !!error,
    });
  }
  configure(settings: AppSettings) {
    const before = this.pause;
    const changed =
      this.settings.sketchEngineKey !== settings.sketchEngineKey ||
      this.settings.sketchEngineUrl !== settings.sketchEngineUrl;
    this.settings = settings;
    if (changed) this.sketch = new SketchSchedule();
    this.settingsChanged(before);
  }
  private settingsChanged(before: DomainError | undefined) {
    const settings = this.settings;
    if (before && !this.pause) {
      this.evict((e) => e.code === 'EXTERNAL_API_ERROR' && e.sketchReason !== 'sketch_no_match');
      this.publishPause();
    }
    const limit = settings.clozeLookahead ?? Infinity;
    const offset = this.targets[0]?.card.id === this.activeId ? 1 : 0;
    this.targets.splice(limit + offset);
  }

  async sync(
    db: DbHandle,
    input: Sync,
    options?: PrefetchOptions,
  ): Promise<Result<RevisionPrefetchSnapshot>> {
    const version = ++this.version;
    const { activeCardId, upcomingCardIds } = input;
    const ids = activeCardId === undefined ? upcomingCardIds : [activeCardId, ...upcomingCardIds];
    const cards = await listCards(db, { ids: [...new Set(ids)] });
    if (!cards.ok) return cards;
    const config = await loadAppSettings(db);
    if (!config.ok) return config;
    if (version === this.version && !this.disposed) {
      this.onEvent = options?.onEvent;
      this.configure(config.value);
      this.activeId = activeCardId;
      const byId = new Map<number, UsefulExpressionCard>();
      for (const c of cards.value) if (c.kind === 'useful_expression') byId.set(c.id, c);
      this.replaceWindow(db, input, byId, options);
      if (input.resumePaused === true) this.resumeIfPaused();
      if (input.retryFailed === true && !this.pause) this.retryBatch(byId);
      this.pump();
    }
    return this.snapshot();
  }
  private snapshot(): Result<RevisionPrefetchSnapshot> {
    const pauseError = this.pause;
    return ok({
      entries: [...this.cache.values()],
      circuitPaused: !!pauseError,
      ...(pauseError && { pauseError }),
    });
  }
  private replaceWindow(
    db: DbHandle,
    { upcomingCardIds, activeCardId }: Sync,
    byId: Map<number, UsefulExpressionCard>,
    options?: PrefetchOptions,
  ) {
    const ids = selectPrefetchTargets(
      upcomingCardIds,
      (id) => byId.has(id),
      activeCardId,
      this.settings.clozeLookahead ?? Infinity,
    );
    this.targets = [];
    for (const id of ids) {
      const card = byId.get(id);
      if (card)
        this.targets.push({ db, card, options, epoch: this.epoch(id), queuedAt: Date.now() });
    }
  }
  private retryBatch(cards: Map<number, UsefulExpressionCard>) {
    this.evict(
      (e, id) =>
        cards.has(id) && !(e.code === 'EXTERNAL_API_ERROR' && e.sketchReason === 'sketch_no_match'),
    );
  }

  async request(
    db: DbHandle,
    id: number,
    force: boolean,
    options?: PrefetchOptions,
  ): Promise<Output> {
    const epoch = this.epoch(id);
    const card = await getCardById(db, id);
    if (!card.ok) return card;
    if (card.value.kind !== 'useful_expression') {
      const message = 'Cloze generation is only supported for useful_expression cards';
      return err({ code: 'VALIDATION_ERROR', issues: [{ path: 'cardId', message }], message });
    }
    const config = await loadAppSettings(db);
    if (!config.ok) return config;
    if (epoch !== this.epoch(id) || this.disposed) return cancelled;
    return this.enqueueDirect(
      { db, card: card.value, epoch, options, queuedAt: Date.now() },
      force,
      config.value,
    );
  }
  private enqueueDirect(
    target: Target,
    force: boolean,
    settings: AppSettings,
  ): Promise<Output> | Output {
    const {
      card: { id },
      epoch,
      options,
    } = target;
    const cached = this.cache.get(id);
    if (!force && cached?.status === 'ready') return ready(cached.cloze);
    const existing = [...this.running, ...this.direct].find(
      (j) => j.card.id === id && j.epoch === epoch,
    );
    if (existing) return new Promise<Output>((resolve) => existing.waiters.push(resolve));
    this.onEvent = options?.onEvent ?? this.onEvent;
    this.configure(settings);
    if (force && !this.modelPause && !this.sketch.cooldown) this.resumeIfPaused();
    if (this.pause) return err(this.pause);
    return new Promise<Output>((resolve) => {
      const job: Job = { ...target, waiters: [resolve] };
      this.direct.push(job);
      this.pending(job);
      this.pump();
    });
  }
  private pending(job: Job) {
    this.store(job, { cardId: job.card.id, epoch: job.epoch, status: 'pending' });
  }

  private next() {
    return this.direct[0] ?? this.targets.find((t) => !this.cache.has(t.card.id));
  }
  private foreground(t: Target) {
    return t.card.id === this.activeId || this.direct[0] === t;
  }
  private schedule(ms: number, probe = false) {
    this.wake = setTimeout(
      () => {
        this.wake = undefined;
        if (probe && this.sketch.cooldown === 0) this.probe();
        else this.pump();
      },
      Math.min(ms, 2147483647),
    );
  }
  private paused(error: DomainError) {
    for (const job of this.direct.splice(0)) this.finish(job, err(error));
    if (
      !this.modelPause &&
      !this.sketch.active &&
      this.sketch.automaticProbe &&
      this.targets.length > 0
    )
      this.schedule(this.sketch.cooldown, true);
  }
  pump() {
    if (this.disposed) return;
    clearTimeout(this.wake);
    this.wake = undefined;
    this.startModels();
    if (this.pause) this.paused(this.pause);
    else this.startLookups();
    this.notifyIdle();
  }
  private notifyIdle() {
    if (!this.running.size && (!this.wake || this.pause)) {
      for (const resolve of this.idle.splice(0)) resolve();
    }
  }
  private lookupDelay(target: Target, lookup: SketchSchedule | undefined) {
    const foreground = this.foreground(target);
    // Limit prepared work while keeping the current front independent of background I/O.
    const extra = lookup ? (foreground ? 2 : 1) : 0;
    if (this.running.size >= this.settings.clozeConcurrency + extra) return Infinity;
    return lookup?.wait(foreground) ?? 0;
  }
  private lookupSchedule() {
    if (!needsSketch(this.settings)) return;
    const sketch = this.sketch;
    if (sketch.automaticProbe && !sketch.cooldown && !sketch.active) sketch.resume();
    return sketch;
  }
  private startLookups() {
    for (let target = this.next(); target; target = this.next()) {
      const sketch = this.lookupSchedule();
      const fallback = sketch?.paused;
      const lookup = fallback ? undefined : sketch;
      const wait = this.lookupDelay(target, lookup);
      if (wait === Infinity) return;
      if (wait > 0) {
        this.schedule(wait);
        return;
      }
      const job = this.direct.shift() ?? { ...target, waiters: [] };
      this.running.add(job);
      if (!job.waiters.length) this.pending(job);
      if (lookup) lookup.active++;
      void this.prepare(job, lookup, fallback?.sketchReason);
    }
  }

  private async prepare(
    job: Job,
    lookup: SketchSchedule | undefined,
    skipped: Evidence['fallback'],
  ) {
    const settings = this.settings;
    const history = await recentClozeHistory(job.db, job.card.id);
    if (!history.ok || !this.current(job)) {
      if (lookup) lookup.active--;
      this.finish(job, history.ok ? cancelled : history);
      this.pump();
      return;
    }
    const started = performance.now();
    const queueMs = Date.now() - job.queuedAt;
    const evidence: Evidence = skipped
      ? { lines: [], fallback: skipped }
      : await clozeEvidence(settings, job.card.expression, { previous: history.value.corpus });
    if (lookup) {
      lookup.active--;
      if (lookup === this.sketch && !this.disposed)
        this.lookupFinished(lookup, evidence, started, queueMs);
    }
    const { fallback, statusCode, retryAfterMs } = evidence;
    if (!this.current(job)) this.finish(job, cancelled);
    else if (fallback && !settings.allowAiOnlyFallback)
      this.finish(job, err(sketchError(fallback, statusCode, retryAfterMs)));
    else this.prepared.push({ job, evidence, history: history.value.exercise, settings });
    this.pump();
  }

  private lookupFinished(
    lookup: SketchSchedule,
    evidence: Evidence,
    started: number,
    queueMs: number,
  ) {
    const wasPaused = lookup.paused;
    if (lookup.complete(evidence)) this.evict(temporarySketchFailure);
    const elapsedMs = Math.round(performance.now() - started);
    const notable =
      evidence.fallback !== undefined ||
      lookup.paused !== undefined ||
      evidence.lines.length === 0 ||
      elapsedMs >= 1500;
    const payload = {
      stage: 'sketch_engine',
      elapsedMs,
      queueMs,
      cooldownMs: lookup.cooldown,
      inFlight: lookup.active + 1,
      paused: lookup.paused !== undefined,
      ...(evidence.statusCode !== undefined ? { statusCode: evidence.statusCode } : {}),
      ...(evidence.fallback !== undefined ? { reason: evidence.fallback } : {}),
      matched: evidence.lines.length,
    };
    if (notable) logger.info('Revision corpus lookup', payload);
    else logger.debug('Revision corpus lookup', payload);
    if (!wasPaused && !this.modelPause && this.pause) this.publishPause();
  }

  private startModels() {
    while (this.models < this.settings.clozeConcurrency && this.prepared.length) {
      const priority = this.prepared.findIndex(
        (p) => p.job.card.id === this.activeId || p.job.waiters.length > 0,
      );
      const item = this.prepared.splice(Math.max(0, priority), 1)[0];
      if (!item) break;
      const { job, evidence, settings, history } = item;
      if (this.modelPause || !this.current(job)) {
        this.finish(job, this.modelPause ? err(this.modelPause) : cancelled);
        continue;
      }
      this.models++;
      void generateExercise(job.db, job.card, settings, evidence, history, job.options, () =>
        this.current(job),
      ).then((result) => {
        this.models--;
        if (!result.ok && isModelPause(result.error) && !this.modelPause && this.current(job)) {
          this.modelPause = result.error;
          this.publishPause();
        }
        this.finish(job, result);
        this.pump();
      });
    }
  }
  private finish(job: Job, result: Output) {
    this.running.delete(job);
    const key = { cardId: job.card.id, epoch: job.epoch };
    if (result.ok) this.store(job, { ...key, status: 'ready', cloze: result.value });
    else {
      if (!job.waiters.length)
        logger.warn('Revision cloze prefetch failed', {
          channel: 'sync-revision-prefetch',
          stage: 'prefetch',
          elapsedMs: Date.now() - job.queuedAt,
          ...failureFields(result.error),
        });
      this.store(job, { ...key, status: 'failed', error: result.error });
    }
    for (const resolve of job.waiters) resolve(this.current(job) ? result : cancelled);
  }

  invalidate(id: number) {
    this.version++;
    this.epochs.set(id, this.epoch(id) + 1);
    this.cache.delete(id);
    this.onEvent?.({ type: 'entry-removed', cardId: id, epoch: this.epoch(id) - 1 });
    this.targets = this.targets.filter((t) => t.card.id !== id);
    this.direct = this.direct.filter((job) => {
      if (job.card.id !== id) return true;
      this.finish(job, cancelled);
      return false;
    });
    this.pump();
  }
  dispose() {
    this.disposed = true;
    clearTimeout(this.wake);
    for (const job of [...this.direct, ...this.running]) this.finish(job, cancelled);
    for (const resolve of this.idle) resolve();
  }
  async flush() {
    if (this.running.size || (this.wake && !this.pause))
      await new Promise<void>((resolve) => this.idle.push(resolve));
  }
}

let scheduler = new RevisionQueue();
export function applyClozeLimits(settings: AppSettings) {
  scheduler.configure(settings);
  scheduler.pump();
}
export function resetPrefetchState() {
  scheduler.dispose();
  scheduler = new RevisionQueue();
}
export function invalidateCloze(id: number) {
  scheduler.invalidate(id);
}
export const flushRevisionPrefetch = () => scheduler.flush();
export const generateClozeForCard = (
  db: DbHandle,
  id: number,
  force: boolean,
  options?: PrefetchOptions,
) => scheduler.request(db, id, force, options);
export const syncPrefetchQueue = (db: DbHandle, input: Sync, options?: PrefetchOptions) =>
  scheduler.sync(db, input, options);
