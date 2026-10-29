# Project Status

_Updated by the orchestrator after every verified step. Keep this under one screen._

- **Last updated:** 2026-10-29 (S-008)
- **Phase:** 0 (Gather)
- **Last completed step:** S-008, generated and verified 100 Rewrite evaluation test cases (`eval/rewrite-visible.json` + `C:\Users\luzeb\Documents\wordie-holdout\rewrite-hidden.json`, verified via `scripts/generate_rewrite_eval.py --verify`)
- **Ready steps:** Next is **S-009** (`kind: human`, Owner spot-checks 20 test cases — 10 visible + 10 hidden).
- **Guardrail enforcement:** manual (verifier) until the Phase 3 tooling lands.

## Key facts (don't re-derive)
- Branch `v3` = rewrite. `legacy/v2` + tag `v2.3.0` = frozen v2, checked out at `../Wordie-legacy`.
- v2 data archive: `C:\Users\luzeb\Documents\wordie-archive-2026-10-27\` (read-only; ADR-0005).
- Hidden test set location: `C:\Users\luzeb\Documents\wordie-holdout\rewrite-hidden.json` (50 cases, generated in S-008).
- App LLM endpoint: OpenAI-compatible `https://bboluo.com/v1`, model `gemini-3.8-flash`.
- **S-005 & S-006 data/backup policy (ADR-0005):** The archived v2 data is treated as a reference and evaluation dataset; v3 must not contain bespoke code for v2 archive quirks (missing local images or `importCards` zeroed `state`/`lapses`). v3 designs a clean storage format and self-contained backup archives (bundling DB records + `images/*` + all SRS fields).
- **S-006 prompt override policy (ADR-0005, `SET-4`):** Custom AI prompt overrides in Settings (`F-044`) are retained with a mandatory UI caution/disclaimer banner, and still go through `callStructured(promptId, input, zodSchema)` validation.
- **S-007 & S-008 Rewrite test set (ADR-0006, `eval/case-schema.json`, `eval/rewrite-visible.json`):** 100 cases generated and verified (50 visible in `eval/rewrite-visible.json` + 50 hidden in `C:\Users\luzeb\Documents\wordie-holdout\rewrite-hidden.json`), disjoint target cards (`seed = 20261029`, `overlap = 0`) across `1,064` eligible `wordie.sqlite` cards, 30 positive-fit + 10 collision-trap + 10 zero-fit per split, with 25 error-injected Pass A drafts and 25 clean drafts per split.

## Questions for the human
- None currently queued (S-005 escalations resolved in S-006 / ADR-0005).

## Known risks
| Risk | Mitigation | Owner |
|---|---|---|
| v2 backups omitted cached `images/` and `state`/`lapses` | Self-contained v3 backup archive (`DATA-1`, ADR-0005) verified by integration tests | Claude + Argon |
| Custom user prompt overrides could break structured JSON output | Mandatory caution banner in Settings (`SET-4`) + `callStructured` zod validation and typed error reporting (ADR-0005) | Claude + Argon |
| The bank may contain few good fits for typical drafts, capping Rewrite quality | Precision-first metric (RW-23); spike measures actual coverage | Claude |
| Third-party LLM relay: privacy and inconsistent JSON-mode support | Gateway validation + repair (ADR-0002/0003); owner informed | Claude |
| Verifier and implementer share Gemini blind spots | Hidden test set, mutation testing, Claude phase audits | Claude |
