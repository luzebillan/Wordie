import type { z } from 'zod';
import * as Cards from '../../domain/cards';
import { resolveTaxonomyTags } from '../../domain/cards/taxonomy';
import type * as C from '../../shared/contracts/cards';
import {
  PROMPT_RESPONSE_SCHEMAS as SCH,
  type PromptOutputMap as P,
} from '../../shared/contracts/prompts';
import { err, ok, type Result } from '../../shared/contracts/result';
import type { DbHandle } from '../boundary/db/connection';
import * as Repo from '../boundary/db/repos/cards-repo';
import { listTaxonomyCounts, type TaxonomyCountItem } from '../boundary/db/repos/taxonomy-repo';
import * as Emb from '../boundary/embedder';
import {
  saveLocalImageFromPath,
  readLocalImage,
  detectImageExtension,
} from '../boundary/fs-archive/images';
import { downloadRemoteImage } from '../boundary/http-sketch';
import { callStructured } from '../boundary/llm-gateway';
import { buildLlmGatewayConfig, type SettingsServiceOptions } from './settings-service';

export type EmbedTextFn = (text: string) => Promise<Result<Float32Array>>;
export type CardServiceOptions = Readonly<{
  nowIso?: string;
  embedder?: Emb.EmbedderOptions;
  embedText?: EmbedTextFn;
  promptsDir?: string;
  timeoutMs?: number;
  timestampMs?: number;
  imagesDir?: string;
}>;
export type GetCardsInput = Readonly<{
  kind?: C.CardKind;
  state?: C.SrsState;
  tag?: C.TaxonomyTag;
}>;

type Res<T> = Promise<Result<T>>;
type Opts = CardServiceOptions;
type IdsIn = Readonly<{ ids: readonly number[] }>;
type ImgOut = Readonly<{ imageFilename: string }>;
type ExprIn = Readonly<{ expression: string; context?: string }>;
type DwIn = Readonly<{ promptZh: string; imageFilename?: string; context?: string }>;
type GlosIn = Readonly<{ term: string; context?: string }>;
type CardPrompt =
  'generate-expression' | 'generate-daily-word' | 'generate-glossary' | 'generate-ready-version';

const isPosInt = (n: number): boolean => Number.isInteger(n) && n >= 1;
const nowOf = (o?: Opts): string => o?.nowIso ?? new Date().toISOString();
const valErr = (path: string, message: string): Result<never> =>
  err({ code: 'VALIDATION_ERROR', issues: [{ path, message }], message });
const checkId = (id: number): Result<number> =>
  isPosInt(id) ? ok(id) : valErr('id', 'Invalid id');
const reqText = (v: string, path: string): Result<string> => {
  const s = v.trim();
  return s.length > 0 ? ok(s) : valErr(path, `${path} must not be empty`);
};
const checkIds = (ids: readonly number[]): Result<readonly number[]> => {
  if (ids.length === 0) return valErr('ids', 'ids must not be empty');
  const bad = ids.findIndex((id) => !isPosInt(id));
  return bad === -1 ? ok(ids) : valErr(`ids[${String(bad)}]`, 'Invalid card id');
};
const llmOpts = (o?: Opts): SettingsServiceOptions => ({
  ...(o?.promptsDir !== undefined ? { promptsDir: o.promptsDir } : {}),
  ...(o?.timeoutMs !== undefined ? { timeoutMs: o.timeoutMs } : {}),
});
const optCtx = (context?: string): Readonly<{ context?: string }> => {
  const c = context?.trim();
  return c !== undefined ? { context: c } : {};
};
async function embedDraft(draft: Cards.NormalizedCardDraft, o?: Opts): Res<Buffer> {
  const fn: EmbedTextFn = o?.embedText ?? ((t) => Emb.embedText(t, o?.embedder));
  const vec = await fn(Cards.buildC3Text(draft));
  return vec.ok ? Emb.float32ToBlob(vec.value) : vec;
}
async function runPrompt<K extends CardPrompt>(
  db: DbHandle,
  id: K,
  payload: Readonly<Record<string, unknown>>,
  schema: z.ZodType<P[K]>,
  o?: Opts,
  imageUrl?: string,
): Res<P[K]> {
  const cfg = await buildLlmGatewayConfig(db, llmOpts(o));
  if (!cfg.ok) return cfg;
  const res = await callStructured(id, payload, schema, cfg.value, imageUrl);
  return res.ok ? ok(res.value.data) : res;
}
export const getCards = (db: DbHandle, input?: GetCardsInput): Res<readonly C.CardEntity[]> =>
  Repo.listCards(db, input);
