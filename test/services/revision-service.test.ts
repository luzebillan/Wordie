import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { withRecordReplay } from '../harness/record-replay';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setLogSink, type LogContext } from '../../src/shared/logger';
import { createNewCardDefaults, validateCreateCardInput } from '../../src/domain/cards';
import { logicalDayAt3AM, type RngFn } from '../../src/domain/srs';
import { openDatabase, type DbHandle } from '../../src/main/boundary/db/connection';
import { insertCard } from '../../src/main/boundary/db/repos/cards-repo';
import { listReviewLogs } from '../../src/main/boundary/db/repos/review-logs-repo';
import { setSettings } from '../../src/main/boundary/db/repos/settings-repo';
import { applyClozeLimits } from '../../src/main/services/revision-prefetch';
import { SketchSchedule } from '../../src/main/services/sketch-schedule';
import { saveSettings } from '../../src/main/services/settings-service';
import {
  flushRevisionPrefetch,
  generateRevisionCloze,
  getDashboardStats,
  getDueCards,
  resetRevisionState,
  reviewCard,
  syncRevisionPrefetch,
  undoReview,
  type DashboardKindStats,
  type DashboardStats,
  type GenerateRevisionClozeInput,
  type GetDueCardsInput,
  type ReviewCardInput,
  type ReviewCardOutput,
  type RevisionServiceOptions,
  type SyncRevisionPrefetchInput,
  type UndoReviewInput,
} from '../../src/main/services/revision-service';
import type { CardEntity, CreateCardInput } from '../../src/shared/contracts/cards';
import type { DomainError } from '../../src/shared/contracts/errors';
import type { RevisionClozeEvent, RevisionPrefetchSnapshot } from '../../src/shared/contracts/ipc';
import type { PromptOutputMap } from '../../src/shared/contracts/prompts';
import type { Result } from '../../src/shared/contracts/result';

type Cloze = PromptOutputMap['generate-revision-exercise'];
type Reply = { status: number; body: string; delayMs?: number; retryAfter?: string };
type Srv = { url: string; reqs: string[]; peak: () => number; close: () => Promise<void> };
const EMB = Buffer.alloc(1536);
const R5: RngFn = () => 0.5;
const loc = (y: number, m: number, d: number, h: number, min = 0) => new Date(y, m, d, h, min);
const T10 = loc(2026, 5, 15, 10, 0);
const ISO = T10.toISOString();
const dbs: DbHandle[] = [];
const srvs: Srv[] = [];
afterEach(async () => {
  await flushRevisionPrefetch();
  resetRevisionState();
  for (const s of srvs.splice(0)) await s.close();
  for (const db of dbs.splice(0)) await db.close();
});
const ok = <T>(r: Result<T>): T => {
  if (r.ok) return r.value;
  throw new Error(r.error.code);
};
const errOf = <T>(r: Result<T>): DomainError => {
  if (!r.ok) return r.error;
  throw new Error('Expected err');
};
const addDb = (db: DbHandle) => (dbs.push(db), db);
const memDb = (): DbHandle => addDb(ok(openDatabase(':memory:')));
const seed = async (db: DbHandle, inp: CreateCardInput, due = ISO): Promise<CardEntity> => {
  const [draft, initial] = [ok(validateCreateCardInput(inp)), createNewCardDefaults(due)];
  return ok(await insertCard(db, { draft, embeddingBlob: EMB, nowIso: due, initial }));
};
const U = { kind: 'useful_expression', style: 'General' } as const;
const ue = (b: DbHandle, e: string, d = ISO) => seed(b, { ...U, expression: e, definition: e }, d);
const dw = (b: DbHandle, p: string, w: string, d = ISO) =>
  seed(b, { kind: 'daily_word', promptZh: p, candidates: [w] }, d);
const clozeRes = (tag: string, delayMs = 0): Reply => {
  const c: Cloze = {
    sourceSentence: `Ctx ${tag} sentence end.`,
    promptZh: `语境${tag}`,
    contextHint: `nuance ${tag}`,
  };
  const choices = [{ message: { role: 'assistant', content: JSON.stringify(c) } }];
  return { status: 200, delayMs, body: JSON.stringify({ choices, usage: { total_tokens: 30 } }) };
};
const setLlm = (db: DbHandle, aiUrl: string, aiKey = 'k-test') =>
  setSettings(db, {
    aiUrl,
    aiKey,
    allowAiOnlyFallback: true,
    clozeConcurrency: 2,
    clozeLookahead: 3,
    aiModel: 'm-test',
  }).then(ok);
