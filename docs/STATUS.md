# Project Status

_Updated by the orchestrator after every verified step. Keep this under one screen._

- **Last updated:** 2026-10-29 (S-003)
- **Phase:** 0 (Gather)
- **Last completed step:** S-003, process foundation
- **Ready steps:** S-004 (feature inventory, Flash), S-005 (data inventory, Argon). They're independent and can run in parallel.
- **Guardrail enforcement:** manual (verifier) until the Phase 3 tooling lands.

## Key facts (don't re-derive)
- Branch `v3` = rewrite. `legacy/v2` + tag `v2.3.0` = frozen v2, checked out at `../Wordie-legacy`.
- v2 data archive: `C:\Users\luzeb\Documents\wordie-archive-2026-10-27\` (read-only; ADR-0004).
- Hidden test set location (not yet created): `C:\Users\luzeb\Documents\wordie-holdout\`.
- App LLM endpoint: OpenAI-compatible `https://bboluo.com/v1`, model `gemini-3.8-flash`.
- Real data size: ~1,066 cards in SQLite / 1,535 rows in the JSON backup (difference unresolved → S-005).

## Questions for the human
_(none open)_

## Known risks
| Risk | Mitigation | Owner |
|---|---|---|
| Daily Words JSON↔SQLite gap might be data loss, not a merge | S-005 reconciliation; escalate if unexplained | Argon → Claude |
| The bank may contain few good fits for typical drafts, capping Rewrite quality | Precision-first metric (RW-23); spike measures actual coverage | Claude |
| Third-party LLM relay: privacy and inconsistent JSON-mode support | Gateway validation + repair (ADR-0002/0003); owner informed | Claude |
| Verifier and implementer share Gemini blind spots | Hidden test set, mutation testing, Claude phase audits | Claude |
