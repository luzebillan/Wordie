import type { AppSettings } from '../../shared/contracts/settings';
import type { DomainError } from '../../shared/contracts/errors';
import type { SketchFallback } from '../../shared/contracts/result';
import { lookupSketch } from '../boundary/http-sketch';
import { fingerprint } from '../boundary/db/repos/cloze-history-repo';

type Evidence = Readonly<{ lines: readonly string[]; fallback?: SketchFallback }>;
const without = (fallback: SketchFallback): Evidence => ({ lines: [], fallback });

function failure(error: DomainError): SketchFallback {
  if (error.code !== 'EXTERNAL_API_ERROR') return 'sketch_unavailable';
  if (error.timedOut === true) return 'sketch_timeout';
  if (error.statusCode === 429 || error.statusCode === 402) return 'sketch_quota';
  return 'sketch_unavailable';
}

export async function clozeEvidence(
  s: AppSettings,
  expression: string,
  {
    previous = [],
    timeoutMs = 60_000,
    retryDelayMs = 1000,
  }: Readonly<{
    previous?: readonly string[];
    timeoutMs?: number;
    retryDelayMs?: number;
  }> = {},
): Promise<Evidence> {
  if (!s.sketchEnabled || !s.aiKey.trim()) return { lines: [] };
  if (!s.sketchEngineKey.trim() || !s.sketchEngineUrl.trim()) return without('sketch_unconfigured');
  if (incompatible(s.customPrompts['generate-revision-cloze']))
    return without('sketch_custom_prompt');
  const res = await lookupWithRetry(s, expression, timeoutMs, retryDelayMs);
  if (!res.ok) return without(failure(res.error));
  if (!res.value.length) return without('sketch_no_match');
  return { lines: selectExamples(res.value, previous, s.sketchExcerptCount) };
}

function selectExamples(lines: readonly string[], previous: readonly string[], limit: number) {
  const unique = new Map(lines.map((line) => [fingerprint(line), line]));
  const ranked = [...unique].map(([hash, line]) => ({
    line,
    rank: previous.indexOf(hash),
    tie: Math.random(),
  }));
  ranked.sort((a, b) => a.rank - b.rank || a.tie - b.tie);
  const unseen = ranked.filter((example) => example.rank === -1);
  if (unseen.length) return unseen.slice(0, limit).map((example) => example.line);
  // For a tiny pool, rotate one context instead of resending the entire set.
  return ranked.slice(0, ranked.length <= limit ? 1 : limit).map((example) => example.line);
}

function incompatible(template: string | undefined) {
  return template !== undefined && template.trim().length > 0 && !template.includes('{{corpus}}');
}

async function lookupWithRetry(
  s: AppSettings,
  expression: string,
  timeoutMs: number,
  retryDelayMs: number,
) {
  const lookup = () =>
    lookupSketch({ url: s.sketchEngineUrl, apiKey: s.sketchEngineKey, timeoutMs }, expression);
  let res = await lookup();
  if (!res.ok && res.error.code === 'EXTERNAL_API_ERROR') {
    const status = res.error.statusCode;
    if (status === undefined || status === 408 || status === 429 || status >= 500) {
      await new Promise((resolve) =>
        setTimeout(resolve, status === 429 ? retryDelayMs * 4 : retryDelayMs),
      );
      res = await lookup();
    }
  }
  return res;
}
