# ADR-0001: Full rewrite of Wordie as v3

- **Status:** Accepted
- **Date:** 2026-10-29
- **Deciders:** Project owner, Claude

## Context
- Ten releases (v1.3.0 to v2.3.0) of patch-on-patch fixes. Each fix introduced new defects.
- The Practice Rewrite feature returned input unchanged in v2.3.0, despite 54 passing tests (see GUARDRAILS.md §1, W6).
- The v2 data model stores polymorphic data as free text in `front`/`back`, so every module re-parses it differently. Any schema fix therefore touches every module.
- A partial v2 refactor ("CU-1") left typed domain models next to an unchanged database: two sources of truth.

## Decision
- Wordie is rebuilt from an empty tree on branch `v3`. No v2 source file is copied into v3 unchanged; v2 code may only be consulted as reference.
- v2 is frozen at tag `v2.3.0` and branch `legacy/v2` (which also holds the uncommitted refactor attempt). It's checked out read-only at `../Wordie-legacy`.
- v3.0 scope = the feature inventory (S-004), with each feature marked keep/change/drop, plus a working Rewrite (SPEC §5). New features wait for v3.1.
- User data is migrated, never re-created (ADR-0004).
- `docs/systematic_refactoring_plan.md` and all v2 planning documents are retired.

## Consequences
- No releasable v3 build until phase 7. v2.3.0 remains the shipped version.
- The feature inventory becomes the guard against silently dropping features.

## Alternatives considered
- **Incremental refactor of v2:** rejected. The schema change touches every module, so a refactor would amount to a rewrite without clean boundaries.
- **Rebuild only the core, port the UI:** rejected by the owner. The UI is bound to `front`/`back` semantics throughout, so porting it would be a rewrite in disguise.
