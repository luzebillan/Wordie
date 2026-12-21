# 0024 Revision corpus scheduling

Accepted 2026-12-21. Amends ADR-0010, ADR-0018, ADR-0019 and ADR-0023.

## Context

During an outage, full lookahead can turn 90 expressions into 180 failed HTTP
requests. In a local replay of persistent 503 responses, v2.3.2 stopped after
three. A single FIFO worker also makes a shuffled front wait behind a slow lookup.

## Decision

Keep the v3 sample, history and configurable lookahead. Run one background
Sketch lookup at a time with no fixed delay between requests. Allow one extra
foreground lookup for a newly active card. Coalesce work by card and epoch.
Limit model calls separately with the existing concurrency setting.

Each lookup gets one 60 second attempt. Share backoff across both lanes
(2, 4, 8, then 16 seconds) and honor Retry-After. Pause after three consecutive
temporary failures. Allow one recovery probe after cooldown. Access, quota
and rate errors require explicit recovery. A valid empty response resets
the failure count. Preserve explicit, visible AI-only fallback and manual
LLM circuit recovery. Log timing and scheduling metadata without card content.

Batch retry uses a single queue sync, excludes no-match results and respects
the lookahead window. Move failed unseen cards behind viable cards once,
without disturbing a revealed or edited front. Keep individual retry available.

## Trade-offs

Serial corpus work can leave model workers idle. A foreground exception keeps
review responsive. Shared backoff deliberately delays both lanes during a fault.
Fast responses can exhaust the request quota sooner. HTTP 429 pauses lookups.
The client cannot determine whether overload originated upstream or locally.
No changes to persisted preferences, archives or scheduling of review dates.
