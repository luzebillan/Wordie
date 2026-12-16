import type { TaxonomyTag } from '../../shared/contracts/cards';
import { err, ok, type Result } from '../../shared/contracts/result';

const ambiguous = (name: string): Result<never> =>
  err({
    code: 'CONFLICT_ERROR',
    reason: 'ambiguous_taxonomy_case',
    message: `Multiple categories match "${name}". Use the exact spelling or merge them in Settings → Taxonomy.`,
  });

export function resolveTaxonomyTag(
  existing: readonly TaxonomyTag[],
  { domain, field }: TaxonomyTag,
): Result<TaxonomyTag> {
  const domainKey = domain.toLowerCase();
  const fieldKey = field.toLowerCase();
  const candidates = existing.filter((t) => t.domain.toLowerCase() === domainKey);
  const pairs = candidates.filter((t) => t.field.toLowerCase() === fieldKey);
  // Older databases can contain distinct tags that differ only in capitalization.
  if (pairs.some((t) => t.domain === domain && t.field === field)) return ok({ domain, field });
  if (pairs.length > 1) return ambiguous(`${domain} / ${field}`);
  const match = pairs[0];
  if (match) return ok({ domain: match.domain, field: match.field });

  const domains = new Set(candidates.map((t) => t.domain));
  if (domains.has(domain)) return ok({ domain, field });
  if (domains.size > 1) return ambiguous(domain);
  return ok({ domain: candidates[0]?.domain ?? domain, field });
}

export function resolveTaxonomyTags(
  existing: readonly TaxonomyTag[],
  tags: readonly TaxonomyTag[],
): Result<TaxonomyTag[]> {
  const known = [...existing];
  const resolved: TaxonomyTag[] = [];
  for (const tag of tags) {
    const result = resolveTaxonomyTag(known, tag);
    if (!result.ok) return result;
    const { domain, field } = result.value;
    if (resolved.some((t) => t.domain === domain && t.field === field)) continue;
    resolved.push(result.value);
    if (!known.some((t) => t.domain === domain && t.field === field)) known.push(result.value);
  }
  return ok(resolved);
}
