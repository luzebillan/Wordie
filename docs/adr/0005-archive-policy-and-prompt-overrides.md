# ADR-0005: Legacy archive policy, self-contained backups, and custom prompt overrides

- **Status:** Accepted
- **Date:** 2026-10-29
- **Deciders:** Project owner, Claude
- **Supersedes:** ADR-0004

## Context
- Step S-005 (`docs/DATA_INVENTORY.md`) reconciled `cards_backup.json` (1,535 rows) against `appdata-wordie/wordie.sqlite` (1,066 rows) and proved that `wordie.sqlite` was populated on 2026-10-15 by running v2's `settingsRepo.importCards()` on `cards_backup.json`:
  - 468 `Daily Words` rows had `front = '[Image Only]'` and were silently dropped on `(front, type)` collision with `SQLite id = 11`; 1 exact-duplicate `Glossary` row (`JSON id = 1229`) was deduplicated.
  - `importCards()` omitted `state` and `lapses` from its `INSERT` statement, resetting `state` on 1,060 rows and `lapses` on 439 rows to `0`.
  - `appdata-wordie/images/` contains 0 files (`0` bytes) for all 655 referenced `imageUrl` filenames (`187` in SQLite) because v2 imported images into local cache but omitted image files from JSON backups.
- During S-006 feature ratification, the owner also reviewed `F-044` (custom AI prompt template overrides in Settings) against v3's strict structured LLM gateway (`callStructured(promptId, input, zodSchema)`, GUARDRAILS W3 and ADR-0002).

## Decision
- **Archive (immutable):** `C:\Users\luzeb\Documents\wordie-archive-2026-10-27\`, containing `appdata-wordie\` (full copy, 1,746 files, hash-verified) and `cards_backup.json`. Nothing writes to it, ever. Steps that need the data must copy it to a temporary directory first.
- **`%APPDATA%\wordie` deletion:** `%APPDATA%\wordie` has been deleted (2026-10-27) and must not be recreated during development.
- **v3 development and test isolation:** v3 development and automated tests must use a separate app data folder (`wordie-v3-dev`) and fixtures. They must never touch the archive in place.
- **Hidden test set location:** `C:\Users\luzeb\Documents\wordie-holdout\` (outside the repository; `docs/process/WORKFLOW.md` §6).
- **Privacy:** The archive contains personal data and API keys. No step may copy archive content or secrets into the repository, except anonymized fixtures produced by an explicit step.
- **Legacy archive role & no bespoke quirk recovery:** The archived v2 data (`appdata-wordie/wordie.sqlite` and `appdata-wordie/config.json`) is treated as a reference, evaluation, and baseline migration dataset (`wordie.sqlite` is the single SQLite source for v2→v3 migration). v3 **must not** include bespoke code to work around v2 archive corruption:
  - Migration **must not** join `cards_backup.json` with `wordie.sqlite` to patch zeroed `state` or `lapses`.
  - Migration **must not** synthesize text prompts or implement special recovery logic for missing image files or `[Image Only]` placeholder cards. Any v2 row that violates v3 card invariants (such as `[Image Only]` card `SQLite id = 11` with no text prompt and no image file) or references a missing image file must be deterministically recorded in the migration report (with broken `imageUrl` references cleared and reported) rather than silently dropped.
- **Self-contained v3 backups (`F-053`, `F-054`):** v3 designs a clean database schema and backup format from scratch. v3's backup export (`export-data`) and import (`import-data`) **must** bundle all local image assets (`images/*`) alongside database records (`cards` including `state` and `lapses`, `card_tags`, `review_logs`, and non-secret settings) into a single self-contained archive so backups never lose local media or SRS state.
- **Custom AI prompt overrides with mandatory warning (`F-044`):** v3 retains user-configurable AI prompt overrides in Settings (`F-044`), subject to two hard rules:
  - Every LLM call—whether using a built-in default prompt or a user override—**must** execute through `callStructured(promptId, input, zodSchema)` and validate against the pipeline's fixed zod response schema. User prompts cannot alter or bypass output validation.
  - The Settings Prompts UI **must** display a clear warning/disclaimer explaining that built-in prompts are tuned for best performance and coupled to strict structured output schemas, advising users against modifying them unnecessarily, cautioning them to edit with care, and providing a reset-to-default action.

## Consequences
- v3's schema and migration code stay simple and free of one-off v2 data-repair branches (preventing GUARDRAILS W5).
- v3 backups become portable and lossless across machines because local images and all SRS columns are packaged together.
- Users retain prompt customization flexibility while gateway schema enforcement remains uncompromising.

## Alternatives considered
- **Bespoke cross-file join between `cards_backup.json` and `wordie.sqlite` + LLM backfill for 469 `[Image Only]` rows:** rejected by the owner. Writing custom recovery code for one-time v2 backup bugs pollutes v3 with legacy workarounds for data whose image files are already gone.
- **Drop custom prompt overrides (`F-044`) entirely:** rejected by the owner. Advanced users may legitimately experiment with prompts, provided the UI warns them about structured-output constraints and gateway validation remains strict.
