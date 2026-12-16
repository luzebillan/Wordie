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

export async function clozeEvidence(s: AppSettings, expression: string): Promise<Evidence> {
  if (!s.sketchEnabled || !s.aiKey.trim()) return { lines: [] };
  if (!s.sketchEngineKey.trim() || !s.sketchEngineUrl.trim()) return without('sketch_unconfigured');
  const custom = s.customPrompts['generate-revision-cloze']?.trim();
  if (custom !== undefined && custom.length > 0 && !custom.includes('{{corpus}}'))
    return without('sketch_custom_prompt');
  const res = await lookupSketch({ url: s.sketchEngineUrl, apiKey: s.sketchEngineKey }, expression);
  if (!res.ok) return without(failure(res.error));
  return res.value.length
    ? { lines: res.value.slice(0, s.sketchExcerptCount) }
    : without('sketch_no_match');
}
