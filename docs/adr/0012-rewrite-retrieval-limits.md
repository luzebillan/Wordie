# ADR-0012: Configurable Rewrite candidate limits

- **Status:** Accepted
- **Date:** 2026-12-16
- **Supersedes:** ADR-0011 for pool size and minimum similarity only

## Context

The 48% primary threshold prioritizes strong matches. Synonym matches and final backfill can admit weaker candidates. The legacy divider never controlled this pipeline. The owner wants independent control over the number and relevance of cards submitted to Pass B.

## Decision

Keep the first 20 dense slots and existing channel order. Limit the full intent-based pool to 20–200 cards (default 100). Keep the sliding-window fallback cap at 20. Apply an optional inclusive minimum to each card's best eligible unrounded cosine across queries, after lemma exclusions and before allocating slots. This floor applies to all channels including synonyms. Leave it disabled by default to preserve existing recall. Skip Pass B on an empty pool and retain the corrected draft.

Load the settings at run time even when Developer Mode is hidden. Carry a snapshot into diagnostics and single-card probes. Ignore the old divider on upgrade. Keep the threshold independent of similar-card search.

## Consequences

A higher floor can exclude useful synonyms. A larger pool can increase latency and model cost. Domain and service tests should check boundary scores, overflow, fallback, empty pools and probe consistency.
