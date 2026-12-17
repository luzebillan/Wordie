# ADR-0019 Corpus-based review

Accepted 2026-12-17. Amends ADR-0016 and ADR-0018.

## Context

Learners expect exercises based on real usage. Automatically inventing context on lookup failure changes the exercise.

## Decision

With Sketch enabled, require a matching excerpt before model rewriting. Retry transient lookup failures once. Allow AI-only fallback by explicit Developer preference and report degradation. Keep intentional AI-only mode when Sketch is explicitly switched off. Default to the active expression plus five upcoming expressions with one worker. Preserve configured limits.

## Trade-offs

The bounded window limits speculative spending. A slower lookup can delay a card, so defer failed cards once and allow manual retries. Keep scheduling independent of exercise availability.
