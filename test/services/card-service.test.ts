import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildC3Text, isValidImageFilename } from '../../src/domain/cards';
import { openDatabase, type DbHandle } from '../../src/main/boundary/db/connection';
import { listCardEmbeddings } from '../../src/main/boundary/db/repos/cards-repo';
import { setSettings } from '../../src/main/boundary/db/repos/settings-repo';
import { upsertTaxonomyField } from '../../src/main/boundary/db/repos/taxonomy-repo';
import { EMBEDDING_DIMS, resetEmbedderCache } from '../../src/main/boundary/embedder';
import { readLocalImage } from '../../src/main/boundary/fs-archive/images';
import * as CS from '../../src/main/services/card-service';
import type { CardEntity, CreateCardInput } from '../../src/shared/contracts/cards';
import type { DomainError } from '../../src/shared/contracts/errors';
import type { PromptOutputMap as P } from '../../src/shared/contracts/prompts';
import { err, ok, type Result } from '../../src/shared/contracts/result';

type HttpReply = Readonly<{ status: number; body: string | Buffer; ct: string }>;
type StubSrv = Readonly<{ baseUrl: string; reqs: string[]; close: () => Promise<void> }>;

const [T0, T1] = ['2026-11-26T08:00:00.000Z', '2026-11-26T09:00:00.000Z'];
const [T2, TS] = ['2026-11-26T10:00:00.000Z', 1700000001234];
const PNG = Buffer.from('89504e470d0a1a0a0000000d494844520102', 'hex');
const [dbs, dirs, srvs]: [DbHandle[], string[], StubSrv[]] = [[], [], []];
const EXP: P['generate-expression'] = { definition: 'current' };
const DW: P['generate-daily-word'] = { candidates: [{ expression: 'flask', nuance: 'daily' }] };
const GLOS: P['generate-glossary'] = {
  termCn: '凸性',
  termEn: 'convexity',
  defCn: '变化率',
  defEn: 'curvature',
  suggestedTags: [{ domain: 'Finance', field: 'Derivatives' }],
};
const RV: P['generate-ready-version'] = {
  sourceZh: '保持冷静',
  translationsEn: ['keep cool'],
  syntacticCategory: 'Verb Phrase',
};

