import { createServer, type ServerResponse } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { createNewCardDefaults, validateCreateCardInput } from '../../src/domain/cards';
import type { RngFn } from '../../src/domain/srs';
import { openDatabase, type DbHandle } from '../../src/main/boundary/db/connection';
import { insertCard } from '../../src/main/boundary/db/repos/cards-repo';
import { listReviewLogs } from '../../src/main/boundary/db/repos/review-logs-repo';
import { setSettings } from '../../src/main/boundary/db/repos/settings-repo';
import {
  flushRevisionPrefetch,
  resetRevisionState,
  reviewCard,
  syncRevisionPrefetch,
  undoReview,
  type RevisionServiceOptions,
  type SyncRevisionPrefetchInput,
} from '../../src/main/services/revision-service';
import type { CardEntity } from '../../src/shared/contracts/cards';
import type { ReviewRating, RevisionPrefetchSnapshot } from '../../src/shared/contracts/ipc';
import type { PromptOutputMap } from '../../src/shared/contracts/prompts';
import type { Result } from '../../src/shared/contracts/result';

type Cloze = PromptOutputMap['generate-revision-exercise'];
type Reply = Readonly<{ status: number; body: string; delayMs?: number }>;
type Srv = Readonly<{ url: string; close: () => Promise<void> }>;

const EMB = Buffer.alloc(1536);
const R5: RngFn = () => 0.5;
const JSON_H = { 'content-type': 'application/json' };
const tAt = (min: number): Date => new Date(2026, 5, 15, 10, min);
const ISO = tAt(0).toISOString();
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
const memDb = (): DbHandle => {
  const db = ok(openDatabase(':memory:'));
  return (dbs.push(db), db);
};
const ue = async (db: DbHandle, label: string): Promise<CardEntity> => {
  const inp = { style: 'General', expression: label, definition: label };
  const draft = ok(validateCreateCardInput({ kind: 'useful_expression', ...inp }));
  return ok(
    await insertCard(db, {
      draft,
      embeddingBlob: EMB,
      nowIso: ISO,
      initial: createNewCardDefaults(ISO),
    }),
  );
};
const clozeRes = (tag: string, delayMs = 0): Reply => {
  const c: Cloze = {
    sourceSentence: `Ctx ${tag} sentence end.`,
    promptZh: `语境${tag}`,
    contextHint: `nuance ${tag}`,
  };
  const choices = [{ message: { role: 'assistant', content: JSON.stringify(c) } }];
  return { status: 200, delayMs, body: JSON.stringify({ choices, usage: { total_tokens: 25 } }) };
};
const setLlm = (db: DbHandle, aiUrl: string, aiKey = 'k-hardening') =>
  setSettings(db, {
    aiUrl,
    aiKey,
    allowAiOnlyFallback: true,
    clozeConcurrency: 2,
    clozeLookahead: 3,
    aiModel: 'm-hardening',
  }).then(ok);
const syncAndFlush = async (
  db: DbHandle,
  input: SyncRevisionPrefetchInput,
  opts?: RevisionServiceOptions,
): Promise<RevisionPrefetchSnapshot> => {
  ok(await syncRevisionPrefetch(db, input, opts));
  await flushRevisionPrefetch();
  const { upcomingCardIds, activeCardId } = input;
  const read = { upcomingCardIds, ...(activeCardId !== undefined ? { activeCardId } : {}) };
  return ok(await syncRevisionPrefetch(db, read, opts));
};
const stOf = (s: RevisionPrefetchSnapshot, id: number) =>
  s.entries.find((e) => e.cardId === id)?.status;
