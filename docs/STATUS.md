# Project Status

_Updated by the orchestrator after every verified step. Keep this under one screen._

- **Last updated:** 2026-11-04 (S-102a)
- **Phase:** 1 (Search spike)
- **Last completed step:** S-102a, Node spike harness (`spike/`) + Stage 1 local grid (36 dense arms + B0 BM25) verified (`docs/spike/S-102a-results.md`)
- **Ready steps:** Next is **S-102b** (`kind: research`, Stage 2 LLM-assisted arms + whole-bank reference + final spike report; implementer: Argon, verifier: Argon in a fresh conversation). Brief: `docs/steps/S-102b.yaml`.
- **Guardrail enforcement:** manual (verifier) until the Phase 3 tooling lands.

## Key facts (don't re-derive)
- Branch `v3` = rewrite. `legacy/v2` + tag `v2.3.0` = frozen v2, checked out at `../Wordie-legacy`.
- v2 data archive: `C:\Users\luzeb\Documents\wordie-archive-2026-10-27\` (read-only; ADR-0005).
- Hidden test set location: `C:\Users\luzeb\Documents\wordie-holdout\rewrite-hidden.json` (50 cases, generated in S-008).
- App LLM endpoint: OpenAI-compatible `https://bboluo.com/v1`, model `gemini-3.8-flash`.
- **S-005 & S-006 data/backup policy (ADR-0005):** The archived v2 data is treated as a reference and evaluation dataset; v3 must not contain bespoke code for v2 archive quirks (missing local images or `importCards` zeroed `state`/`lapses`). v3 designs a clean storage format and self-contained backup archives (bundling DB records + `images/*` + all SRS fields).
- **S-006 prompt override policy (ADR-0005, `SET-4`):** Custom AI prompt overrides in Settings (`F-044`) are retained with a mandatory UI caution/disclaimer banner, and still go through `callStructured(promptId, input, zodSchema)` validation.
- **S-007 & S-008 Rewrite test set (ADR-0006, `eval/case-schema.json`, `eval/rewrite-visible.json`):** 100 cases generated and verified (50 visible in `eval/rewrite-visible.json` + 50 hidden in `C:\Users\luzeb\Documents\wordie-holdout\rewrite-hidden.json`), disjoint target cards (`seed = 20261029`, `overlap = 0`) across `1,064` eligible `wordie.sqlite` cards, 30 positive-fit + 10 collision-trap + 10 zero-fit per split, with 25 error-injected Pass A drafts and 25 clean drafts per split.
- **S-101 spike (`docs/spike/S-101-spike-design.md`):** Node harness in `spike/` with one spike-only dependency (`@huggingface/transformers`); LLM arms approved (key via env `WORDIE_LLM_KEY`); caches at `C:\Users\luzeb\Documents\wordie-spike-cache\`; winner chosen by the pre-registered rule in design §6. Visible set has only 31 acceptable edits (±15 pts CI at R@20 ≈ 0.75): small differences are ties.
- **S-102a Stage 1 results (`docs/spike/S-102a-results.md`, `spike/results/stage1.json`):** All 4 ONNX models (`M1`..`M4`, `dtype=q8` via `@huggingface/transformers@4.3.2`) + `B0` BM25 evaluated across 37 arms. Top-2 eligible (`R@20 >= 0.75`) advancing to S-102b (`stage2Inputs`): `M1/C3/Q3` (`R@20 = 0.8710`, `27/31`, MRR `0.6498`, `Trap@20 = 0`, `p95 = 237.89 ms`) and `M1/C2/Q3` (`R@20 = 0.7742`, `24/31`, ΔBest 95% CI `[-0.0333, 0.2258]`, `p95 = 237.73 ms`). Note: Q3 sliding windows exceed the `150 ms` local p95 target (`~238 ms` on M1), while Q2 sentences stay at `~13 ms` (`M1/C3/Q2` `R@20 = 0.7097`) and `M4/C3/Q1` reaches `R@20 = 0.7419` at `42.21 ms`.
- **G0 attribution:** the G0 audit was executed by Argon, not Claude (corrected in `docs/gates/G0.md`); owner chose not to re-run it.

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
