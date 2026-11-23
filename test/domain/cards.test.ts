import { describe, expect, it } from 'vitest';
import {
  buildC3Text,
  createNewCardDefaults,
  incrementCardCounter,
  isValidImageFilename,
  validateCreateCardInput,
  type CardCounter,
  type NewCardDefaults,
  type NormalizedCardDraft,
} from '../../src/domain/cards';
import type {
  CardEntity,
  CreateCardInput,
  RegisterStyle,
  SyntacticCategory,
  UsefulExpressionCard,
} from '../../src/shared/contracts/cards';
import type { DomainError } from '../../src/shared/contracts/errors';
import type { Result } from '../../src/shared/contracts/result';

const IMG = 'img_1700000000000_0123abcd.png';
const LP = 'zh-en' as const;
const STYLES = ['General', 'Formal', 'Informal', 'Academic', 'Spoken', 'Written'] as const;
const CATS = ['Noun Phrase', 'Verb Phrase', 'Adjective Phrase', 'Sentence'] as const;
const USEFUL = {
  kind: 'useful_expression' as const,
  expression: 'amber',
  definition: 'glow',
  style: 'General' as const,
};
const GLOSS = {
  kind: 'glossary' as const,
  termCn: '术语',
  termEn: 'term',
  defCn: '释义',
  defEn: 'gloss',
  tags: [{ domain: 'DomA', field: 'Fld1' }],
};
const READY = {
  kind: 'ready_version' as const,
  sourceZh: '短语',
  translationsEn: ['opt one'],
  syntacticCategory: 'Sentence' as const,
};
const tag = (domain: string, field: string) => ({ domain, field });
const dw = (f: Record<string, unknown>) => ({ kind: 'daily_word', ...f });
const badFields = (base: Record<string, unknown>, map: Record<string, readonly unknown[]>) =>
  Object.entries(map).flatMap(([k, vals]) => vals.map((v) => ({ ...base, [k]: v })));

const parseOk = (input: unknown): NormalizedCardDraft => {
  const res: Result<NormalizedCardDraft> = validateCreateCardInput(input);
  expect(res.ok).toBe(true);
  if (!res.ok) throw new Error(`Expected ok, got ${res.error.code}: ${res.error.message}`);
  return res.value;
};

const parseErr = (input: unknown): Extract<DomainError, { code: 'VALIDATION_ERROR' }> => {
  const res: Result<NormalizedCardDraft> = validateCreateCardInput(input);
  expect(res.ok).toBe(false);
  if (res.ok || res.error.code !== 'VALIDATION_ERROR') throw new Error('Expected VALIDATION_ERROR');
  expect(res.error.message.trim().length).toBeGreaterThan(0);
  expect(res.error.issues.length).toBeGreaterThan(0);
  for (const issue of res.error.issues) {
    expect(Object.keys(issue).sort()).toEqual(['message', 'path']);
    expect(issue.message.trim().length).toBeGreaterThan(0);
  }
  return res.error;
};

const allInvalid = (items: readonly unknown[]): boolean =>
  items.every((item) => parseErr(item).issues.length > 0);

describe('isValidImageFilename', () => {
  it('accepts valid filenames across all four supported extensions', () => {
    const valid =
      `${IMG} img_1700000000000_9876ef01.jpg img_1700000000000_abcdef09.jpeg img_1700000000000_0000ffff.webp`.split(
        ' ',
      );
    expect(valid.every((name) => isValidImageFilename(name))).toBe(true);
  });

  it('rejects invalid prefix, timestamp, hex, extension, path traversal, or spaces', () => {
    const tokens =
      'pic_1700000000000_0123abcd.png img_170000000000_0123abcd.png img_17000000000000_0123abcd.png img_170000000000a_0123abcd.png img_1700000000000_0123ABCD.png img_1700000000000_0123abcg.png img_1700000000000_0123abc.png img_1700000000000_0123abcde.png img_1700000000000_0123abcdXpng img_1700000000000_0123abcd.gif img_1700000000000_0123abcd.svg img_1700000000000_0123abcd.PNG ../img_1700000000000_0123abcd.png sub/img_1700000000000_0123abcd.png'.split(
        ' ',
      );
    const bad = ['', ` ${IMG}`, `${IMG} `, `${IMG}\n`, ...tokens];
    expect(bad.every((name) => !isValidImageFilename(name))).toBe(true);
  });
});

