# ADR-0002: Rewrite is two separate passes, and the LLM returns edits, not text

- **Status:** Accepted
- **Date:** 2026-10-29
- **Deciders:** Project owner, Claude

## Context
- v2 asked the LLM for one free-form rewritten text with inline `<mark>` tags, then reverse-engineered which cards were used. Nothing validated the edits, so no-op edits ("China" → "China") and unchanged output passed as success.
- User drafts often contain grammar errors. Mixing grammar fixes with vocabulary substitution makes it impossible to tell which changes are card uses.
- The owner wants an essential auto-correct, but expects users to be responsible for their input quality.

## Decision
- Rewrite consists of two passes with separate prompts, separate response schemas and separate result lists:
  - **Pass A (correction):** clear errors only (SPEC RW-10..12).
  - **Pass B (vocabulary):** card-linked edits on the corrected text (SPEC RW-20..25).
- Both passes must return **structured edit lists** validated by zod. App code applies edits to the text; the LLM never returns the final text as the source of truth.
- Every Pass B edit must pass deterministic validation (RW-21) before it reaches the UI. Rejected edits are counted and logged in the result's diagnostics, never silently dropped.
- Candidate retrieval for Pass B is by meaning, and excludes expressions already present in the span (RW-22). The retrieval technique itself is decided after the search spike (Phase 1).

## Consequences
- Edits become unit-testable without an LLM: validation, application and span arithmetic are pure functions.
- Two LLM calls per Rewrite instead of one. Acceptable: latency and cost are dominated by Pass B anyway.
- Test-set metrics can be computed per pass: correction quality, and vocabulary precision and recall.

## Alternatives considered
- **Single pass with tags (v2 approach):** rejected for the reasons above.
- **No auto-correct:** rejected by the owner; essential correction is required.