const syncF = async (db: DbHandle, i: SyncRevisionPrefetchInput, o?: RevisionServiceOptions) => {
  const snap = ok(await syncRevisionPrefetch(db, i, o));
  await flushRevisionPrefetch();
  return snap;
};
const sync1 = (db: DbHandle, id: number, o?: RevisionServiceOptions, resume = false) => {
  const b = { activeCardId: id, upcomingCardIds: [id] };
  return syncF(db, resume ? { ...b, resumePaused: true } : b, o);
};
const stOf = (s: RevisionPrefetchSnapshot, id: number) =>
  s.entries.find((e) => e.cardId === id)?.status;
const evRec = (extra?: RevisionServiceOptions) => {
  const evs: RevisionClozeEvent[] = [];
  return { evs, opts: { ...extra, onEvent: (e: RevisionClozeEvent) => void evs.push(e) } };
};
const JSON_H = { 'content-type': 'application/json' };
const startSrv = async (fn: (body: string, idx: number) => Reply): Promise<Srv> => {
  const reqs: string[] = [];
  let [live, max] = [0, 0];
  const end = (res: ServerResponse, r: Reply) => {
    live -= 1;
    if (!res.writableEnded && !res.destroyed)
      res
        .writeHead(r.status, {
          ...JSON_H,
          ...(r.retryAfter !== undefined && { 'retry-after': r.retryAfter }),
        })
        .end(r.body);
  };
  const srv = createServer((req, res) => {
    const bufs: Buffer[] = [];
    req.on('data', (c: Buffer) => bufs.push(c));
    req.on('end', () => {
      max = Math.max(max, ++live);
      const body = Buffer.concat(bufs).toString('utf8');
      const r = fn(body, reqs.push(body) - 1);
      if (r.delayMs !== undefined && r.delayMs > 0) setTimeout(end, r.delayMs, res, r).unref();
      else end(res, r);
    });
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const addr = srv.address();
  if (addr === null || typeof addr === 'string') throw new Error('No port');
  const close = () =>
    new Promise<void>((r) => {
      srv.closeAllConnections();
      srv.close(() => {
        r();
      });
    });
  const url = `http://127.0.0.1:${String(addr.port)}/v1`;
  const stub: Srv = { url, reqs, peak: () => max, close };
  return (srvs.push(stub), stub);
};

describe('getDueCards, reviewCard, and undoReview', () => {
  it('filters nextReviewDate <= now, honors limit, and rejects invalid limits', async () => {
    const db = memDb();
    const at = (ms: number) => new Date(T10.getTime() + ms).toISOString();
    const [c1, c2] = await Promise.all([ue(db, 'a', at(-60_000)), ue(db, 'b', ISO)]);
    await ue(db, 'c', at(60_000));
    const opts: RevisionServiceOptions = { now: T10, rng: R5 };
    const lim: GetDueCardsInput = { limit: 1 };
    expect(ok(await getDueCards(db, undefined, opts)).map((c) => c.id)).toEqual([c1.id, c2.id]);
    expect(ok(await getDueCards(db, lim, opts)).map((c) => c.id)).toEqual([c1.id]);
    const chk = (limit: number) => getDueCards(db, { limit }, opts);
    const bad = await Promise.all([0, -2, 1.5, Number.NaN].map(chk));
    expect(bad.map((r) => errOf(r).code)).toEqual(Array(4).fill('VALIDATION_ERROR'));
  });

  it('records forgot/good with isFirstTry, undoes cleanly, and reports NOT_FOUND', async () => {
    const db = memDb();
    const t0 = loc(2026, 5, 15, 9, 0).toISOString();
    const t2 = loc(2026, 5, 15, 10, 5);
    const card = await ue(db, 'velvet compass', t0);
    const in1: ReviewCardInput = { id: card.id, rating: 'forgot' };
    const r1: ReviewCardOutput = ok(await reviewCard(db, in1, { now: T10, rng: R5 }));
    const r2 = ok(await reviewCard(db, { id: card.id, rating: 'good' }, { now: t2, rng: R5 }));
    expect([r1.rating, r1.requeueInSession, r1.card.state]).toEqual(['forgot', true, 1]);
    expect([r2.rating, r2.requeueInSession, r2.card.state]).toEqual(['good', false, 2]);
    expect([r2.card.intervalDays, r2.card.nextReviewDate]).toEqual([1, logicalDayAt3AM(t2, 1)]);
    const logs = ok(await listReviewLogs(db, { cardId: card.id }));
    const logS = logs.map((l) => `${l.rating}:${String(l.isCorrect)}:${String(l.isFirstTry)}`);
    expect(logS).toEqual(['good:true:false', 'forgot:false:true']);
    const u2: UndoReviewInput = { reviewLogId: r2.reviewLogId };
    const a1 = ok(await undoReview(db, u2, { now: t2 }));
    const a0 = ok(await undoReview(db, { reviewLogId: r1.reviewLogId }, { now: t2 }));
    const left = ok(await listReviewLogs(db, { cardId: card.id })).length;
    expect([a1.state, a0.state, a0.nextReviewDate, left]).toEqual([1, 0, t0, 0]);
    const nf1 = errOf(await reviewCard(db, { id: 99999, rating: 'good' }, { now: t2 })).code;
    const nf2 = errOf(await undoReview(db, { reviewLogId: 99999 }, { now: t2 })).code;
    expect([nf1, nf2]).toEqual(['NOT_FOUND', 'NOT_FOUND']);
  });

  it('applies configured srsIntervalModifier from settings to Review-stage grades', async () => {
    const db = memDb();
    const card = await ue(db, 'scaled card', ISO);
    // Graduate card to Review (state 2, interval 1) then advance to interval 10.
    ok(await reviewCard(db, { id: card.id, rating: 'good' }, { now: T10, rng: R5 }));
    db.sqlite
      .prepare('UPDATE cards SET interval_days = 10, ease_factor = 2.5 WHERE id = ?')
      .run(card.id);
    ok(await saveSettings(db, { srsIntervalModifier: 2 }));
    const graded = ok(await reviewCard(db, { id: card.id, rating: 'good' }, { now: T10, rng: R5 }));
    expect(graded.card.intervalDays).toBe(50);
  });
});

describe('getDashboardStats and generateRevisionCloze', () => {
  it('aggregates total, due, and 03:00 logical-day reviewedToday across all 4 kinds', async () => {
    const db = memDb();
    const p = loc(2026, 5, 14, 12, 0).toISOString();
    const gBase = { kind: 'glossary', termCn: 'a', termEn: 'b', defCn: 'c', defEn: 'd' } as const;
    const rBase = { kind: 'ready_version', sourceZh: 'x', syntacticCategory: 'Sentence' } as const;
    const [ue1, dw1] = await Promise.all([ue(db, 'harbor', p), dw(db, '壶', 'kettle', p)]);
    const gl = await seed(db, { ...gBase, tags: [] }, p);
    await ue(db, 'ridge', p);
    await seed(db, { ...rBase, translationsEn: ['y'] }, loc(2026, 5, 20, 12, 0).toISOString());
    const revAt = (id: number, h: number, m: number) =>
      reviewCard(db, { id, rating: 'good' }, { now: loc(2026, 5, 15, h, m), rng: R5 });
    ok(await revAt(gl.id, 2, 45));
    const pre = ok(await getDashboardStats(db, { now: loc(2026, 5, 15, 2, 55) }));
    expect([pre.reviewedTodayCount, pre.byKind.glossary.reviewedToday]).toEqual([1, 1]);
    await Promise.all([revAt(ue1.id, 3, 15).then(ok), revAt(dw1.id, 4, 0).then(ok)]);
    const st: DashboardStats = ok(await getDashboardStats(db, { now: T10 }));
    const ueSt: DashboardKindStats = st.byKind.useful_expression;
    const row = (k: DashboardKindStats) => [k.total, k.due, k.reviewedToday].join('/');
    const bk = st.byKind;
    expect([st.totalCards, st.dueCount, st.reviewedTodayCount]).toEqual([5, 2, 2]);
    const got = [row(ueSt), row(bk.daily_word), row(bk.glossary), row(bk.ready_version)];
    expect(got).toEqual(['2/1/1', '1/0/1', '1/1/0', '1/0/0']);
  });

  it('validates card kind, caches ready clozes and repairs repeats on regeneration', async ({
    onTestFinished,
  }) => {
    const dir = mkdtempSync(join(tmpdir(), 'wordie-repeat-'));
    onTestFinished(() => {
      rmSync(dir, { recursive: true, force: true });
    });
    const fixturePath = join(dir, 'repeat.json');
    const db = memDb();
    const [u1, d1] = await Promise.all([ue(db, 'lantern'), dw(db, '勺子', 'ladle')]);
    const srv = await startSrv((_b, i) => clozeRes(`v${String(Math.max(1, i))}`));
    await setLlm(db, srv.url);
    const g = (i: GenerateRevisionClozeInput) => generateRevisionCloze(db, i);
    const bad = [errOf(await g({ cardId: d1.id })).code, errOf(await g({ cardId: 99999 })).code];
    expect([...bad, srv.reqs.length]).toEqual(['VALIDATION_ERROR', 'NOT_FOUND', 0]);
    const c1 = ok(await g({ cardId: u1.id }));
    const cached = await g({ cardId: u1.id });
    expect(cached).toMatchObject({ ok: true, degraded: ['sketch_unconfigured'] });
    const c2 = ok(cached);
    const regenerate = () => g({ cardId: u1.id, forceRegenerate: true });
    const c3 = ok(await withRecordReplay({ fixturePath, mode: 'record' }, regenerate));
    expect([c1.promptZh, c2.promptZh, c3.promptZh, srv.reqs.length]).toEqual([
      '语境v1',
      '语境v1',
      '语境v2',
      3,
    ]);
    expect(srv.reqs[2]).toContain('This sentence was used recently');
    ok(await reviewCard(db, { id: u1.id, rating: 'good' }));
    const repeated = await withRecordReplay({ fixturePath }, () => g({ cardId: u1.id }));
    expect(errOf(repeated)).toMatchObject({ code: 'LLM_SCHEMA_INVALID', attempts: 2 });
    expect(errOf(repeated).message).toContain('重复');
  });
});

describe('syncRevisionPrefetch lookahead, shuffle, and requeue', () => {
  it('drops waiting jobs when lookahead falls to zero and shares slots with manual retries', async () => {
    const db = memDb();
    const active = await ue(db, 'active');
    const upcoming = await ue(db, 'upcoming');
    const retry = await ue(db, 'retry');
    const srv = await startSrv(() => ({ status: 400, body: '{}', delayMs: 50 }));
    await setLlm(db, srv.url);
    ok(await saveSettings(db, { clozeConcurrency: 1 }));
    ok(await syncRevisionPrefetch(db, { activeCardId: active.id, upcomingCardIds: [upcoming.id] }));
    applyClozeLimits(ok(await saveSettings(db, { clozeLookahead: 0 })));
    await generateRevisionCloze(db, { cardId: retry.id, forceRegenerate: true });
    await flushRevisionPrefetch();
    expect([srv.reqs.length, srv.peak()]).toEqual([2, 1]);
    expect(srv.reqs.some((body) => body.includes('Target expression: upcoming'))).toBe(false);
  });
  it('counts pending and failed entries, advances one position and respects custom limits', async () => {
    const db = memDb();
    const ids = (
      await Promise.all(Array.from({ length: 13 }, (_, i) => ue(db, 'expr' + String(i))))
    ).map((c) => c.id);
    const srv = await startSrv(() => ({ status: 400, body: '{}', delayMs: 30 }));
    await setLlm(db, srv.url);
    ok(await setSettings(db, { clozeLookahead: 0, clozeConcurrency: 1 }));
    await syncF(db, { upcomingCardIds: ids });
    expect(srv.reqs).toHaveLength(0);
    const first = ids[0],
      second = ids[1];
    if (first === undefined || second === undefined) throw new Error('Missing expressions');
    const q = { activeCardId: first, upcomingCardIds: ids.slice(1) };
    await syncF(db, q);
    expect(srv.reqs).toHaveLength(1);
    ok(await setSettings(db, { clozeLookahead: 3 }));
    ok(await syncRevisionPrefetch(db, q));
    await syncF(db, q);
    expect([srv.reqs.length, srv.peak()]).toEqual([4, 1]);
    const advanced = { activeCardId: second, upcomingCardIds: ids.slice(2) };
    await syncF(db, advanced);
    expect(srv.reqs).toHaveLength(5);
    ok(await setSettings(db, { clozeLookahead: 10, clozeConcurrency: 4 }));
    await syncF(db, advanced);
    expect([srv.reqs.length, srv.peak()]).toEqual([12, 4]);
    ok(await saveSettings(db, { clozeLookahead: null }));
    await syncF(db, advanced);
    expect([srv.reqs.length, srv.peak()]).toEqual([13, 4]);
  });
  it('prefetches active + K=3 with concurrency <= 2, shuffle safety, and requeue epoch', async () => {
    const db = memDb();
    const tags = ['alpha', 'bravo', 'charlie', 'delta', 'echo'] as const;
    const [u1, u2, u3] = await Promise.all([ue(db, 'alpha'), ue(db, 'bravo'), ue(db, 'charlie')]);
    const [u4, u5, d1] = await Promise.all([ue(db, 'delta'), ue(db, 'echo'), dw(db, '杯', 'cup')]);
    const pick = (b: string) => tags.find((t) => b.includes(t)) ?? 'x';
    const srv = await startSrv((b, i) => clozeRes(`${pick(b)}-${String(i + 1)}`, 35));
    await setLlm(db, srv.url);
    const { evs, opts } = evRec({ now: T10, rng: R5 });
    const ids = [d1.id, u2.id, u3.id, u4.id, u5.id];
    await syncF(db, { activeCardId: u1.id, upcomingCardIds: ids }, opts);
    const by = (s: string) => evs.filter((e) => e.type === 'entry-updated' && e.entry.status === s);
    const p0 = by('pending')[0];
    const p0Id = p0?.type === 'entry-updated' ? p0.entry.cardId : -1;
    const got = [srv.reqs.length, p0Id, srv.peak() <= 2, by('ready').length];
    expect(got).toEqual([4, u1.id, true, 4]);
    const has = (k: string) => srv.reqs.some((b) => b.includes(k));
    expect([has('alpha'), has('echo')]).toEqual([true, false]);
    await syncF(db, { activeCardId: u1.id, upcomingCardIds: ids }, opts);
    expect(srv.reqs).toHaveLength(4);
    await syncF(db, { activeCardId: d1.id, upcomingCardIds: ids.slice(1) }, opts);
    expect(has('echo')).toBe(false);
    const q = { activeCardId: u3.id, upcomingCardIds: [u4.id, u2.id, u1.id] };
    expect([(await syncF(db, q, opts)).circuitPaused, srv.reqs.length]).toEqual([false, 4]);
    ok(await reviewCard(db, { id: u1.id, rating: 'forgot' }, opts));
    await sync1(db, u1.id, opts);
    const ep1 = by('ready').some(
      (e) => e.type === 'entry-updated' && e.entry.cardId === u1.id && e.entry.epoch === 1,
    );
    const next = ok(await generateRevisionCloze(db, { cardId: u1.id })).promptZh;
    expect([srv.reqs.length, ep1, next]).toEqual([5, true, '语境alpha-5']);
  });
});

describe('cloze retry, error isolation, and circuit-breaker', () => {
  it('uses a 60s deadline on both direct and prefetched attempts, retrying once', async ({
    onTestFinished,
  }) => {
    const db = memDb();
    const a = await ue(db, 'first');
    const b = await ue(db, 'second');
    const srv = await startSrv(() => ({ status: 503, body: '' }));
    await setLlm(db, srv.url);
    const requests: LogContext[] = [];
    setLogSink((_level, scope, _message, ctx) => {
      if (scope === 'llm-gateway' && ctx?.['statusCode'] === 503) requests.push(ctx);
    });
    onTestFinished(() => {
      setLogSink(undefined);
    });
    await generateRevisionCloze(db, { cardId: a.id });
    await sync1(db, b.id);
    expect(srv.reqs).toHaveLength(4);
    expect(requests).toHaveLength(4);
    for (const ctx of requests)
      expect(ctx).toMatchObject({ timeoutMs: 60000, stage: 'generate-revision-exercise' });
  });
  it('retries HTTP 500 and timeout once while isolating persistent 503', async () => {
    const db = memDb();
    const [u1, u2, u3] = await Promise.all([ue(db, 'flaky'), ue(db, 'broken'), ue(db, 'slow')]);
    let [h1, h2, h3] = [0, 0, 0];
    const srv = await startSrv((b) => {
      if (b.includes('flaky')) return ++h1 === 1 ? { status: 500, body: '{}' } : clozeRes('ok1');
      if (b.includes('broken')) return (++h2, { status: 503, body: '{}' });
      return ++h3 === 1 ? clozeRes('late', 1500) : clozeRes('ok3');
    });
    await setLlm(db, srv.url);
    const q = { activeCardId: u1.id, upcomingCardIds: [u2.id, u3.id] };
    await syncF(db, q, { clozeTimeoutMs: 500 });
    const snap = ok(await syncRevisionPrefetch(db, { upcomingCardIds: [u1.id, u2.id, u3.id] }));
    const e2 = snap.entries.find((e) => e.cardId === u2.id);
    const sc =
      e2?.status === 'failed' && e2.error.code === 'LLM_UNREACHABLE' ? e2.error.statusCode : 0;
    const sts = [stOf(snap, u1.id), stOf(snap, u2.id), stOf(snap, u3.id)];
    expect([h1, h2, h3, snap.circuitPaused, sc]).toEqual([2, 2, 2, false, 503]);
    expect(sts).toEqual(['ready', 'failed', 'ready']);
  });

  it('pauses on HTTP 429, 401, or LLM_UNCONFIGURED until explicit resumePaused', async () => {
    const db = memDb();
    const [u1, u2] = await Promise.all([ue(db, 'q1'), ue(db, 'q2')]);
    let status = 429;
    const srv = await startSrv(() => (status === 200 ? clozeRes('ok') : { status, body: '{}' }));
    await setLlm(db, srv.url);
    const trip = async (code: string) => {
      resetRevisionState();
      const rec = evRec();
      await sync1(db, u1.id, rec.opts);
      const p = await sync1(db, u2.id, rec.opts);
      const ev = rec.evs.some((e) => e.type === 'circuit-paused' && e.error.code === code);
      const sc = p.pauseError?.code === 'LLM_UNREACHABLE' ? p.pauseError.statusCode : undefined;
      return { rec, row: [p.circuitPaused, p.pauseError?.code, sc, srv.reqs.length, ev] };
    };
    const t1 = await trip('LLM_UNREACHABLE');
    expect(t1.row).toEqual([true, 'LLM_UNREACHABLE', 429, 1, true]);
    status = 200;
    await sync1(db, u2.id, t1.rec.opts, true);
    const p2 = ok(await syncRevisionPrefetch(db, { upcomingCardIds: [u2.id] }, t1.rec.opts));
    const resEv = t1.rec.evs.some((e) => e.type === 'circuit-resumed');
    const s2 = [p2.circuitPaused, srv.reqs.length, resEv, stOf(p2, u2.id)];
    expect(s2).toEqual([false, 2, true, 'ready']);
    status = 401;
    expect((await trip('LLM_UNREACHABLE')).row).toEqual([true, 'LLM_UNREACHABLE', 401, 3, true]);
    await setLlm(db, srv.url, '');
    const uRow = (await trip('LLM_UNCONFIGURED')).row;
    expect(uRow).toEqual([true, 'LLM_UNCONFIGURED', undefined, 3, true]);
  });
});

it('counts finished cards once, restores retries after restart and ignores stale flags', async () => {
  const db = memDb(),
    a = await ue(db, 'alpha'),
    b = await ue(db, 'beta'),
    opts = { now: T10 };
  const stats = async () => ok(await getDashboardStats(db, opts));
  expect((await stats()).retentionRate).toBeNull();
  const first = ok(await reviewCard(db, { id: a.id, rating: 'forgot' }, opts));
  ok(await reviewCard(db, { id: b.id, rating: 'hard' }, opts));
  resetRevisionState();
  expect(await stats()).toMatchObject({ dueCount: 2, reviewedTodayCount: 0, retentionRate: 0.5 });
  expect(ok(await getDueCards(db, {}, opts)).map((c) => c.id)).toEqual([a.id, b.id]);
  const last = ok(await reviewCard(db, { id: a.id, rating: 'good' }, opts));
  expect(ok(await listReviewLogs(db, { cardId: a.id })).map((l) => l.isFirstTry)).toEqual([
    false,
    true,
  ]);
  db.sqlite.exec('UPDATE review_logs SET is_first_try=1');
  expect(await stats()).toMatchObject({ dueCount: 1, reviewedTodayCount: 1, retentionRate: 0.5 });
  expect((await undoReview(db, { reviewLogId: first.reviewLogId }, opts)).ok).toBe(false);
  ok(await undoReview(db, { reviewLogId: last.reviewLogId }, opts));
  expect(await stats()).toMatchObject({ dueCount: 2, reviewedTodayCount: 0, retentionRate: 0.5 });
  ok(await undoReview(db, { reviewLogId: first.reviewLogId }, opts));
  expect((await stats()).retentionRate).toBe(1);
});
it('resets first attempts at local 03:00 without restarting', async () => {
  const db = memDb(),
    { id } = await ue(db, 'boundary');
  const now = loc(2026, 5, 16, 3);
  ok(await reviewCard(db, { id, rating: 'forgot' }, { now: new Date(now.getTime() - 1) }));
  expect(ok(await getDashboardStats(db, { now }))).toMatchObject({
    retentionRate: null,
    nextDueAt: new Date(now.getTime() + 59999).toISOString(),
  });
  ok(await reviewCard(db, { id, rating: 'easy' }, { now }));
  expect(ok(await listReviewLogs(db)).map((l) => l.isFirstTry)).toEqual([true, true]);
  expect(ok(await getDashboardStats(db, { now }))).toMatchObject({
    retentionRate: 1,
    reviewedTodayCount: 1,
  });
});

it('passes corpus evidence to both LLM attempts using just one concordance lookup', async () => {
  const db = memDb();
  const card = await ue(db, 'lantern');
  const Lines = [
    {
      Left: [{ str: 'They hung a' }],
      Kwic: [{ str: 'lantern' }],
      Right: [{ str: 'on the porch.' }],
    },
  ];
  const sketch = await startSrv(() => ({ status: 200, body: JSON.stringify({ Lines }) }));
  const ai = await startSrv(() => ({ status: 500, body: '{}' }));
  await setLlm(db, ai.url);
  ok(await setSettings(db, { sketchEngineUrl: sketch.url, sketchEngineKey: 'corpus-only' }));
  expect(errOf(await generateRevisionCloze(db, { cardId: card.id })).code).toBe('LLM_UNREACHABLE');
  expect(sketch.reqs).toHaveLength(1);
  expect(ai.reqs).toHaveLength(2);
  for (const request of ai.reqs) {
    expect(request).toContain('They hung a lantern on the porch.');
    expect(request).not.toContain('corpus-only');
  }
});

it('sends different corpus examples after Forgot and learning Hard even with three excerpts', async () => {
  const db = memDb();
  const card = await ue(db, 'lantern');
  const Lines = Array.from({ length: 9 }, (_, i) => ({
    Left: [{ str: 'They hung a' }],
    Kwic: [{ str: 'lantern' }],
    Right: [{ str: 'at gate ' + String(i) + '.' }],
  }));
  const sketch = await startSrv(() => ({ status: 200, body: JSON.stringify({ Lines }) }));
  const ai = await startSrv(() => ({ status: 400, body: '{}' }));
  await setLlm(db, ai.url);
  ok(
    await setSettings(db, {
      sketchEngineUrl: sketch.url,
      sketchEngineKey: 'test',
      sketchExcerptCount: 3,
    }),
  );
  await sync1(db, card.id);
  for (const rating of ['forgot', 'hard'] as const) {
    expect(ok(await reviewCard(db, { id: card.id, rating })).requeueInSession).toBe(true);
    await sync1(db, card.id);
  }
  expect(ai.reqs).toHaveLength(3);
  const prompts = ai.reqs.map((body) => body.match(/at gate \d+\./gu));
  for (const examples of prompts) expect(examples).toHaveLength(3);
  expect(new Set(prompts.flat()).size).toBe(9);
});

it('keeps a manual retry pending when the queue syncs during lookup', async () => {
  const db = memDb();
  const card = await ue(db, 'lantern');
  let started: () => void;
  const lookup = new Promise<void>((resolve) => {
    started = resolve;
  });
  const sketch = await startSrv((_, i) => {
    if (i === 1) started();
    return { status: 401, body: '', delayMs: 100 };
  });
  ok(
    await setSettings(db, {
      aiUrl: sketch.url,
      aiKey: 'test',
      aiModel: 'test',
      sketchEngineUrl: sketch.url,
      sketchEngineKey: 'test',
    }),
  );
  await sync1(db, card.id);
  const retry = generateRevisionCloze(db, { cardId: card.id, forceRegenerate: true });
  await lookup;
  const snapshot = ok(
    await syncRevisionPrefetch(db, { activeCardId: card.id, upcomingCardIds: [] }),
  );
  const denied = errOf(await retry);
  expect(sketch.reqs).toHaveLength(2);
  expect(stOf(snapshot, card.id)).toBe('pending');
  expect(denied).toMatchObject({ statusCode: 401 });
  expect(denied.message).toMatch(/credentials/i);
});

it('lets a shuffled front overtake one background lookup and shares its result with manual callers', async () => {
  const db = memDb();
  const [a, b, c] = await Promise.all(['long', 'short', 'next'].map((word) => ue(db, word)));
  if (!a || !b || !c) throw Error('Missing cards');
  let started: () => void;
  const first = new Promise<void>((resolve) => {
    started = resolve;
  });
  const sketch = await startSrv((_, i) => {
    if (i === 0) started();
    return { status: 200, body: '{"Lines":[]}', delayMs: i === 0 ? 400 : 60 };
  });
  ok(
    await setSettings(db, {
      sketchEngineUrl: sketch.url,
      sketchEngineKey: 'local',
      aiKey: 'local',
      clozeConcurrency: 1,
    }),
  );
  const rec = evRec();
  ok(await syncRevisionPrefetch(db, { upcomingCardIds: [a.id, b.id] }, rec.opts));
  await first;
  ok(await syncRevisionPrefetch(db, { activeCardId: b.id, upcomingCardIds: [a.id] }, rec.opts));
  const same = () => generateRevisionCloze(db, { cardId: b.id, forceRegenerate: true });
  const results = await Promise.all([same(), same()]);
  expect(results.map((r) => errOf(r).code)).toEqual(['EXTERNAL_API_ERROR', 'EXTERNAL_API_ERROR']);
  expect(sketch.peak()).toBe(2);
  await flushRevisionPrefetch();
  expect(sketch.reqs).toHaveLength(2);
  const q = { upcomingCardIds: [a.id, b.id, c.id], retryFailed: true };
  await syncF(db, q, rec.opts);
  expect(sketch.reqs).toHaveLength(3);
  expect(
    rec.evs
      .filter((e) => e.type === 'entry-updated' && e.entry.status === 'failed')
      .map((e) => e.type === 'entry-updated' && e.entry.cardId),
  ).toEqual([b.id, a.id, c.id]);
});

it('respects Sketch Retry-After across resume and excludes empty matches from batch retry', async () => {
  const db = memDb();
  const card = await ue(db, 'sample');
  const times: number[] = [];
  const sketch = await startSrv((_, i) => {
    times.push(Date.now());
    return i === 0
      ? { status: 429, body: '', retryAfter: '1' }
      : { status: 200, body: '{"Lines":[]}' };
  });
  ok(
    await setSettings(db, { sketchEngineUrl: sketch.url, sketchEngineKey: 'local', aiKey: 'test' }),
  );
  const q = { activeCardId: card.id, upcomingCardIds: [] };
  await syncF(db, q);
  const snap = ok(await syncRevisionPrefetch(db, { ...q, retryFailed: true }));
  expect(snap.pauseError).toMatchObject({ statusCode: 429, retryAfterMs: 1000 });
  expect(sketch.reqs).toHaveLength(1);
  await syncF(db, { ...q, resumePaused: true });
  expect(sketch.reqs).toHaveLength(2);
  expect(Number(times[1]) - Number(times[0])).toBeGreaterThanOrEqual(1000);
  const next = await syncF(db, { ...q, retryFailed: true });
  expect(next.entries[0]).toMatchObject({
    status: 'failed',
    error: { sketchReason: 'sketch_no_match' },
  });
  expect(sketch.reqs).toHaveLength(2);
});

it('starts the next background lookup immediately after a match or an empty response', () => {
  const schedule = new SketchSchedule();
  schedule.active = 1;
  expect(schedule.wait(false)).toBe(Infinity);
  schedule.active = 0;
  schedule.complete({ lines: ['example'] });
  expect(schedule.wait(false)).toBe(0);
  schedule.complete({ lines: [], fallback: 'sketch_no_match' });
  expect(schedule.wait(false)).toBe(0);
});

it('pauses a full Sketch queue after three consecutive 503 responses', async ({
  onTestFinished,
}) => {
  const db = memDb();
  const ids = await Promise.all(
    Array.from({ length: 90 }, async (_, i) => (await ue(db, 'sample ' + String(i))).id),
  );
  const sketch = await startSrv((_, i) => ({ status: 503, body: '', delayMs: i < 3 ? 5 : 0 }));
  ok(
    await setSettings(db, {
      aiKey: 'test',
      sketchEngineUrl: sketch.url,
      sketchEngineKey: 'test',
      clozeLookahead: null,
      clozeConcurrency: 8,
    }),
  );
  const rec = evRec();
  const q = { upcomingCardIds: ids };
  await syncF(db, q, rec.opts);
  const snap = ok(await syncRevisionPrefetch(db, q, rec.opts));
  expect([sketch.reqs.length, sketch.peak(), snap.entries.length, snap.circuitPaused]).toEqual([
    3,
    1,
    3,
    true,
  ]);
  expect(rec.evs.filter((e) => e.type === 'circuit-paused')).toHaveLength(1);
  expect(snap.pauseError).toMatchObject({ statusCode: 503 });
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  ok(await syncRevisionPrefetch(db, q, rec.opts));
  await vi.advanceTimersByTimeAsync(7500);
  expect(sketch.reqs).toHaveLength(3);
  await vi.advanceTimersByTimeAsync(600);
  await flushRevisionPrefetch();
  vi.useRealTimers();
  expect(sketch.reqs).toHaveLength(4);
  expect(rec.evs.filter((e) => e.type === 'circuit-paused')).toHaveLength(2);
  const afterProbe = ok(await syncRevisionPrefetch(db, q, rec.opts));
  expect(afterProbe.entries.filter((e) => e.status === 'failed')).toHaveLength(3);
}, 15000);

it('reports Sketch HTTP 503 without suggesting a credential change', async () => {
  const db = memDb();
  const card = await ue(db, 'lantern');
  const sketch = await startSrv(() => ({ status: 503, body: '' }));
  ok(
    await setSettings(db, {
      aiUrl: sketch.url,
      aiKey: 'test',
      aiModel: 'test',
      sketchEngineUrl: sketch.url,
      sketchEngineKey: 'test',
    }),
  );
  const error = errOf(await generateRevisionCloze(db, { cardId: card.id }));
  expect(sketch.reqs).toHaveLength(1);
  expect(error).toMatchObject({ code: 'EXTERNAL_API_ERROR', statusCode: 503 });
  expect(error.message).toContain('503');
  expect(error.message).not.toMatch(/credentials/i);
});

it('requires corpus evidence by default and allows explicit fallback', async () => {
  const db = memDb();
  const card = await ue(db, 'lantern');
  const sketch = await startSrv(() => ({ status: 200, body: '{"Lines":[]}' }));
  const ai = await startSrv(() => ({ status: 400, body: '{}' }));
  ok(
    await setSettings(db, {
      aiUrl: ai.url,
      aiKey: 'test',
      aiModel: 'test',
      sketchEngineUrl: sketch.url,
      sketchEngineKey: 'test',
    }),
  );
  const generate = () => generateRevisionCloze(db, { cardId: card.id });
  expect(errOf(await generate()).code).toBe('EXTERNAL_API_ERROR');
  expect(sketch.reqs).toHaveLength(1);
  expect(ai.reqs).toHaveLength(0);
  ok(await setSettings(db, { allowAiOnlyFallback: true }));
  await generate();
  expect(ai.reqs).toHaveLength(1);
});
