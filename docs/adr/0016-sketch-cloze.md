# ADR-0016 Optional corpus evidence for Revision

Accepted 2026-12-17

## Context

The previous account expiry probe could not demonstrate concordance access. Cloze generation already uses a bounded queue and epoch invalidation.

## Decision

Use the [Sketch Engine JSON API](https://www.sketchengine.eu/documentation/api-documentation/) with Bearer authentication and the same English concordance query for validation and Revision. Persist the time of successful validation separately from legacy expiry. Enable lookup by default. Only send the target expression to Sketch. Pass one cleaned excerpt by default (configurable limit of 1–3) as untrusted data to the configured model once per generation, reusing them on retry. Keep source counts and typed fallback reasons in memory, without storing excerpts.

## Trade-offs

Literal token queries miss some inflections. Bound each lookup to 2.5 seconds and continue with model-only generation on a miss or service failure. A disabled lookup is intentional. Existing custom prompts without a corpus placeholder keep their behavior.
