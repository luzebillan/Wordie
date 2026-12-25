import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { startDiagnostics } from '../../src/main/boundary/fs-archive/diagnostics';
import { setLogSink } from '../../src/shared/logger';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createNewCardDefaults } from '../../src/domain/cards';
import { openDatabase } from '../../src/main/boundary/db/connection';
import * as H from '../../src/main/boundary/ipc-handlers';
import { resetUpdaterState, type UpdaterDriver } from '../../src/main/boundary/updater';
import * as Rev from '../../src/main/services/revision-service';
import type { CreateCardInput } from '../../src/shared/contracts/cards';
import type { IpcChannel, IpcChannelMap, UpdaterEvent } from '../../src/shared/contracts/ipc';
import { err, ok, type Result } from '../../src/shared/contracts/result';

const EXPECTED_CHANNELS = (
  'get-cards query-library-cards get-card create-card update-card delete-cards reset-cards-progress search-cards ' +
  'match-draft refine-draft-matches find-similar-cards get-random-cards increment-card-counter upload-local-image download-image ' +
  'get-due-cards review-card undo-review sync-revision-prefetch get-dashboard-stats ' +
  'generate-expression generate-daily-word generate-glossary generate-ready-version ' +
  'generate-revision-cloze practice-essentials practice-ai-version practice-rewrite ' +
  'probe-rewrite-card ' +
  'get-settings save-settings validate-sketch-engine validate-ai-api list-ai-models check-ai-balance ' +
  'get-taxonomy-counts ' +
  'upsert-taxonomy-field delete-taxonomy-field reorder-taxonomy-fields migrate-glossary-domain ' +
  'migrate-glossary-field get-orphaned-glossary-tags batch-migrate-glossary-tags ' +
  'restore-default-taxonomy export-data ' +
  'import-data pick-file clear-data ' +
  'window-control updater-control open-logs get-app-info ping'
).split(' ') as readonly IpcChannel[];
const LEGACY =
  'ai-rewrite-practice open-win get-card-entity get-card-entities import-v2-archive get-startup-upgrade-status retry-startup-upgrade'.split(
    ' ',
  );
