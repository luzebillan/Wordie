# Project Status

_Updated by the orchestrator after every verified step. Keep this under one screen._

- **Last updated:** 2026-10-29 (S-005)
- **Phase:** 0 (Gather)
- **Last completed step:** S-005, data inventory & JSON↔SQLite reconciliation (`docs/DATA_INVENTORY.md`, verified + escalated to S-006/owner)
- **Ready steps:** Next is **S-006** (`kind: governance`, Implementer: **Claude** — resolves S-005 data-loss escalation, updates ADR-0004, and completes `docs/SPEC.md`).
- **Guardrail enforcement:** manual (verifier) until the Phase 3 tooling lands.

## Key facts (don't re-derive)
- Branch `v3` = rewrite. `legacy/v2` + tag `v2.3.0` = frozen v2, checked out at `../Wordie-legacy`.
- v2 data archive: `C:\Users\luzeb\Documents\wordie-archive-2026-10-27\` (read-only; ADR-0004).
- Hidden test set location (not yet created): `C:\Users\luzeb\Documents\wordie-holdout\`.
- App LLM endpoint: OpenAI-compatible `https://bboluo.com/v1`, model `gemini-3.8-flash`.
- **S-005 reconciliation result:** `wordie.sqlite` (1,066 cards) was created on 2026-10-15 by importing `cards_backup.json` (1,535 rows) via `settingsRepo.importCards`, which deduplicated on `(front, type)`: **468** `[Image Only]` `Daily Words` rows collided with `SQLite id = 11` and were silently dropped (not merged), 1 duplicate `Glossary` row (`JSON id = 1229`) was dropped, and `state` (1,060 rows) / `lapses` (439 rows) were reset to `0`. `appdata-wordie/images/` is empty (`0` files for 655 `imageUrl` refs).

## Questions for the human (S-005 escalation → S-006)
1. **Missing `images/` files & 469 `[Image Only]` `Daily Words` cards (468 dropped in JSON + `SQLite id = 11`):** `appdata-wordie/images/` has 0 files. Do you have another copy of the old `images/` folder on disk? If not, should v3 migration (a) import those 467 distinct English `back` terms from `cards_backup.json` and generate/backfill text prompts, or (b) drop image-only cards that have no image file and list them in the migration report?
2. **SRS `state` & `lapses` recovery:** Should v3 migration join `wordie.sqlite` with `cards_backup.json` on `(type, front)` to restore the `state` (1,060 rows) and `lapses` (439 rows) that v2's `importCards` zeroed out (preserving the 3 cards reviewed on 2026-10-20)?

## Known risks
| Risk | Mitigation | Owner |
|---|---|---|
| v2 `importCards` dropped 468 `[Image Only]` rows & zeroed `state`/`lapses`; `images/` is empty | Verified in S-005 (`docs/DATA_INVENTORY.md`); resolve migration policy in S-006 + ADR-0004 update | Claude + owner |
| The bank may contain few good fits for typical drafts, capping Rewrite quality | Precision-first metric (RW-23); spike measures actual coverage | Claude |
| Third-party LLM relay: privacy and inconsistent JSON-mode support | Gateway validation + repair (ADR-0002/0003); owner informed | Claude |
| Verifier and implementer share Gemini blind spots | Hidden test set, mutation testing, Claude phase audits | Claude |
