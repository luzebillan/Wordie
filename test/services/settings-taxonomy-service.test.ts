import { createServer } from 'node:http';
import { sql } from 'kysely';
import { afterEach, describe, expect, it } from 'vitest';
import { validateCreateCardInput } from '../../src/domain/cards';
import { openDatabase, type DbHandle } from '../../src/main/boundary/db/connection';
import { setSettings } from '../../src/main/boundary/db/repos/settings-repo';
import { insertCard } from '../../src/main/boundary/db/repos/cards-repo';
import type * as TR from '../../src/main/boundary/db/repos/taxonomy-repo';
import type { LlmGatewayConfig } from '../../src/main/boundary/llm-gateway';
import { ALL_PROMPT_IDS } from '../../src/main/boundary/llm-gateway/prompts';
import * as SS from '../../src/main/services/settings-service';
import * as Tax from '../../src/main/services/taxonomy-service';
import type { TaxonomyTag } from '../../src/shared/contracts/cards';
import type { DomainError } from '../../src/shared/contracts/errors';
import type { Result } from '../../src/shared/contracts/result';

type StubSrv = Readonly<{ baseUrl: string; close: () => Promise<void> }>;

const T0 = '2026-11-26T08:00:00.000Z';
const EMB = Buffer.alloc(1536);
const dbs: DbHandle[] = [];
const srvs: StubSrv[] = [];

