import type { AppSettings } from '../../shared/contracts/settings';
import type { DomainError } from '../../shared/contracts/errors';
import type { SketchFallback } from '../../shared/contracts/result';
import { lookupSketch } from '../boundary/http-sketch';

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
  timeoutMs = 60_000,
  retryDelayMs = 1000,
): Promise<Evidence> {
  if (!s.sketchEnabled || !s.aiKey.trim()) return { lines: [] };
  if (!s.sketchEngineKey.trim() || !s.sketchEngineUrl.trim()) return without('sketch_unconfigured');
  if (incompatible(s.customPrompts['generate-revision-cloze']))
    return without('sketch_custom_prompt');
  const res = await lookupWithRetry(s, expression, timeoutMs, retryDelayMs);
  if (!res.ok) return without(failure(res.error));
  if (!res.value.length) return without('sketch_no_match');
  const offset = Math.floor(Math.random() * res.value.length);
  const examples = [...res.value.slice(offset), ...res.value.slice(0, offset)];
  return { lines: examples.slice(0, s.sketchExcerptCount) };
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
