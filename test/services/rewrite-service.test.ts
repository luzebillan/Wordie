import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createNewCardDefaults, validateCreateCardInput } from '../../src/domain/cards';
import { openDatabase, type DbHandle } from '../../src/main/boundary/db/connection';
import { insertCard, listCardEmbeddings } from '../../src/main/boundary/db/repos/cards-repo';
import { setSettings } from '../../src/main/boundary/db/repos/settings-repo';
import * as Emb from '../../src/main/boundary/embedder';
import * as RS from '../../src/main/services/rewrite-service';
import type { DomainError } from '../../src/shared/contracts/errors';
import type { PracticeRewriteResponse } from '../../src/shared/contracts/ipc';
import type { PromptOutputMap as P } from '../../src/shared/contracts/prompts';
import { err, ok, type Result } from '../../src/shared/contracts/result';
import { withRecordReplay } from '../harness/record-replay';

type Reply = Readonly<{ status: number; body: string }>;
type HttpStub = Readonly<{ baseUrl: string; bodies: string[]; close: () => Promise<void> }>;
type Rej = PracticeRewriteResponse['diagnostics']['rejectedByValidator'];
type CardSeed = readonly [string, string, number];

const [NOW, EMPTY] = ['2026-11-27T10:00:00.000Z', 'no_matching_cards_in_bank'] as const;
const DRAFT_A = 'Farmers protect plants when wind blow hard.';
const CORR_DRAFT = 'Farmers protect plants when wind blows hard.';
const EMB_OPTS: Emb.EmbedderOptions = { localFilesOnly: true };
const HTTP_500: Reply = { status: 500, body: '{"error":"down"}' };
const E500 = { code: 'LLM_UNREACHABLE', statusCode: 500 };
const C_SHIELD: CardSeed = ['shield crops', 'protect farm plants from frost', 0];
const C_PRUNE: CardSeed = ['prune hard', 'trim overgrown orchard branches', 1];
const C_GARDEN: CardSeed = ['garden plants', 'backyard botanical plots', 0];
const CORR = { span: 'wind blow', replacement: 'wind blows', explanation: 'Fix agreement' };
const CORR_OUT = { kind: 'correction' as const, start: 28, end: 37, ...CORR };
const INT_OK = { span: 'protect plants', plainMeaning: 'guard crops', synonyms: ['shield'] };
const INT_BAD = { span: 'absent phrase', plainMeaning: 'never embedded', synonyms: ['void'] };
const LISTENER_OUT: P['practice-pure-listener'] = {
  comprehensionSummary: 'The shipment arrived early.',
  clarityIssues: [{ span: 'parcel', note: 'Specify package.' }],
  toneFeedback: 'Clear and direct.',
};
const AI_VER_OUT: P['practice-ai-version'] = {
  rewrittenText: 'The consignment arrived ahead of schedule.',
  keyImprovements: [{ original: 'arrived early', improved: 'ahead of schedule', reason: 'Formal' }],
};
const [dbs, dirs, stubs]: [DbHandle[], string[], HttpStub[]] = [[], [], []];