afterEach(async () => {
  resetEmbedderCache();
  for (const s of srvs.splice(0)) await s.close();
  for (const db of dbs.splice(0)) await db.close();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const okVal = <T>(res: Result<T>): T => {
  if (!res.ok) throw new Error(`${res.error.code}: ${res.error.message}`);
  return res.value;
};
const errVal = (res: Result<unknown>): DomainError => {
  if (res.ok) throw new Error('Expected err result');
  return res.error;
};
const openMem = (): DbHandle => {
  const db = okVal(openDatabase(':memory:'));
  return (dbs.push(db), db);
};
const mkDir = (): string => {
  const d = mkdtempSync(join(tmpdir(), 'wordie-card-svc-'));
  return (dirs.push(d), d);
};
const mkUe = (expression: string, definition: string): CreateCardInput => ({
  kind: 'useful_expression',
  expression,
  definition,
  style: 'General',
});
const mkEmb =
  (seed: number, seen: string[]): CS.EmbedTextFn =>
  (text) => {
    seen.push(text);
    const vec = new Float32Array(EMBEDDING_DIMS);
    vec[0] = seed;
    return Promise.resolve(ok(vec));
  };
const failEmb: CS.EmbedTextFn = () =>
  Promise.resolve(err({ code: 'EMBEDDER_ERROR', modelId: 'm1', cause: 'down', message: 'down' }));
const aiReply = (payload: unknown): HttpReply => ({
  status: 200,
  ct: 'application/json',
  body: JSON.stringify({ choices: [{ message: { content: JSON.stringify(payload) } }] }),
});
const startServer = async (handler: (body: string) => HttpReply): Promise<StubSrv> => {
  const reqs: string[] = [];
  const srv = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8');
      reqs.push(body);
      const reply = handler(body);
      res.writeHead(reply.status, { 'content-type': reply.ct }).end(reply.body);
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
  const stub: StubSrv = { baseUrl: `http://127.0.0.1:${String(addr.port)}`, reqs, close };
  return (srvs.push(stub), stub);
};

describe('card-service createCard and updateCard with C3 embedding', () => {
  it('validates, persists C3 embedding atomically, and never falls back silently', async () => {
    const [db, seen] = [openMem(), [] as string[]];
    const o1: CS.CardServiceOptions = { nowIso: T0, embedText: mkEmb(0.25, seen) };
    const in1 = mkUe('lantern ridge', 'narrow trail');
    const c1: CardEntity = okVal(await CS.createCard(db, in1, o1));
    expect([c1.expression, c1.meaning, c1.createdAt]).toEqual([
      'lantern ridge',
      'narrow trail',
      T0,
    ]);
    expect(seen).toEqual([buildC3Text({ expression: c1.expression, meaning: c1.meaning })]);
    expect(okVal(await listCardEmbeddings(db))[0]?.embedding[0]).toBeCloseTo(0.25, 5);
    const o2: CS.CardServiceOptions = { nowIso: T1, embedText: mkEmb(0.75, seen) };
    const c2 = okVal(
      await CS.updateCard(db, { id: c1.id, patch: mkUe('lantern ridge', 'path') }, o2),
    );
    expect([c2.meaning, c2.updatedAt]).toEqual(['path', T1]);
    expect(okVal(await listCardEmbeddings(db))[0]?.embedding[0]).toBeCloseTo(0.75, 5);
    const e1 = await CS.createCard(db, in1, { nowIso: T2, embedText: failEmb });
    expect([errVal(e1).code, okVal(await CS.getCards(db)).length]).toEqual(['EMBEDDER_ERROR', 1]);
    const nf = errVal(await CS.updateCard(db, { id: 9999, patch: in1 }, o1));
    expect(nf).toMatchObject({ code: 'NOT_FOUND', entity: 'card' });
    expect(errVal(await CS.createCard(db, mkUe('', 'x'), o1)).code).toBe('VALIDATION_ERROR');
  });
});

describe('card-service queries, counters, reset, and delete', () => {
  it('filters cards, increments counters, resets progress, deletes, and validates IDs', async () => {
    const db = openMem();
    const o: CS.CardServiceOptions = { nowIso: T0, embedText: mkEmb(0.5, []) };
    const tag = { domain: 'Physics', field: 'Optics' };
    const gIn: CreateCardInput = {
      kind: 'glossary',
      termCn: '折射率',
      termEn: 'index',
      defCn: '比值',
      defEn: 'ratio',
      tags: [tag],
    };
    const u1 = okVal(await CS.createCard(db, mkUe('velvet harbor', 'calm'), o));
    const g1 = okVal(await CS.createCard(db, gIn, o));
    const f: CS.GetCardsInput = { kind: 'glossary', state: 0, tag };
    const gotIds = okVal(await CS.getCards(db, f)).map((c) => c.id);
    expect([gotIds, okVal(await CS.getCard(db, { id: u1.id })).id]).toEqual([[g1.id], u1.id]);
    const incIn = { id: u1.id, counter: 'encounterCount' as const };
    const inc = okVal(await CS.incrementCardCounter(db, incIn, { nowIso: T1 }));
    expect([inc.encounterCount, inc.updatedAt]).toEqual([1, T1]);
    const srs = { state: 2, repetitions: 4, interval_days: 12, lapses: 2, ease_factor: 2.1 };
    await db.kysely.updateTable('cards').set(srs).where('id', '=', u1.id).execute();
    const rst = okVal(await CS.resetCardsProgress(db, { ids: [u1.id] }, { nowIso: T2 }));
    const r = okVal(await CS.getCard(db, { id: u1.id }));
    const snap = [rst.resetCount, r.state, r.repetitions, r.intervalDays, r.lapses, r.easeFactor];
    expect(snap).toEqual([1, 0, 0, 0, 0, 2.5]);
    expect(okVal(await CS.deleteCards(db, { ids: [u1.id] }))).toStrictEqual({ deletedCount: 1 });
    expect(errVal(await CS.getCard(db, { id: u1.id })).code).toBe('NOT_FOUND');
    for (const c of [
      CS.deleteCards(db, { ids: [] }),
      CS.deleteCards(db, { ids: [0] }),
      CS.resetCardsProgress(db, { ids: [] }),
      CS.resetCardsProgress(db, { ids: [-1] }),
      CS.getCard(db, { id: 0 }),
    ]) {
      expect(errVal(await c).code).toBe('VALIDATION_ERROR');
    }
  });
});

describe('card-service images and AI generation helpers (DW-2, NEW-2, DW-1, GLOS-1, RV-2)', () => {
  it('uploads/downloads PNG assets and generates all 4 AI card kinds over HTTP', async () => {
    const [db, dir, tOpt] = [openMem(), mkDir(), { timestampMs: TS }];
    const [imgDir, src] = [join(dir, 'images'), join(dir, 'a.png')];
    writeFileSync(src, PNG);
    const up = okVal(await CS.uploadLocalImage(imgDir, { sourcePath: src }, tOpt));
    const uncfg = errVal(await CS.generateExpression(db, { expression: 'amber tide' }));
    expect(uncfg).toMatchObject({ code: 'LLM_UNCONFIGURED', missing: 'aiKey' });
    const existing = { domain: 'FINANCE', field: 'derivatives' };
    okVal(await upsertTaxonomyField(db, existing));
    okVal(await upsertTaxonomyField(db, { domain: 'Physics', field: 'Optics' }));
    const GLOS_EMPTY_TAGS: P['generate-glossary'] = { ...GLOS, suggestedTags: [] };
    const srv = await startServer((b) => {
      if (b.length === 0) return { status: 200, ct: 'image/png', body: PNG };
      if (b.includes('image_url'))
        return { status: 422, ct: 'application/json', body: Buffer.from('{}') };
      if (b.includes('amber tide')) return aiReply(EXP);
      if (b.includes('保温杯')) return aiReply(DW);
      if (b.includes('untagged term')) return aiReply(GLOS_EMPTY_TAGS);
      return b.includes('convexity') ? aiReply(GLOS) : aiReply(RV);
    });
    const dl = okVal(await CS.downloadCardImage(imgDir, { url: `${srv.baseUrl}/p.png` }, tOpt));
    const [fn1, fn2] = [up.imageFilename, dl.imageFilename];
    expect([isValidImageFilename(fn1), isValidImageFilename(fn2)]).toEqual([true, true]);
    expect(okVal(await readLocalImage(imgDir, fn1)).bytes).toStrictEqual(PNG);
    expect(okVal(await readLocalImage(imgDir, fn2)).bytes).toStrictEqual(PNG);
    okVal(await setSettings(db, { aiUrl: `${srv.baseUrl}/v1`, aiKey: 'k-ai', aiModel: 'm-ai' }));
    const o: CS.CardServiceOptions = { timeoutMs: 2000 };
    const g1 = okVal(await CS.generateExpression(db, { expression: 'amber tide' }, o));
    const g2 = okVal(await CS.generateDailyWord(db, { promptZh: '保温杯' }, o));
    const imageInput = { imageFilename: fn1, promptZh: '' };
    const picture = await CS.generateDailyWord(db, imageInput, { ...o, imagesDir: imgDir });
    expect(errVal(picture).code).toBe('LLM_UNREACHABLE');
    expect(srv.reqs.find((r) => r.includes('image_url'))).toContain(
      'data:image/png;base64,' + PNG.toString('base64'),
    );
    expect(
      errVal(
        await CS.generateDailyWord(
          db,
          { ...imageInput, imageFilename: '../bad.png' },
          { imagesDir: imgDir },
        ),
      ).code,
    ).toBe('VALIDATION_ERROR');
    const g3 = okVal(await CS.generateGlossary(db, { term: 'convexity' }, o));
    const g3Empty = okVal(await CS.generateGlossary(db, { term: 'untagged term' }, o));
    const g4 = okVal(await CS.generateReadyVersion(db, { text: '保持冷静' }, o));
    expect(g3).toStrictEqual({ ...GLOS, suggestedTags: [existing] });
    expect([g1, g2, g3Empty, g4]).toStrictEqual([EXP, DW, GLOS_EMPTY_TAGS, RV]);
    const glosReq = srv.reqs.find((r) => r.includes('convexity')) ?? '';
    expect([glosReq.includes('FINANCE: derivatives'), glosReq.includes('Physics: Optics')]).toEqual(
      [true, true],
    );
  });
});