describe('validateCreateCardInput common rules', () => {
  it('defaults omitted languagePair to zh-en and accepts explicit zh-en', () => {
    const omitted: CreateCardInput = USEFUL;
    const explicit: CreateCardInput = { ...USEFUL, languagePair: LP };
    expect([parseOk(omitted).languagePair, parseOk(explicit).languagePair]).toEqual([LP, LP]);
  });

  it('rejects non-objects, unknown kinds, unsupported languagePair, and extra keys', () => {
    const scalars: readonly unknown[] = [null, undefined, 'plain', 42, [], {}];
    const map = { kind: ['flashcard'], languagePair: ['zh-fr'], front: ['a'], back: ['b'] };
    const extraDw = dw({ promptZh: '甲', candidates: ['cup'], extra: 1 });
    expect(allInvalid([...scalars, ...badFields(USEFUL, map), extraDw])).toBe(true);
  });
});

describe('validateCreateCardInput useful_expression', () => {
  it('trims fields, defaults examples, omits blank nuance, and accepts all six styles', () => {
    const empty: readonly string[] = [];
    const base = { ...USEFUL, languagePair: LP, meaning: 'glow', examples: empty };
    const pad = { expression: ' amber ', definition: ' glow ', nuance: ' note ' };
    const full = parseOk({ ...USEFUL, ...pad, examples: [' A. ', ' B. '], style: 'Academic' });
    const want = { ...base, nuance: 'note', examples: ['A.', 'B.'], style: 'Academic' };
    expect(full).toStrictEqual(want);
    for (const style of STYLES) {
      const s: RegisterStyle = style;
      const input = s === 'General' ? USEFUL : { ...USEFUL, nuance: '   ', style: s };
      expect(parseOk(input)).toStrictEqual({ ...base, style: s });
    }
  });

  it('rejects blank or multiline expression, blank definition, invalid style, and blank examples', () => {
    const bad = badFields(USEFUL, {
      expression: ['', '   ', 'a\nb', 'a\rb'],
      definition: ['', ' \t '],
      style: ['Slang'],
      examples: [['ok', '   '], ['']],
    });
    expect(allInvalid(bad)).toBe(true);
  });
});

describe('validateCreateCardInput daily_word', () => {
  it('accepts text-only, image-only, and combined daily_word drafts with canonical fields', () => {
    const want = (expression: string, meaning: string, extra: Record<string, unknown>) => ({
      languagePair: LP,
      kind: 'daily_word',
      expression,
      meaning,
      ...extra,
    });
    const tOnly = parseOk(dw({ promptZh: ' 甲 ', candidates: [' cup ', ' mug '] }));
    const tExtra = { promptZh: '甲', candidates: ['cup', 'mug'] };
    expect(tOnly).toStrictEqual(want('cup / mug', '甲', tExtra));
    const iOnly = parseOk(dw({ imageFilename: IMG, candidates: ['spoon'] }));
    expect(iOnly).toStrictEqual(want('spoon', '', { imageFilename: IMG, candidates: ['spoon'] }));
    const both = parseOk(dw({ promptZh: '乙', imageFilename: IMG, candidates: ['tray', 'bowl'] }));
    const bExtra = { promptZh: '乙', imageFilename: IMG, candidates: ['tray', 'bowl'] };
    expect(both).toStrictEqual(want('tray / bowl', '乙', bExtra));
  });

  it('rejects missing prompt and image, placeholder promptZh, bad image, and bad candidates', () => {
    const bad = [
      { candidates: ['cup'] },
      { promptZh: '   ', candidates: ['cup'] },
      { promptZh: '[Image Only]', candidates: ['cup'] },
      { promptZh: ' [image only] ', imageFilename: IMG, candidates: ['cup'] },
      { promptZh: '甲', candidates: [] },
      { promptZh: '甲', candidates: ['cup', '  '] },
      { promptZh: '甲', candidates: ['Cup', ' cup '] },
      { promptZh: '甲', imageFilename: 'bad.png', candidates: ['cup'] },
    ].map(dw);
    expect(allInvalid(bad)).toBe(true);
  });
});

describe('validateCreateCardInput glossary', () => {
  it('trims glossary fields and tags, derives canonical fields, and allows zero or distinct tags', () => {
    const pad = { termCn: ' 术语 ', termEn: ' term ', defCn: ' 释义 ', defEn: ' gloss ', tags: [] };
    const want = { ...GLOSS, languagePair: LP, expression: 'term', meaning: 'gloss', tags: [] };
    expect(parseOk({ ...GLOSS, ...pad })).toStrictEqual(want);
    const dirty = [tag(' DomA ', ' Fld1 '), tag('DomA', 'Fld2'), tag('DomB', 'Fld1')];
    const clean = [tag('DomA', 'Fld1'), tag('DomA', 'Fld2'), tag('DomB', 'Fld1')];
    const multi = parseOk({ ...GLOSS, tags: dirty });
    expect(multi.kind === 'glossary' ? multi.tags : []).toStrictEqual(clean);
  });

  it('rejects blank glossary fields, blank tag parts, and duplicate domain-field tags', () => {
    const bad = badFields(GLOSS, {
      termCn: ['  '],
      termEn: [''],
      defCn: ['  '],
      defEn: [''],
      tags: [[tag(' ', 'Fld1')], [tag('DomA', '')], [tag('DomA', 'Fld1'), tag(' DomA ', ' Fld1 ')]],
    });
    expect(allInvalid(bad)).toBe(true);
  });
});

