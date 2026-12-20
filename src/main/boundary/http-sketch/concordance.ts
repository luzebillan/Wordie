import { z } from 'zod';

const SAMPLE_SIZE = 30;

const tokens = z.array(z.object({ str: z.string() }));
const response = z.object({
  Lines: z.array(z.object({ Left: tokens, Kwic: tokens, Right: tokens })),
  error: z.string().max(0).optional(),
});

export function parseConcordance(raw: unknown): string[] | undefined {
  const parsed = response.safeParse(raw);
  if (!parsed.success) return undefined;
  const snippets = new Set<string>();
  for (const line of parsed.data.Lines) {
    if (!line.Kwic.some((t) => t.str.trim())) continue;
    const text = [...line.Left, ...line.Kwic, ...line.Right]
      .map((t) => t.str)
      .join(' ')
      .replace(/<[^>]*>/gu, ' ')
      .replace(/\s+/gu, ' ')
      .replace(/ ([.,!?;:])/gu, '$1')
      .trim();
    if (text.length >= 12 && text.length <= 500) snippets.add(text);
    if (snippets.size === SAMPLE_SIZE) break;
  }
  return [...snippets];
}

export function concordanceUrl(
  base: string,
  expression: string,
  sample: boolean,
): string | undefined {
  const words = expression
    .toLowerCase()
    .replaceAll('’', "'")
    .match(/one's|[\p{L}\p{N}]+/gu);
  if (!words || words.length > 24 || expression.length > 300) return undefined;
  const url = new URL(base);
  url.pathname =
    url.pathname.replace(/\/+$/u, '').replace(/\/(?:concordance|view)$/u, '') + '/view';
  const tokens: string[] = [];
  let gap = false;
  for (const word of words) {
    if (["one's", 'oneself', 'ones', 'someone', 'something', 'sb', 'sth', 'be'].includes(word)) {
      gap = true;
      continue;
    }
    if (gap && tokens.length) tokens.push('[]{1,2}');
    gap = false;
    tokens.push('[lc="' + word + '" | lemma_lc="' + word + '"]');
  }
  if (!tokens.length) return undefined;
  const q = 'q' + tokens.join(' ');
  url.search = new URLSearchParams({
    corpname: 'preloaded/ententen21_tt31',
    format: 'json',
    q,
    viewmode: 'sen',
    attrs: 'word',
    ctxattrs: 'word',
    pagesize: sample ? String(SAMPLE_SIZE) : '6',
    ...(sample ? { asyn: '0' } : {}),
    async: '0',
  }).toString();
  if (sample) url.searchParams.append('q', 'r' + String(SAMPLE_SIZE));
  return url.toString();
}