afterEach(async () => {
  for (const s of stubs.splice(0)) await s.close();
  for (const db of dbs.splice(0)) await db.close();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const push = <T>(xs: T[], x: T): T => (xs.push(x), x);
const boom = (msg: string): never => {
  throw new Error(msg);
};
const okVal = <T>(r: Result<T>): T =>
  r.ok ? r.value : boom(`${r.error.code}: ${r.error.message}`);
const errVal = (r: Result<unknown>): DomainError => (r.ok ? boom('Expected err') : r.error);
const deg = (r: Result<unknown>) => (r.ok ? r.degraded : 'err');
const openDb = () => push(dbs, okVal(openDatabase(':memory:')));
const mkDir = () => push(dirs, mkdtempSync(join(tmpdir(), 'wordie-rw-')));
const unitVec = (axis: number) => {
  const v = new Float32Array(Emb.EMBEDDING_DIMS);
  return ((v[axis] = 1), v);
};
const diag = (candidateCount: number, o: Partial<Rej> = {}) => ({
  candidateCount,
  rejectedByValidator: {
    rw21aSpanMissing: 0,
    rw21bNoOp: 0,
    rw21cCardMismatch: 0,
    rw22AlreadyUsed: 0,
    overlappingSpan: 0,
    ...o,
  },
});
const snap = (r: Result<PracticeRewriteResponse>) => {
  const v = okVal(r);
  return [v.vocabularyEdits, v.emptyReason, v.diagnostics, deg(r)];
};
const rawReply = (c: string): Reply => ({
  status: 200,
  body: JSON.stringify({ choices: [{ message: { content: c } }] }),
});
const passA = (intents: readonly unknown[], corrections: readonly unknown[] = []) =>
  rawReply(JSON.stringify({ corrections, intents }));
const passB = (edits: readonly unknown[]) => rawReply(JSON.stringify({ edits }));
const edit = (s: string, r: string, c: number, e = 'ok') => ({
  span: s,
  replacement: r,
  cardId: c,
  explanation: e,
});
const failEmb: RS.EmbedBatchFn = () =>
  Promise.resolve(err({ code: 'EMBEDDER_ERROR', modelId: 'm1', cause: 'down', message: 'down' }));
const onDone = (r: () => void) => () => {
  r();
};

const setup = async (
  cards: readonly CardSeed[],
  respond: (body: string, idx: number, ids: readonly number[]) => Reply,
) => {
  const [db, ids, bodies, batches] = [openDb(), [] as number[], [] as string[], [] as string[][]];
  const initial = createNewCardDefaults(NOW);
  const [kind, style] = ['useful_expression', 'General'] as const;
  for (const [expression, definition, axis] of cards) {
    const draft = okVal(validateCreateCardInput({ kind, expression, definition, style }));
    const embeddingBlob = okVal(Emb.float32ToBlob(unitVec(axis)));
    ids.push(okVal(await insertCard(db, { draft, embeddingBlob, nowIso: NOW, initial })).id);
  }
  const srv = createServer((req, res) => {
    let raw = '';
    req.setEncoding('utf8');
    req.on('data', (c: string) => (raw += c));
    req.on('end', () => {
      const r = respond(raw, bodies.length, ids);
      bodies.push(raw);
      res.writeHead(r.status, { 'content-type': 'application/json' }).end(r.body);
    });
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const addr = srv.address();
  if (addr === null || typeof addr === 'string') throw new Error('No port');
  const close = () => new Promise<void>((r) => (srv.closeAllConnections(), srv.close(onDone(r))));
  const stub = push(stubs, { baseUrl: `http://127.0.0.1:${String(addr.port)}`, bodies, close });
  okVal(await setSettings(db, { aiUrl: `${stub.baseUrl}/v1`, aiKey: 'k-rw', aiModel: 'm-rw' }));
  const embedBatch: RS.EmbedBatchFn = (texts) => {
    batches.push([...texts]);
    return Promise.resolve(ok(texts.map(() => unitVec(0))));
  };
  const now = () => 1000;
  const rw = (draft: string, o?: RS.RewriteServiceOptions) =>
    RS.practiceRewrite(db, { draft }, o !== undefined ? { now, ...o } : { embedBatch, now });
  return { db, ids, stub, batches, embedBatch, now, rw };
};

async function addDailyWord(db: DbHandle) {
  const draft = okVal(
    validateCreateCardInput({
      kind: 'daily_word',
      promptZh: '例子',
      candidates: ['excluded example'],
    }),
  );
  const embeddingBlob = okVal(Emb.float32ToBlob(unitVec(0)));
  return okVal(await insertCard(db, { draft, embeddingBlob, nowIso: NOW }));
}

describe('rewrite-service validation and companion practice modes', () => {
  it('rejects unconfigured LLM, blank drafts, and missing promptsDir with 0 HTTP calls', async () => {
    const bareDb = openDb();
    const valid: RS.PracticeDraftInput = { draft: 'The parcel arrived early.' };
    const fns = [RS.practicePureListener, RS.practiceAiVersion, RS.practiceRewrite] as const;
    const uncfg = { code: 'LLM_UNCONFIGURED', missing: 'aiKey' };
    for (const fn of fns) expect(errVal(await fn(bareDb, valid))).toMatchObject(uncfg);
    const { db, stub } = await setup([], () => rawReply(JSON.stringify(LISTENER_OUT)));
    const blank: RS.PracticeDraftInput = { draft: '   \t\n  ' };
    for (const fn of fns) expect(errVal(await fn(db, blank)).code).toBe('VALIDATION_ERROR');
    const badOpts: RS.RewriteServiceOptions = { promptsDir: join(mkDir(), 'absent') };
    expect(errVal(await RS.practicePureListener(db, valid, badOpts)).code).toBe('FS_ARCHIVE_ERROR');
    expect(stub.bodies).toHaveLength(0);
  });

  it('sends trimmed drafts for Pure Listener & AI Version and propagates HTTP 500', async () => {
    const { db, stub } = await setup([], (body, idx) =>
      idx >= 2
        ? HTTP_500
        : rawReply(JSON.stringify(body.includes('attentive human') ? LISTENER_OUT : AI_VER_OUT)),
    );
    const opts: RS.RewriteServiceOptions = { timeoutMs: 2000 };
    const input: RS.PracticeDraftInput = { draft: '  The parcel arrived early.  ' };
    const r1 = await RS.practicePureListener(db, input, opts);
    const r2 = await RS.practiceAiVersion(db, input, opts);
    expect([okVal(r1), okVal(r2)]).toStrictEqual([LISTENER_OUT, AI_VER_OUT]);
    expect([deg(r1), deg(r2), stub.bodies.length]).toEqual([undefined, undefined, 2]);
    const okTrim = (b: string) =>
      b.includes('Draft: The parcel arrived early.') && !b.includes('Draft:   ');
    expect(stub.bodies.every(okTrim)).toBe(true);
    expect(errVal(await RS.practicePureListener(db, input, opts))).toMatchObject(E500);
    expect(errVal(await RS.practiceAiVersion(db, input, opts))).toMatchObject(E500);
  });
});

describe('rewrite-service primary pipeline, validator diagnostics, and empty Pass B', () => {
  it('runs Pass A -> P2/synonym retrieval -> Pass B -> deterministic validator', async () => {
    const seed3 = [C_SHIELD, C_PRUNE, C_GARDEN];
    const { ids, stub, batches, embedBatch, rw } = await setup(seed3, (_b, idx, cids) => {
      const [c1, c2] = [cids[0] ?? 0, cids[1] ?? 0];
      return idx === 0
        ? passA([INT_OK, INT_BAD], [CORR])
        : passB([
            edit('protect plants', 'shield crops', c1, 'Natural'),
            edit('wind blows', 'wind blows', c2, 'No-op'),
            edit('blows hard', 'gusts wildly', c2, 'Mismatch'),
            edit('blows hard', 'prunes hard', c2, 'Already used'),
          ]);
    });
    const opts: RS.RewriteServiceOptions = { embedBatch, embedder: EMB_OPTS, timeoutMs: 2000 };
    const res = await rw(DRAFT_A, opts);
    const good = edit('protect plants', 'shield crops', ids[0] ?? 0, 'Natural');
    const actual = okVal(res);
    const { trace, ...core } = actual;
    const expected: PracticeRewriteResponse = {
      originalDraft: DRAFT_A,
      correctedDraft: CORR_DRAFT,
      corrections: [CORR_OUT],
      vocabularyEdits: [{ kind: 'vocabulary', start: 8, end: 22, ...good }],
      diagnostics: diag(2, { rw21bNoOp: 1, rw21cCardMismatch: 1, rw22AlreadyUsed: 1 }),
    };
    expect(core).toStrictEqual(expected);
    expect(trace?.passA.intents.map((i) => i.status)).toStrictEqual([
      'kept',
      'dropped_span_not_in_corrected_draft',
    ]);
    expect([
      trace?.retrieval.mode,
      trace?.retrieval.candidates.length,
      trace?.passB.skipped,
      trace?.validation.decisions.length,
    ]).toStrictEqual(['p2_union_synonyms', 2, false, 4]);
    expect([deg(res), batches, stub.bodies.length]).toStrictEqual([
      undefined,
      [['guard crops']],
      2,
    ]);
    const b2 = stub.bodies[1] ?? '';
    const terms = [CORR_DRAFT, 'shield crops', 'prune hard', 'garden plants'];
    expect(terms.map((t) => b2.includes(t))).toEqual([true, true, true, false]);
  });

  it('sets emptyReason when Pass B returns [] or all edits fail validation', async () => {
    const { rw } = await setup([C_SHIELD], (_b, idx, ids) =>
      idx % 2 === 0
        ? passA([INT_OK])
        : passB(idx === 1 ? [] : [edit('protect plants', 'protect plants', ids[0] ?? 0)]),
    );
    expect(snap(await rw(CORR_DRAFT))).toStrictEqual([[], EMPTY, diag(1), undefined]);
    const d1 = diag(1, { rw21bNoOp: 1 });
    expect(snap(await rw(CORR_DRAFT))).toStrictEqual([[], EMPTY, d1, undefined]);
  });
});

describe('rewrite-service zero-candidate short-circuit and Q3 degraded fallback', () => {
  it('skips embedding and Pass B on empty bank, and skips Pass B on all-RW-22 exclusion', async () => {
    const s1 = await setup([], () => passA([INT_OK], [CORR]));
    const daily = await addDailyWord(s1.db);
    const probe = okVal(
      await RS.probeRewriteCard(
        s1.db,
        {
          query: `#${String(daily.id)}`,
          correctedDraft: CORR_DRAFT,
          validIntents: [],
          rawPassBEdits: [],
        },
        { embedBatch: s1.embedBatch },
      ),
    );
    expect(probe).toMatchObject({ mode: 'empty_bank', bankSize: 0, items: [] });
    const r1 = await s1.rw(DRAFT_A);
    const { trace: t1, ...core1 } = okVal(r1);
    expect(core1).toStrictEqual({
      originalDraft: DRAFT_A,
      correctedDraft: CORR_DRAFT,
      corrections: [CORR_OUT],
      vocabularyEdits: [],
      emptyReason: EMPTY,
      diagnostics: diag(0),
    });
    expect([t1?.retrieval.mode, t1?.passB.skipped]).toStrictEqual(['empty_bank', true]);
    expect([deg(r1), s1.batches.length, s1.stub.bodies.length]).toEqual([undefined, 0, 1]);
    const s2 = await setup([C_GARDEN], () => passA([INT_OK]));
    expect(snap(await s2.rw(CORR_DRAFT))).toStrictEqual([[], EMPTY, diag(0), undefined]);
    expect([s2.batches.length, s2.stub.bodies.length]).toEqual([1, 1]);
  });

  it('embeds Q3 chunks with intent_extraction_empty and skips Pass B when Q3 has 0 matches', async () => {
    const q3 = 'Farmers protect plants during winter storms.';
    const s1 = await setup([C_SHIELD], (_b, idx, ids) =>
      idx === 0 ? passA([]) : passB([edit('protect plants', 'shield crops', ids[0] ?? 0, 'Q3')]),
    );
    const r1 = await s1.rw(q3);
    const v1 = okVal(r1);
    const q3Deg = ['intent_extraction_empty'];
    const got = [v1.vocabularyEdits.length, v1.emptyReason, v1.diagnostics, deg(r1)];
    expect(got).toStrictEqual([1, undefined, diag(1), q3Deg]);
    const chunks = [q3, 'Farmers protect plants during', 'plants during winter storms.', q3];
    expect([s1.batches, s1.stub.bodies.length]).toStrictEqual([[chunks], 2]);
    const s2 = await setup([C_GARDEN], () => passA([INT_BAD]));
    expect(snap(await s2.rw('Frost harms plants.'))).toStrictEqual([[], EMPTY, diag(0), q3Deg]);
    expect([s2.batches, s2.stub.bodies.length]).toStrictEqual([[['Frost harms plants.']], 1]);
  });
});

describe('rewrite-service error propagation and offline record/replay', () => {
  it('propagates EMBEDDER_ERROR, HTTP 500 on Pass A/B, and LLM_SCHEMA_INVALID cleanly', async () => {
    const [pOk, pEmpty] = [passA([INT_OK]), passA([])];
    const script = [pOk, pEmpty, HTTP_500, pOk, HTTP_500, rawReply('x'), rawReply('y')];
    const { stub, batches, rw } = await setup([C_SHIELD], (_b, idx) => script[idx] ?? HTTP_500);
    const [d, fail] = [CORR_DRAFT, { embedBatch: failEmb }];
    for (let k = 0; k < 2; k += 1) expect(errVal(await rw(d, fail)).code).toBe('EMBEDDER_ERROR');
    expect(errVal(await rw(d))).toMatchObject(E500);
    expect([batches.length, stub.bodies.length]).toEqual([0, 3]);
    expect(errVal(await rw(d))).toMatchObject(E500);
    const schemaErr = { code: 'LLM_SCHEMA_INVALID', promptId: 'rewrite-pass-a', attempts: 2 };
    expect(errVal(await rw(d))).toMatchObject(schemaErr);
    expect([batches.length, stub.bodies.length]).toEqual([1, 7]);
  });

  it('records a two-call practiceRewrite exchange and replays it identically offline', async () => {
    const extra = Array.from({ length: 100 }, (_, i): CardSeed => [
      `phrase ${String(i)}`,
      'alternative wording',
      0,
    ]);
    const { db, stub, embedBatch, rw } = await setup([C_SHIELD, ...extra], (_b, idx, ids) =>
      idx === 0
        ? passA([INT_OK], [CORR])
        : passB([edit('protect plants', 'shield crops', ids[0] ?? 0, 'Tape')]),
    );
    await addDailyWord(db);
    expect(okVal(await listCardEmbeddings(db))).toHaveLength(102);
    const fixturePath = join(mkDir(), 'rewrite-tape.json');
    const opts: RS.RewriteServiceOptions = { embedBatch, timeoutMs: 2000 };
    const runTape = (mode: 'record' | 'replay') =>
      withRecordReplay({ fixturePath, mode }, async (h) => {
        const res = await rw(DRAFT_A, opts);
        expect(h.getCallCount()).toBe(2);
        return res;
      });
    const recorded = await runTape('record');
    expect(okVal(recorded).trace?.retrieval.bankSize).toBe(101);
    expect(okVal(recorded).trace?.retrieval.candidates[99]?.channel).toBe('dense_fill');
    expect(okVal(recorded).diagnostics.candidateCount).toBe(100);
    expect(stub.bodies[1]).toContain('phrase 98');
    expect(stub.bodies[1]).not.toContain('phrase 99');
    expect(stub.bodies[1]).not.toContain('excluded example');
    expect([okVal(recorded).vocabularyEdits.length, stub.bodies.length]).toEqual([1, 2]);
    await stub.close();
    expect(await runTape('replay')).toStrictEqual(recorded);
    const limits = { rewriteMaxCandidates: 200, rewriteMinSimilarity: 50 };
    okVal(await setSettings(db, limits));
    const noMatch: RS.EmbedBatchFn = (texts) => Promise.resolve(ok(texts.map(() => unitVec(1))));
    await withRecordReplay({ fixturePath, mode: 'replay' }, async (h) => {
      const filtered = okVal(await rw(DRAFT_A, { ...opts, embedBatch: noMatch }));
      expect(h.getCallCount()).toBe(1);
      expect(filtered.trace?.retrieval).toMatchObject({ limits, candidates: [] });
      expect(filtered.trace?.passB.skipped).toBe(true);
      expect(filtered.correctedDraft).toBe(CORR_DRAFT);
    });
    const request = {
      query: 'shield',
      correctedDraft: CORR_DRAFT,
      validIntents: [INT_OK],
      rawPassBEdits: [],
    };
    const probe = async (snapshot?: typeof limits) =>
      okVal(
        await RS.probeRewriteCard(
          db,
          { ...request, ...(snapshot ? { limits: snapshot } : {}) },
          { embedBatch: noMatch },
        ),
      ).items[0]?.fate;
    expect(await probe()).toBe('below_similarity_floor');
    okVal(await setSettings(db, { rewriteMinSimilarity: null }));
    expect(await probe()).toBe('not_selected_by_pass_b');
    expect(await probe(limits)).toBe('below_similarity_floor');
  });

  it('probes specific cards against a rewrite run and validates probe inputs', async () => {
    const { db, ids, embedBatch } = await setup([C_SHIELD, C_PRUNE, C_GARDEN], () => passA([]));
    const badQ = await RS.probeRewriteCard(db, {
      query: '  ',
      correctedDraft: CORR_DRAFT,
      validIntents: [],
      rawPassBEdits: [],
    });
    expect(errVal(badQ).code).toBe('VALIDATION_ERROR');
    const probed = okVal(
      await RS.probeRewriteCard(
        db,
        {
          query: 'shield',
          correctedDraft: CORR_DRAFT,
          validIntents: [INT_OK],
          rawPassBEdits: [edit('protect plants', 'shield crops', ids[0] ?? 0, 'Natural')],
        },
        { embedBatch },
      ),
    );
    expect([probed.mode, probed.totalMatchedInBank, probed.items[0]?.fate]).toStrictEqual([
      'p2_union_synonyms',
      1,
      'accepted',
    ]);
  });
});
