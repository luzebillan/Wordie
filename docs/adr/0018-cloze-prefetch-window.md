# ADR-0018: Bound cloze generation by queue position

Accepted 2026-12-17. Amends ADR-0010 §2.3–4.

## Context

Selecting three uncached expressions on every sync can spend three requests per queue advance even when all nearby exercises are ready.

## Decision

Select the active expression and the next K distinct upcoming expressions before checking the cache. Pending, ready and failed entries occupy their positions. Replace queued work on sync and prefer the current card. Developer settings control K (0–10, default 3) and simultaneous cloze jobs (1–10, default 2). Zero disables lookahead. Store both in the existing settings table.

## Trade-offs

Smaller windows reduce speculative spending and can increase wait time. Reordering can expose new targets. Retain completed results for reuse and let already started jobs finish. The window limits future scheduling, not total session cost or the number of cached cards.