const UE_A = { kind: 'useful_expression', expression: 'break new ground', definition: 'pioneer' };
const UE_CARD = { ...UE_A, style: 'Formal' } as CreateCardInput;
const GL_A = { kind: 'glossary', termCn: '量子退火', termEn: 'quantum annealing', defCn: '量子' };
const GL_TAG = { domain: 'Physics', field: 'Computing' };
const GLOSS_CARD = { ...GL_A, defEn: 'quantum opt', tags: [GL_TAG] } as CreateCardInput;
const PNG_BYTES = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
const cleanupFns: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  setLogSink(undefined);
  await Rev.flushRevisionPrefetch();
  Rev.resetRevisionState();
  resetUpdaterState();
  for (const fn of cleanupFns.splice(0).reverse()) await fn();
});
const okVal = <T>(r: Result<T>): T => {
  if (!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`);
  return r.value;
};
const errCode = <T>(r: Result<T>): string => (r.ok ? 'UNEXPECTED_OK' : r.error.code);
const unitVec = (slot: number): Float32Array => {
  const vec = new Float32Array(384);
  return ((vec[slot % 384] = 1), vec);
};
const makeDrivers = () => {
  const winState = { minimized: 0, maximized: false, closed: 0 };
  const windowControl: H.WindowControlTarget = {
    minimize: () => void (winState.minimized += 1),
    isMaximized: () => winState.maximized,
    maximize: () => void (winState.maximized = true),
    unmaximize: () => void (winState.maximized = false),
    close: () => void (winState.closed += 1),
  };
  let emit: ((event: UpdaterEvent) => void) | undefined;
  let unsubs = 0;
  const updater: UpdaterDriver = {
    currentVersion: '3.0.0',
    autoDownload: false,
    checkForUpdates: () => Promise.resolve({ updateAvailable: true, version: '3.1.0' }),
    downloadUpdate: () => Promise.resolve(),
    quitAndInstall: () => undefined,
    onEvent: (fn) => ((emit = fn), () => void ((unsubs += 1), (emit = undefined))),
  };
  const fire = (ev: UpdaterEvent) => emit?.(ev);
  return { winState, windowControl, updater, fire, unsubs: () => unsubs };
};
function createHarness(embedBatch?: H.IpcHandlerDeps['embedBatch'], filePicker?: H.FilePickerFn) {
  const [db, tempDir] = [okVal(openDatabase(':memory:')), mkdtempSync(join(tmpdir(), 'w-ipc-'))];
  const handlers = new Map<string, (e: unknown, p: unknown) => Promise<unknown>>();
  const drv = makeDrivers();
  const pushed: Array<{ channel: H.PushChannelName; payload: unknown }> = [];
  const defEmb: NonNullable<H.IpcHandlerDeps['embedBatch']> = (xs) =>
    Promise.resolve(ok(xs.map((_, i) => unitVec(i))));
  const dispose = H.registerIpcHandlers(
    { handle: (c, f) => void handlers.set(c, f), removeHandler: (c) => void handlers.delete(c) },
    {
      db,
      imagesDir: join(tempDir, 'images'),
      defaultBackupDir: join(tempDir, 'backups'),
      openLogs: () => Promise.resolve(ok({ opened: true })),
      windowControl: drv.windowControl,
      ...(filePicker !== undefined ? { filePicker } : {}),
      updater: drv.updater,
      sendEvent: (channel, payload) => void pushed.push({ channel, payload }),
      embedBatch: embedBatch ?? defEmb,
    },
  );
  cleanupFns.push(async () => {
    dispose();
    if (db.sqlite.open) await db.close();
    rmSync(tempDir, { recursive: true, force: true });
  });
  const callRaw = async (ch: string, payload?: unknown): Promise<Result<unknown>> => {
    const fn = handlers.get(ch);
    if (fn === undefined) throw new Error(`Missing handler: ${ch}`);
    return (await fn({}, payload)) as Result<unknown>;
  };
  const call = <C extends IpcChannel>(ch: C, p?: unknown) =>
    callRaw(ch, p) as Promise<Result<IpcChannelMap[C]['res']>>;
  const run = async <C extends IpcChannel>(ch: C, p?: unknown) => okVal(await call(ch, p));
  const fail = async (ch: string, p?: unknown) => errCode(await callRaw(ch, p));
  return { db, handlers, call, run, fail, winState: drv.winState, pushed, tempDir, dispose, drv };
}
describe('IPC registration, ping, window, and updater controls', () => {
  it('registers all 53 channels verbatim, omits legacy channels, and disposes cleanly', () => {
    const h = createHarness();
    expect([H.IPC_CHANNELS.length, h.handlers.size]).toEqual([53, 53]);
    expect([...H.IPC_CHANNELS].sort()).toStrictEqual([...EXPECTED_CHANNELS].sort());
    const p0 = { windowMaximized: 'window-maximized', updaterEvent: 'updater-event' };
    expect(H.PUSH_CHANNELS).toStrictEqual({ ...p0, revisionClozeEvent: 'revision-cloze-event' });
    for (const ch of EXPECTED_CHANNELS) expect(h.handlers.has(ch)).toBe(true);
    for (const ch of LEGACY) expect(h.handlers.has(ch)).toBe(false);
    h.dispose();
    expect(h.handlers.size).toBe(0);
  });
  it('handles ping, pick-file, window-control, updater-control, and push forwarding', async () => {
    const h = createHarness(undefined, (req) =>
      Promise.resolve(ok({ filePath: req.mode === 'open-image' ? '/tmp/a.png' : null })),
    );
    expect(await h.run('open-logs')).toEqual({ opened: true });
    expect(await h.fail('open-logs', { path: 'other' })).toBe('VALIDATION_ERROR');
    const appInfo = await h.run('get-app-info');
    expect(appInfo).toMatchObject({
      appVersion: '3.0.0',
      isPackaged: false,
      platform: process.platform,
      arch: process.arch,
      dataVersion: 3,
      logs: { fileCount: 0, totalBytes: 0, retentionDays: 14 },
    });
    expect(await h.fail('get-app-info', { extra: true })).toBe('VALIDATION_ERROR');
    const p1 = (await h.run('pick-file', { mode: 'open-image' })).filePath;
    const p2 = (await h.run('pick-file', { mode: 'save-backup' })).filePath;
    const sys = [await h.run('ping'), p1, p2];
    expect(sys).toEqual(['pong', '/tmp/a.png', null]);
    const flags: boolean[] = [];
    for (const action of ['is-maximized', 'toggle-maximize', 'toggle-maximize'] as const)
      flags.push((await h.run('window-control', { action })).isMaximized);
    for (const action of ['minimize', 'close'] as const) await h.run('window-control', { action });
    expect(flags).toEqual([false, true, false]);
    expect(h.winState).toStrictEqual({ minimized: 1, maximized: false, closed: 1 });
    const ver = await h.run('updater-control', { action: 'get-version' });
    await h.run('save-settings', { autoDownloadUpdates: true });
    const chk = await h.run('updater-control', { action: 'check' });
    expect(h.drv.updater.autoDownload).toBe(true);
    expect([ver.version, chk.version, chk.updateAvailable]).toEqual(['3.0.0', '3.1.0', true]);
    for (const action of ['start-download', 'cancel-download', 'quit-and-install'] as const)
      await h.run('updater-control', { action });
    const ev: UpdaterEvent = { type: 'download-progress', percent: 42 };
    h.drv.fire(ev);
    expect(h.pushed).toContainEqual({ channel: 'updater-event', payload: ev });
    h.dispose();
    expect(h.drv.unsubs()).toBeGreaterThanOrEqual(1);
  });
});
describe('card CRUD, search, similarity, counters, and images', () => {
  it('runs card CRUD, counters, search, similarity, random, reset, and delete', async () => {
    const h = createHarness();
    const card = await h.run('create-card', UE_CARD);
    const got = await h.run('get-card', { id: card.id });
    const list = await h.run('get-cards', { kind: 'useful_expression' });
    expect([got.expression, list.length]).toEqual(['break new ground', 1]);
    const upd = await h.run('update-card', { id: card.id, patch: { ...UE_CARD, definition: 'n' } });
    for (const counter of ['encounterCount', 'useCount', 'manualReviewCount'] as const)
      await h.run('increment-card-counter', { id: card.id, counter });
    const b = await h.run('get-card', { id: card.id });
    const ctrs = [upd.meaning, b.encounterCount, b.useCount, b.manualReviewCount];
    expect(ctrs).toEqual(['n', 1, 1, 1]);
    const srch = await h.run('search-cards', { query: 'ground', limit: 5 });
    const sim = await h.run('find-similar-cards', { text: 'pioneer', limit: 5 });
    const rnd = await h.run('get-random-cards', { limit: 3 });
    expect([srch.length, sim[0]?.card.id, rnd.length]).toEqual([1, card.id, 1]);
    const rst = await h.run('reset-cards-progress', { ids: [card.id] });
    const after = await h.run('get-card', { id: card.id });
    expect([rst.resetCount, after.state]).toEqual([1, createNewCardDefaults(upd.updatedAt).state]);
    expect((await h.run('delete-cards', { ids: [card.id] })).deletedCount).toBe(1);
  });

  it('preserves embedder_unavailable degraded flag, uploads images, and maps bad paths', async () => {
    let offline = false;
    const eErr = err({ code: 'EMBEDDER_ERROR' as const, modelId: 'M1', cause: 'o', message: 'o' });
    const h = createHarness((xs) =>
      Promise.resolve(offline ? eErr : ok(xs.map((_, i) => unitVec(i)))),
    );
    await h.run('create-card', UE_CARD);
    offline = true;
    const deg = await h.call('find-similar-cards', { text: 'ground', limit: 5 });
    expect(deg.ok && deg.degraded).toStrictEqual(['embedder_unavailable']);
    const imgSrc = join(h.tempDir, 'sample.png');
    writeFileSync(imgSrc, PNG_BYTES);
    const up = await h.run('upload-local-image', { sourcePath: imgSrc });
    expect(up.imageFilename).toMatch(/^img_\d{13}_[0-9a-f]{8}\.png$/);
    const dlErr = await h.fail('download-image', { url: 'ftp://bad.test/a.png' });
    expect(dlErr).toBe('VALIDATION_ERROR');
  });
});
describe('revision, cloze prefetch push events, and dashboard stats', () => {
  it('runs due queue, review-card, undo-review, stats, and prefetch push events', async () => {
    const h = createHarness();
    const card = await h.run('create-card', UE_CARD);
    const due = await h.run('get-due-cards', { limit: 10 });
    const st0 = await h.run('get-dashboard-stats');
    const init = [due.length, st0.totalCards, st0.dueCount, st0.reviewedTodayCount];
    expect(init).toEqual([1, 1, 1, 0]);
    const rev = await h.run('review-card', { id: card.id, rating: 'good' });
    const st1 = await h.run('get-dashboard-stats');
    const sum = [rev.rating, rev.requeueInSession, rev.card.state, st1.reviewedTodayCount];
    expect(sum).toEqual(['good', false, 2, 1]);
    const undone = await h.run('undo-review', { reviewLogId: rev.reviewLogId });
    expect([undone.state, (await h.run('get-dashboard-stats')).reviewedTodayCount]).toEqual([0, 0]);
    const pf = { upcomingCardIds: [card.id], activeCardId: card.id };
    startDiagnostics(h.tempDir, {
      appVersion: '3.8.1',
      onFailure: () => {
        throw new Error('Log failure');
      },
    });
    expect(await h.fail('sync-revision-prefetch', { ...pf, retryFailed: 'true' })).toBe(
      'VALIDATION_ERROR',
    );
    const snap = await h.run('sync-revision-prefetch', { ...pf, retryFailed: true });
    await Rev.flushRevisionPrefetch();
    const logFile = readdirSync(h.tempDir).find((name) => name.endsWith('.jsonl'));
    expect(logFile).toBeDefined();
    const log = readFileSync(join(h.tempDir, logFile ?? ''), 'utf8');
    expect(log).toContain('"channel":"sync-revision-prefetch"');
    expect(log).toContain('"code":"LLM_UNCONFIGURED"');
    expect(log).toContain('"stage":"prefetch"');
    expect(log).toMatch(/"elapsedMs":\d+/u);
    const hasEv = h.pushed.some((e) => e.channel === 'revision-cloze-event');
    const cErr = await h.fail('generate-revision-cloze', { cardId: card.id });
    expect([Array.isArray(snap.entries), hasEv, cErr]).toEqual([true, true, 'LLM_UNCONFIGURED']);
  });
});
describe('taxonomy, settings, and backup round-trip', () => {
  it('handles full taxonomy lifecycle, settings, and export/clear/import round-trip', async () => {
    const h = createHarness();
    for (const field of ['Computing', 'Optics'])
      await h.run('upsert-taxonomy-field', { domain: 'Physics', field });
    const gl = await h.run('create-card', GLOSS_CARD);
    const items = [
      { domain: 'Physics', field: 'Optics', sortOrder: 0 },
      { domain: 'Physics', field: 'Computing', sortOrder: 1 },
    ];
    const mF = { domain: 'Physics', fromField: 'Computing', toField: 'Quantum' };
    const mD = { fromDomain: 'Physics', toDomain: 'Science' };
    const del = { domain: 'Science', field: 'Optics' };
    const taxA = [
      (await h.run('get-taxonomy-counts')).length >= 2,
      (await h.run('reorder-taxonomy-fields', { items })).updatedCount,
      (await h.run('migrate-glossary-field', mF)).updatedCards,
      (await h.run('migrate-glossary-domain', mD)).updatedCards,
      (await h.run('delete-taxonomy-field', del)).deletedCount,
    ];
    h.db.sqlite.pragma('foreign_keys = OFF');
    const ins = 'INSERT INTO card_tags(card_id,domain,field) VALUES(?,?,?)';
    h.db.sqlite.prepare(ins).run(gl.id, 'Legacy', 'Orphan');
    h.db.sqlite.pragma('foreign_keys = ON');
    const orph = { domain: 'Legacy', field: 'Orphan' };
    const mappings = [{ from: orph, to: { domain: 'Science', field: 'Quantum' } }];
    const orph0 = (await h.run('get-orphaned-glossary-tags')).length;
    const bMig = (await h.run('batch-migrate-glossary-tags', { mappings })).updatedCards;
    expect([...taxA, orph0, bMig]).toEqual([true, 2, 1, 1, 1, 1, 1]);
    const s0 = await h.run('get-settings');
    const s1 = await h.run('save-settings', { theme: 'dark', rewriteMaxCandidates: 150 });
    const exp = await h.run('export-data', {});
    const clr = await h.run('clear-data', { confirm: true });
    const empty = await h.run('get-cards', {});
    const imp = await h.run('import-data', { archivePath: exp.archivePath });
    const cfg = [s0.settings.theme, s1.theme, existsSync(exp.archivePath), exp.cardCount];
    expect(cfg).toEqual(['system', 'dark', true, 1]);
    expect([clr.cleared, empty.length, imp.cardCount]).toEqual([true, 0, 1]);
  });
});
describe('AI unconfigured errors and zod boundary payload validation', () => {
  it('returns typed errors for AI channels and VALIDATION_ERROR for malformed payloads', async () => {
    const h = createHarness();
    const draft = { draft: 'A brief draft sentence.' };
    const aiApi = { url: 'https://bak.cabo.lol/v1', apiKey: '', model: 'gemini-3.8-flash' };
    const u = {
      'practice-essentials': draft,
      'practice-ai-version': draft,
      'practice-rewrite': draft,
      'generate-expression': { expression: 'silver lining' },
      'generate-daily-word': { promptZh: '海风' },
      'generate-glossary': { term: 'quantum annealing' },
      'generate-ready-version': { text: '清晨漫步' },
      'validate-ai-api': aiApi,
      'check-ai-balance': { url: aiApi.url, apiKey: '' },
      'list-ai-models': { url: aiApi.url, apiKey: '' },
    };
    const sk = { url: 'https://api.sketchengine.eu/bonito/run.cgi', apiKey: '' };
    const bad = {
      'validate-sketch-engine': sk,
      'create-card': { kind: 'unknown' },
      'get-card': { id: -1 },
      'get-random-cards': { limit: -5 },
      'increment-card-counter': { id: 1, counter: 'bad' },
      'review-card': { id: 1, rating: 'excellent' },
      'clear-data': { confirm: false },
      'import-data': {},
      'save-settings': { rewriteMaxCandidates: 999 },
      'practice-rewrite': { draft: '   ' },
      'probe-rewrite-card': { query: '', correctedDraft: 'x', validIntents: [], rawPassBEdits: [] },
      'pick-file': { mode: 'bad' },
    };
    for (const [ch, p] of Object.entries(u)) expect(await h.fail(ch, p)).toBe('LLM_UNCONFIGURED');
    for (const [ch, p] of Object.entries(bad)) expect(await h.fail(ch, p)).toBe('VALIDATION_ERROR');
    const probed = okVal(
      await h.call('probe-rewrite-card', {
        query: 'quantum',
        correctedDraft: 'Quantum computing scales rapidly.',
        validIntents: [],
        rawPassBEdits: [],
      }),
    );
    expect(probed).toMatchObject({ mode: 'empty_bank', bankSize: 0 });
    for (const ch of ['delete-cards', 'reset-cards-progress'])
      expect(await h.fail(ch, { ids: [] })).toBe('VALIDATION_ERROR');
    for (const ch of ['window-control', 'updater-control'])
      expect(await h.fail(ch, { action: 'bad' })).toBe('VALIDATION_ERROR');
  });
  it('sanitizes unexpected throws in dispatchChannel', async () => {
    const h = createHarness(() => {
      throw new Error('secret C:\\private\\leak.db');
    });
    startDiagnostics(h.tempDir, {
      appVersion: '3.8.1',
      onFailure: () => {
        throw new Error('Log failure');
      },
    });
    await h.call('practice-rewrite', { draft: 'private draft' });
    await h.call('generate-revision-cloze', { cardId: -1 });
    const res = await h.call('create-card', UE_CARD);
    const logFile = readdirSync(h.tempDir).find((name) => name.endsWith('.jsonl'));
    expect(logFile).toBeDefined();
    const log = readFileSync(join(h.tempDir, logFile ?? ''), 'utf8');
    expect(log).not.toMatch(/secret|private|leak.db|break new ground/u);
    const entries = log.trim().split('\n').slice(1);
    expect(entries).toHaveLength(3);
    for (const line of entries) expect(line).toMatch(/"elapsedMs":\d+/u);
    expect(entries[0]).toContain('"code":"LLM_UNCONFIGURED"');
    expect(entries[1]).toContain('"stage":"validation"');
    expect(entries[2]).toContain('"stage":"handler"');
    expect(entries[2]).toContain('"exception":"Error"');
    const dump = res.ok ? '' : `${res.error.message} ${JSON.stringify(res.error)}`;
    const leaked = dump.includes('secret') || dump.includes('leak.db');
    expect([res.ok, res.ok ? '' : res.error.code, leaked]).toEqual([
      false,
      'VALIDATION_ERROR',
      false,
    ]);
  });
});