describe('validateCreateCardInput ready_version', () => {
  it('trims fields, derives canonical expression and meaning, and accepts all categories', () => {
    const raw = { ...READY, sourceZh: ' 短语 ', translationsEn: [' a ', ' b '] };
    const canon = {
      languagePair: LP,
      expression: 'a / b',
      meaning: '短语',
      translationsEn: ['a', 'b'],
    };
    const base = { ...READY, ...canon };
    for (const cat of CATS) {
      const syntacticCategory: SyntacticCategory = cat;
      expect(parseOk({ ...raw, syntacticCategory })).toStrictEqual({ ...base, syntacticCategory });
    }
  });

  it('rejects blank sourceZh, invalid category, and empty, blank, or duplicate translations', () => {
    const bad = badFields(READY, {
      sourceZh: ['   '],
      syntacticCategory: ['Clause'],
      translationsEn: [[], ['opt one', '  '], ['Opt One', ' opt one ']],
    });
    expect(allInvalid(bad)).toBe(true);
  });
});

describe('buildC3Text', () => {
  it('formats expression and non-empty meaning with an em-dash across all four card kinds', () => {
    const drafts = [
      parseOk(USEFUL),
      parseOk(dw({ promptZh: '概念', candidates: ['cup', 'mug'] })),
      parseOk(GLOSS),
      parseOk({ ...READY, translationsEn: ['opt one', 'opt two'] }),
    ];
    expect(drafts.map((d) => buildC3Text(d))).toEqual([
      'amber \u2014 glow',
      'cup / mug \u2014 概念',
      'term \u2014 gloss',
      'opt one / opt two \u2014 短语',
    ]);
  });

  it('returns expression without trailing separator when meaning is empty', () => {
    const imgOnly = parseOk(dw({ imageFilename: IMG, candidates: ['spoon', 'tray'] }));
    expect(buildC3Text(imgOnly)).toBe('spoon / tray');
    expect(buildC3Text({ expression: 'single', meaning: '' })).toBe('single');
  });
});

describe('createNewCardDefaults', () => {
  it('builds initial counter, SRS, and timestamp defaults from nowIso', () => {
    const now = '2026-11-23T06:30:00.000Z';
    const defaults: NewCardDefaults = createNewCardDefaults(now);
    const cnt = { encounterCount: 0, useCount: 0, manualReviewCount: 0 };
    const srs = { state: 0, repetitions: 0, intervalDays: 0, easeFactor: 2.5, lapses: 0 };
    const ts = { nextReviewDate: now, createdAt: now, updatedAt: now };
    expect(defaults).toStrictEqual({ ...cnt, ...srs, ...ts });
  });
});

describe('incrementCardCounter', () => {
  it('immutably increments only the requested counter and updates updatedAt', () => {
    const next = '2026-11-23T08:00:00.000Z';
    const base = { id: 7, languagePair: LP, meaning: 'glow', examples: ['A.'] };
    const cnt = { encounterCount: 2, useCount: 5, manualReviewCount: 3 };
    const srs = { state: 2 as const, repetitions: 4, intervalDays: 12, easeFactor: 2.3, lapses: 1 };
    const t0 = '2026-11-01T00:00:00.000Z';
    const t1 = '2026-11-10T00:00:00.000Z';
    const t2 = '2026-11-30T00:00:00.000Z';
    const ts = { nextReviewDate: t2, createdAt: t0, updatedAt: t1 };
    const card: UsefulExpressionCard = { ...USEFUL, ...base, ...cnt, ...srs, ...ts };
    const targets: readonly (readonly [CardCounter, number])[] = [
      ['encounterCount', 3],
      ['useCount', 6],
      ['manualReviewCount', 4],
    ];
    for (const [counter, value] of targets) {
      const updated: CardEntity = incrementCardCounter(card, counter, next);
      expect(updated).not.toBe(card);
      expect(updated).toStrictEqual({ ...card, [counter]: value, updatedAt: next });
    }
    expect([card.encounterCount, card.useCount, card.manualReviewCount]).toEqual([2, 5, 3]);
    expect(card.updatedAt).toBe(t1);
  });
});
