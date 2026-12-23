import type { AppSettings } from '../../shared/contracts/settings';
import type { DomainError } from '../../shared/contracts/errors';
import type { SketchFallback } from '../../shared/contracts/result';
import { lookupSketch } from '../boundary/http-sketch';
import { fingerprint } from '../boundary/db/repos/cloze-history-repo';

export type Evidence = Readonly<{
  lines: readonly string[];
  fallback?: SketchFallback;
  statusCode?: number;
  retryAfterMs?: number;
}>;
const without = (fallback: SketchFallback): Evidence => ({ lines: [], fallback });

function failure(error: DomainError): Evidence {
  if (error.code !== 'EXTERNAL_API_ERROR') return without('sketch_unavailable');
  if (error.timedOut === true) return without('sketch_timeout');
  const { statusCode } = error;
  if (statusCode === undefined) return without('sketch_unavailable');
  const reason = statusCode === 429 || statusCode === 402 ? 'sketch_quota' : 'sketch_unavailable';
  return {
    ...without(reason),
    statusCode,
    ...(error.retryAfterMs !== undefined && { retryAfterMs: error.retryAfterMs }),
  };
}

export function sketchError(reason: SketchFallback, statusCode?: number, retryAfterMs?: number) {
  const http = statusCode === undefined ? '' : ` (HTTP ${String(statusCode)})`;
  const messages = {
    sketch_no_match: 'No matching example. Check the expression or retry.',
    sketch_unconfigured: 'Configure Sketch Engine in Settings.',
    sketch_timeout: 'Sketch Engine timed out. Retry later.',
    sketch_quota: `Sketch Engine quota or rate limit reached${http}.`,
    sketch_custom_prompt: 'Add {{corpus}} to your custom revision prompt.',
    sketch_unavailable:
      statusCode === 401 || statusCode === 403
        ? `Sketch Engine denied access${http}. Check credentials and corpus access.`
        : `Sketch Engine unavailable${http}. Retry later.`,
  };
  return {
    code: 'EXTERNAL_API_ERROR',
    service: 'sketch_engine',
    sketchReason: reason,
    ...(retryAfterMs !== undefined && { retryAfterMs }),
    message: messages[reason],
    ...(statusCode !== undefined && { statusCode }),
    ...(reason === 'sketch_timeout' && { timedOut: true }),
  } as const satisfies DomainError;
}

export function needsSketch(s: AppSettings) {
  return (
    s.sketchEnabled &&
    !!s.aiKey.trim() &&
    !!s.sketchEngineKey.trim() &&
    !!s.sketchEngineUrl.trim() &&
    !incompatible(s.customPrompts['generate-revision-exercise'])
  );
}

export async function clozeEvidence(
  s: AppSettings,
  expression: string,
  {
    previous = [],
    timeoutMs = 60_000,
  }: Readonly<{
    previous?: readonly string[];
    timeoutMs?: number;
  }> = {},
): Promise<Evidence> {
  if (!s.sketchEnabled || !s.aiKey.trim()) return { lines: [] };
  if (!s.sketchEngineKey.trim() || !s.sketchEngineUrl.trim()) return without('sketch_unconfigured');
  if (incompatible(s.customPrompts['generate-revision-exercise']))
    return without('sketch_custom_prompt');
  const res = await lookupSketch(
    { url: s.sketchEngineUrl, apiKey: s.sketchEngineKey, timeoutMs },
    expression,
  );
  if (!res.ok) return failure(res.error);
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