const statusCodeOf = (s: RevisionPrefetchSnapshot, id: number): number | undefined => {
  const e = s.entries.find((x) => x.cardId === id);
  return e?.status === 'failed' && e.error.code === 'LLM_UNREACHABLE'
    ? e.error.statusCode
    : undefined;
};
const startSrv = async (fn: (body: string) => Reply): Promise<Srv> => {
  const end = (res: ServerResponse, r: Reply): void => {
    if (!res.writableEnded && !res.destroyed) res.writeHead(r.status, JSON_H).end(r.body);
  };
  const srv = createServer((req, res) => {
    const bufs: Buffer[] = [];
    req.on('data', (c: Buffer) => bufs.push(c));
    req.on('end', () => {
      const r = fn(Buffer.concat(bufs).toString('utf8'));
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
  const stub: Srv = { url: `http://127.0.0.1:${String(addr.port)}/v1`, close };
  return (srvs.push(stub), stub);
};

describe('G5 Finding D1: undoReview first-try tracking rollback', () => {
  it('rolls back first-try tracking when the initial session review is undone', async () => {
    const db = memDb();
    const c1 = await ue(db, 'synth-d1a-c1');
    const r1 = ok(await reviewCard(db, { id: c1.id, rating: 'forgot' }, { now: tAt(1), rng: R5 }));
    const initial = ok(await listReviewLogs(db, { cardId: c1.id }));
    expect(initial.map((l) => [l.rating, l.isFirstTry])).toEqual([['forgot', true]]);
    ok(await undoReview(db, { reviewLogId: r1.reviewLogId }, { now: tAt(2) }));
    ok(await reviewCard(db, { id: c1.id, rating: 'good' }, { now: tAt(3), rng: R5 }));
    const logs = ok(await listReviewLogs(db, { cardId: c1.id }));
    expect(logs).toHaveLength(1);
    expect([logs[0]?.rating, logs[0]?.isFirstTry]).toEqual(['good', true]);
  });

  it('distinguishes partial vs full undo across multi-review history and isolates cards', async () => {
    const db = memDb();
    const [c2, c3] = await Promise.all([ue(db, 'synth-d1b-c2'), ue(db, 'synth-d1b-c3')]);
    const rev = (id: number, rating: ReviewRating, min: number) =>
      reviewCard(db, { id, rating }, { now: tAt(min), rng: R5 }).then(ok);
    const logsOf = async (cardId: number) =>
      ok(await listReviewLogs(db, { cardId })).map((l) => [l.rating, l.isFirstTry]);
    const r1 = await rev(c2.id, 'forgot', 1);
    const r2 = await rev(c2.id, 'good', 2);
    await rev(c3.id, 'good', 2);
    ok(await undoReview(db, { reviewLogId: r2.reviewLogId }, { now: tAt(3) }));
    const r3 = await rev(c2.id, 'hard', 4);
    expect(await logsOf(c2.id)).toEqual([
      ['hard', false],
      ['forgot', true],
    ]);
    ok(await undoReview(db, { reviewLogId: r3.reviewLogId }, { now: tAt(5) }));
    ok(await undoReview(db, { reviewLogId: r1.reviewLogId }, { now: tAt(6) }));
    await rev(c2.id, 'easy', 7);
    expect(await logsOf(c2.id)).toEqual([['easy', true]]);
    await rev(c3.id, 'good', 8);
    expect(await logsOf(c3.id)).toEqual([
      ['good', false],
      ['good', true],
    ]);
  });
});

describe('G5 Finding D2: resumePaused evicts circuit-breaker failures', () => {
  it('evicts concurrent HTTP 429 failed entries when resuming paused prefetch', async () => {
    const db = memDb();
    const [a1, a2] = await Promise.all([ue(db, 'synth-d2a-1'), ue(db, 'synth-d2a-2')]);
    const [a3, a4] = await Promise.all([ue(db, 'synth-d2a-3'), ue(db, 'synth-d2a-4')]);
    let mode: 429 | 200 = 429;
    const srv = await startSrv(() =>
      mode === 429 ? { status: 429, body: '{}', delayMs: 25 } : clozeRes('ok-429'),
    );
    await setLlm(db, srv.url);
    const q = { activeCardId: a1.id, upcomingCardIds: [a2.id, a3.id, a4.id] };
    const paused = await syncAndFlush(db, q);
    const pSts = [paused.circuitPaused, stOf(paused, a1.id), stOf(paused, a2.id)];
    expect(pSts).toEqual([true, 'failed', 'failed']);
    mode = 200;
    const resumed = await syncAndFlush(db, { ...q, resumePaused: true });
    const rSts = [a1, a2, a3, a4].map((c) => stOf(resumed, c.id));
    expect([resumed.circuitPaused, ...rSts]).toEqual([false, 'ready', 'ready', 'ready', 'ready']);
  });

  it('evicts LLM_UNCONFIGURED failed entries after credentials are saved and resumed', async () => {
    const db = memDb();
    const [b1, b2] = await Promise.all([ue(db, 'synth-d2b-1'), ue(db, 'synth-d2b-2')]);
    const srv = await startSrv(() => clozeRes('ok-cfg'));
    await setLlm(db, srv.url, '');
    const q = { activeCardId: b1.id, upcomingCardIds: [b2.id] };
    const paused = await syncAndFlush(db, q);
    const pRow = [paused.circuitPaused, paused.pauseError?.code, stOf(paused, b1.id)];
    expect([...pRow, stOf(paused, b2.id)]).toEqual([true, 'LLM_UNCONFIGURED', 'failed', 'failed']);
    await setLlm(db, srv.url, 'k-valid');
    const resumed = await syncAndFlush(db, { ...q, resumePaused: true });
    const rRow = [resumed.circuitPaused, stOf(resumed, b1.id), stOf(resumed, b2.id)];
    expect(rRow).toEqual([false, 'ready', 'ready']);
  });
});

describe('G5 Finding D2: resumePaused preserves isolated non-circuit-breaker errors', () => {
  it('keeps isolated HTTP 503 failure cached without re-fetching on resumePaused', async () => {
    const db = memDb();
    const [x1, x2, x3] = await Promise.all([ue(db, 'd2c-x1'), ue(db, 'd2c-x2'), ue(db, 'd2c-x3')]);
    let x1Hits = 0;
    let others: 429 | 200 = 429;
    const srv = await startSrv((body) => {
      if (body.includes('d2c-x1')) return ((x1Hits += 1), { status: 503, body: '{}' });
      return others === 429 ? { status: 429, body: '{}' } : clozeRes('ok-other');
    });
    await setLlm(db, srv.url);
    const s503 = await syncAndFlush(db, { activeCardId: x1.id, upcomingCardIds: [] });
    const r503 = [x1Hits, s503.circuitPaused, stOf(s503, x1.id), statusCodeOf(s503, x1.id)];
    expect(r503).toEqual([2, false, 'failed', 503]);
    const paused = await syncAndFlush(db, { activeCardId: x2.id, upcomingCardIds: [] });
    expect([paused.circuitPaused, stOf(paused, x2.id)]).toEqual([true, 'failed']);
    others = 200;
    const q = { activeCardId: x1.id, upcomingCardIds: [x2.id, x3.id], resumePaused: true };
    const resumed = await syncAndFlush(db, q);
    const rSts = [stOf(resumed, x1.id), stOf(resumed, x2.id), stOf(resumed, x3.id)];
    expect([resumed.circuitPaused, ...rSts]).toEqual([false, 'failed', 'ready', 'ready']);
    expect([statusCodeOf(resumed, x1.id), x1Hits]).toEqual([503, 2]);
  });
});