afterEach(async () => {
  for (const s of srvs.splice(0)) await s.close();
  for (const db of dbs.splice(0)) await db.close();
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
const seedGlos = async (db: DbHandle, en: string, tags: readonly TaxonomyTag[]) => {
  const raw = { kind: 'glossary', termCn: `术${en}`, termEn: en, defCn: '义', defEn: en, tags };
  const draft = okVal(validateCreateCardInput(raw));
  return okVal(await insertCard(db, { draft, embeddingBlob: EMB, nowIso: T0 }));
};
const startApiServer = async (): Promise<StubSrv> => {
  const srv = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const body = (req.url ?? '').includes('/chat/completions')
        ? JSON.stringify({ choices: [{ message: { content: '{"ok":true}' } }] })
        : JSON.stringify({
            Lines: [{ Left: [], Kwic: [{ str: 'example' }], Right: [{ str: 'of corpus access' }] }],
          });
      res.writeHead(200, { 'content-type': 'application/json' }).end(body);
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
  const stub: StubSrv = { baseUrl: `http://127.0.0.1:${String(addr.port)}`, close };
  return (srvs.push(stub), stub);
};

describe('settings-service defaults (SET-1..5)', () => {
  it('returns 26 DEFAULT_SETTINGS, 24 DEFAULT_SHORTCUTS, and all defaultPrompts', async () => {
    const res: SS.GetSettingsResult = okVal(await SS.getSettings(openMem()));
    const [s, sc] = [SS.DEFAULT_SETTINGS, SS.DEFAULT_SHORTCUTS];
    expect([Object.keys(s).length, Object.keys(sc).length]).toEqual([26, 24]);
    expect([s.srsIntervalModifier, s.clozeLookahead, s.clozeConcurrency]).toEqual([1, 5, 1]);
    expect(s.allowAiOnlyFallback).toBe(false);
    expect(s.sketchExcerptCount).toBe(1);
    expect(s.sketchEnabled).toBe(true);
    expect(s.llmRefinement).toBe(false);
    expect(res.defaultPrompts['refine-draft-matches']).toContain('{{candidates}}');
    expect([res.settings, res.defaultShortcuts]).toStrictEqual([s, sc]);
    const core = [s.skipSplashScreen, s.theme, s.themeColor, s.autoDownloadUpdates, s.aiUrl];
    expect(core).toEqual([false, 'system', 'monochrome', false, 'https://bak.cabo.lol/v1']);
    const nums = [s.aiModel, s.semanticMatchDistance, s.rewriteMaxCandidates, s.practiceUsageCount];
    expect(nums).toEqual(['gemini-3.8-flash', 1.4, 100, 0]);
    expect([s.rewriteMinSimilarity, s.developerMode, s.showPipelineInspector]).toEqual([
      null,
      false,
      false,
    ]);
    expect([sc['tab.glossary'], sc['tab.dailyWords']]).toEqual(['Alt+2', 'Alt+3']);
    const keys = [sc['revision.edit'], sc['revision.flip'], sc['nav.search'], sc['nav.settings']];
    expect(keys).toEqual(['Ctrl+E', 'Space', 'Ctrl+K', 'Ctrl+,']);
    expect(Object.values(res.defaultShortcuts).every((v) => v.length > 0)).toBe(true);
    expect(ALL_PROMPT_IDS.every((id) => res.defaultPrompts[id].trim().length > 0)).toBe(true);
  });
});

describe('settings-service save, config, and validators (SET-2..4)', () => {
  it('maps legacy Colorful to Violet and keeps Escape fixed', async () => {
    const db = openMem();
    okVal(
      await SS.saveSettings(db, {
        themeColor: 'colorful',
        customShortcuts: { 'modal.close': 'Ctrl+T' },
      }),
    );
    expect(okVal(await SS.loadAppSettings(db))).toMatchObject({
      themeColor: 'violet',
      customShortcuts: { 'modal.close': 'Escape' },
    });
  });
  it('merges partial updates and rejects out-of-range or removed v2 SRS keys', async () => {
    const db = openMem();
    const patch = {
      theme: 'dark',
      srsIntervalModifier: 1.5,
      clozeLookahead: 100,
      skipSplashScreen: true,
      semanticMatchDistance: 1.15,
      rewriteMaxCandidates: 200,
      rewriteMinSimilarity: 48,
      practiceUsageCount: 5,
      customPrompts: { 'generate-expression': 'Custom {{expression}}' },
    };
    const p1 = okVal(await SS.saveSettings(db, patch));
    const p2 = okVal(await SS.saveSettings(db, { aiModel: 'custom-model' }));
    expect([p2.srsIntervalModifier, p2.clozeLookahead]).toEqual([1.5, 100]);
    okVal(await SS.saveSettings(db, { clozeLookahead: null }));
    expect(okVal(await SS.loadAppSettings(db)).clozeLookahead).toBeNull();
    const got = [
      p1.theme,
      p2.theme,
      p2.aiModel,
      p2.semanticMatchDistance,
      p2.rewriteMaxCandidates,
      p2.rewriteMinSimilarity,
    ];
    expect(got).toEqual(['dark', 'dark', 'custom-model', 1.15, 200, 48]);
    expect([p2.practiceUsageCount, p2.customPrompts['generate-expression']]).toEqual([
      5,
      'Custom {{expression}}',
    ]);
    const bad: readonly unknown[] = [
      { srsIntervalModifier: 0.49 },
      { srsIntervalModifier: 3.01 },
      { srsIntervalModifier: 0 },
      { srsIntervalModifier: -1 },
      { srsIntervalModifier: Number.NaN },
      { clozeLookahead: -1 },
      { clozeLookahead: Number.MAX_SAFE_INTEGER + 1 },
      { clozeLookahead: 1.5 },
      { clozeConcurrency: 0 },
      { clozeConcurrency: 11 },
      { clozeConcurrency: 2.5 },
      { sketchExcerptCount: 0 },
      { sketchExcerptCount: 4 },
      { sketchExcerptCount: 1.5 },
      { semanticMatchDistance: 0.05 },
      { semanticMatchDistance: 2.1 },
      { rewriteMaxCandidates: 19 },
      { rewriteMinSimilarity: -1 },
      { rewriteMinSimilarity: 101 },
      { rewriteMinSimilarity: 0.5 },
      { rewriteDivider: 20 },
      { rewriteMaxCandidates: 201 },
      { rewriteMaxCandidates: 25.5 },
      { practiceUsageCount: -1 },
      { easyThreshold: 2 },
      { srsReward: 2.5 },
      { goodThreshold: 30 },
      { srsPenalty: 0.2 },
      null,
    ];
    for (const x of bad) expect(errVal(await SS.saveSettings(db, x)).code).toBe('VALIDATION_ERROR');
    expect(okVal(await SS.getSettings(db)).settings.aiModel).toBe('custom-model');
  });

  it('builds LlmGatewayConfig and validates AI and Sketch Engine over HTTP', async () => {
    const db = openMem();
    const srv = await startApiServer();
    const aiUrl = `${srv.baseUrl}/v1`;
    const customPrompts = { 'generate-glossary': 'Override {{term}}' };
    okVal(await SS.saveSettings(db, { aiUrl, aiKey: 'k1', aiModel: 'm1', customPrompts }));
    const opts: SS.SettingsServiceOptions = { timeoutMs: 2500 };
    const cfg: LlmGatewayConfig = okVal(await SS.buildLlmGatewayConfig(db, opts));
    const exp = { aiUrl, aiKey: 'k1', aiModel: 'm1', timeoutMs: 2500, customPrompts };
    expect(cfg).toMatchObject(exp);
    const ai = okVal(await SS.validateSettingsAiApi({ url: aiUrl, apiKey: 'k1', model: 'm1' }));
    const sk = okVal(
      await SS.validateSettingsSketchEngine({ url: `${srv.baseUrl}/sketch`, apiKey: 'sk1' }),
    );
    expect([ai.model, ai.latencyMs >= 0, Number.isFinite(Date.parse(sk.checkedAt))]).toEqual([
      'm1',
      true,
      true,
    ]);
  });
});

describe('taxonomy-service CRUD, migration, orphans, and validation (GLOS-2, SET-6)', () => {
  it('delegates all 8 taxonomy operations and validates names and sortOrder', async () => {
    const db = openMem();
    const up = (domain: string, field: string, sortOrder: number) =>
      Tax.upsertTaxonomyField(db, { domain, field, sortOrder });
    const r0 = okVal(await up('Finance', 'Rates', 2));
    okVal(await up('Finance', 'Credit', 1));
    await seedGlos(db, 'convexity', [{ domain: 'Finance', field: 'Rates' }]);
    const counts: readonly TR.TaxonomyCountItem[] = okVal(await Tax.getTaxonomyCounts(db));
    const labels = counts.map((c) => `${c.domain}/${c.field}:${String(c.cardCount)}`);
    expect([r0, labels]).toStrictEqual([
      { domain: 'Finance', field: 'Rates' },
      ['Finance/Credit:0', 'Finance/Rates:1'],
    ]);
    const items: readonly TR.TaxonomySortItem[] = [
      { domain: 'Finance', field: 'Rates', sortOrder: 0 },
      { domain: 'Finance', field: 'Credit', sortOrder: 3 },
    ];
    const reord = okVal(await Tax.reorderTaxonomyFields(db, { items }));
    const mDom = okVal(
      await Tax.migrateGlossaryDomain(db, { fromDomain: 'Finance', toDomain: 'Markets' }),
    );
    const mFldIn = { domain: 'Markets', fromField: 'Rates', toField: 'Bonds', targetDomain: 'Fix' };
    const mFld = okVal(await Tax.migrateGlossaryField(db, mFldIn));
    const del = okVal(await Tax.deleteTaxonomyField(db, { domain: 'Markets', field: 'Credit' }));
    expect([reord.updatedCount, mDom.updatedCards, mFld.updatedCards, del.deletedCount]).toEqual([
      2, 1, 1, 1,
    ]);
    const c2 = await seedGlos(db, 'duration', [{ domain: 'Fix', field: 'Bonds' }]);
    await sql`PRAGMA foreign_keys = OFF`.execute(db.kysely);
    const orphanRow = { card_id: c2.id, domain: 'Legacy', field: 'Orphan' };
    await db.kysely.insertInto('card_tags').values(orphanRow).execute();
    await sql`PRAGMA foreign_keys = ON`.execute(db.kysely);
    const orphans: readonly TR.OrphanedTagItem[] = okVal(await Tax.getOrphanedGlossaryTags(db));
    expect(orphans).toStrictEqual([{ domain: 'Legacy', field: 'Orphan', cardCount: 1 }]);
    const mappings: readonly TR.TagMigrationMapping[] = [
      { from: { domain: 'Legacy', field: 'Orphan' }, to: { domain: 'Fix', field: 'Bonds' } },
    ];
    const bMig = okVal(await Tax.batchMigrateGlossaryTags(db, { mappings }));
    expect([bMig.updatedCards, okVal(await Tax.getOrphanedGlossaryTags(db)).length]).toEqual([
      1, 0,
    ]);
    const bad = [
      up('  ', 'X', 0),
      up('Fin', 'X', -1),
      up('Fin', 'X', 1.5),
      Tax.reorderTaxonomyFields(db, { items: [{ domain: 'Fin', field: 'X', sortOrder: -2 }] }),
      Tax.deleteTaxonomyField(db, { domain: '' }),
    ];
    for (const call of bad) expect(errVal(await call).code).toBe('VALIDATION_ERROR');
  });
});

it('retires incompatible legacy prompt overrides without dropping other prompts', async () => {
  const db = openMem();
  const active = { 'practice-ai-version': 'Edit {{draft}}' };
  okVal(
    await setSettings(db, {
      customPrompts: {
        ...active,
        'practice-pure-listener': 'Legacy',
        'generate-revision-cloze': 'Legacy cloze',
      },
    }),
  );
  const loaded = okVal(await SS.getSettings(db));
  expect(loaded.settings.customPrompts).toEqual(active);
  expect(loaded.defaultPrompts['practice-essentials']).toContain('Reference Chain / Articles');
  expect(loaded.defaultPrompts['generate-revision-exercise']).toContain('sentenceWithBlank');
  expect(
    errVal(await SS.saveSettings(db, { customPrompts: { 'practice-pure-listener': 'Legacy' } }))
      .code,
  ).toBe('VALIDATION_ERROR');
  expect(
    errVal(await SS.saveSettings(db, { customPrompts: { 'generate-revision-cloze': 'Legacy' } }))
      .code,
  ).toBe('VALIDATION_ERROR');
});