export async function getCard(db: DbHandle, input: Readonly<{ id: number }>): Res<C.CardEntity> {
  const id = checkId(input.id);
  return id.ok ? Repo.getCardById(db, id.value) : id;
}
export async function createCard(
  db: DbHandle,
  input: C.CreateCardInput,
  o?: Opts,
): Res<C.CardEntity> {
  const d = Cards.validateCreateCardInput(input);
  if (!d.ok) return d;
  const b = await embedDraft(d.value, o);
  return b.ok
    ? Repo.insertCard(db, { draft: d.value, embeddingBlob: b.value, nowIso: nowOf(o) })
    : b;
}
export async function updateCard(
  db: DbHandle,
  input: C.UpdateCardInput,
  o?: Opts,
): Res<C.CardEntity> {
  const id = checkId(input.id);
  if (!id.ok) return id;
  const d = Cards.validateCreateCardInput(input.patch);
  if (!d.ok) return d;
  const cur = await Repo.getCardById(db, id.value);
  if (!cur.ok) return cur;
  const b = await embedDraft(d.value, o);
  return b.ok
    ? Repo.updateCard(db, {
        id: id.value,
        draft: d.value,
        embeddingBlob: b.value,
        nowIso: nowOf(o),
      })
    : b;
}
export async function deleteCards(
  db: DbHandle,
  input: IdsIn,
): Res<Readonly<{ deletedCount: number }>> {
  const ids = checkIds(input.ids);
  return ids.ok ? Repo.deleteCards(db, ids.value) : ids;
}
export async function resetCardsProgress(
  db: DbHandle,
  input: IdsIn,
  o?: Opts,
): Res<Readonly<{ resetCount: number }>> {
  const ids = checkIds(input.ids);
  return ids.ok ? Repo.resetCardsProgress(db, ids.value, nowOf(o)) : ids;
}
export async function incrementCardCounter(
  db: DbHandle,
  input: Readonly<{ id: number; counter: Cards.CardCounter }>,
  o?: Opts,
): Res<C.CardEntity> {
  const id = checkId(input.id);
  return id.ok ? Repo.incrementCardCounter(db, id.value, input.counter, nowOf(o)) : id;
}
export async function uploadLocalImage(
  dir: string,
  i: { sourcePath: string },
  o?: Opts,
): Res<ImgOut> {
  const p = reqText(i.sourcePath, 'sourcePath');
  return p.ok ? saveLocalImageFromPath(dir, p.value, o?.timestampMs) : p;
}
export const downloadCardImage = (dir: string, i: { url: string }, o?: Opts): Res<ImgOut> =>
  downloadRemoteImage(dir, {
    url: i.url,
    ...(o?.timeoutMs !== undefined ? { timeoutMs: o.timeoutMs } : {}),
    ...(o?.timestampMs !== undefined ? { timestampMs: o.timestampMs } : {}),
  });
export async function generateExpression(
  db: DbHandle,
  i: ExprIn,
  o?: Opts,
): Res<P['generate-expression']> {
  const expr = reqText(i.expression, 'expression');
  if (!expr.ok) return expr;
  const body = { expression: expr.value, ...optCtx(i.context) };
  return runPrompt(db, 'generate-expression', body, SCH['generate-expression'], o);
}
export async function generateDailyWord(
  db: DbHandle,
  i: DwIn,
  o?: Opts,
): Res<P['generate-daily-word']> {
  const promptZh = i.promptZh.trim();
  if (!promptZh && i.imageFilename === undefined)
    return valErr('promptZh', 'Provide a concept or attach an image.');
  let imageUrl: string | undefined;
  if (i.imageFilename !== undefined) {
    if (o?.imagesDir === undefined) return valErr('imageFilename', 'Missing image directory');
    const image = await readLocalImage(o.imagesDir, i.imageFilename);
    if (!image.ok) return image;
    const ext = detectImageExtension(image.value.bytes);
    if (ext === null) return valErr('imageFilename', 'Unsupported image');
    imageUrl =
      'data:image/' +
      (ext === 'jpg' ? 'jpeg' : ext) +
      ';base64,' +
      image.value.bytes.toString('base64');
  }
  return runPrompt(
    db,
    'generate-daily-word',
    { promptZh, ...optCtx(i.context) },
    SCH['generate-daily-word'],
    o,
    imageUrl,
  );
}
const formatExistingTaxonomy = (items: readonly TaxonomyCountItem[]): string => {
  if (items.length === 0) return '(none)';
  const byDomain = new Map<string, string[]>();
  for (const { domain, field } of items) {
    const fields = byDomain.get(domain);
    if (fields === undefined) byDomain.set(domain, [field]);
    else if (!fields.includes(field)) fields.push(field);
  }
  return [...byDomain.entries()].map(([d, fs]) => `- ${d}: ${fs.join(', ')}`).join('\n');
};
export async function generateGlossary(
  db: DbHandle,
  i: GlosIn,
  o?: Opts,
): Res<P['generate-glossary']> {
  const term = reqText(i.term, 'term');
  if (!term.ok) return term;
  const tax = await listTaxonomyCounts(db);
  if (!tax.ok) return tax;
  const existingDomains = [...new Set(tax.value.map((t) => t.domain))];
  const existingTaxonomy = formatExistingTaxonomy(tax.value);
  const body = { term: term.value, existingDomains, existingTaxonomy, ...optCtx(i.context) };
  const generated = await runPrompt(db, 'generate-glossary', body, SCH['generate-glossary'], o);
  if (!generated.ok) return generated;
  const tags = resolveTaxonomyTags(tax.value, generated.value.suggestedTags);
  return tags.ok ? ok({ ...generated.value, suggestedTags: tags.value }) : tags;
}
export async function generateReadyVersion(
  db: DbHandle,
  i: { text: string },
  o?: Opts,
): Res<P['generate-ready-version']> {
  const text = reqText(i.text, 'text');
  if (!text.ok) return text;
  return runPrompt(
    db,
    'generate-ready-version',
    { text: text.value },
    SCH['generate-ready-version'],
    o,
  );
}
