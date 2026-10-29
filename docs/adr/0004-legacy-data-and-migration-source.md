# ADR-0004: Legacy data handling and migration source

- **Status:** Superseded by ADR-0005
- **Date:** 2026-10-29
- **Deciders:** Project owner, Claude

## Context
- The owner asked for `%APPDATA%\wordie` to be deleted so test data can't conflict with real data.
- Two v2 data sources exist and disagree:
  - `cards_backup.json` (2026-10-15): 1,535 rows, Daily Words = 716 rows with only 248 distinct prompts; no taxonomy tags, no settings.
  - Live `wordie.sqlite` (2026-10-20): 1,066 cards, Daily Words = 248, 598 `card_tags`, 3 `review_logs`, a `settings` table.
- The likely explanation for the Daily Words gap is the v2.2 multi-candidate merge, but that's **unverified**.

## Decision
- **Archive (immutable):** `C:\Users\luzeb\Documents\wordie-archive-2026-10-27\`, containing `appdata-wordie\` (full copy, 1,746 files, hash-verified) and `cards_backup.json`. Nothing writes to it, ever. Steps that need the data copy it to a temp location first.
- `%APPDATA%\wordie` has been deleted (2026-10-27).
- **v3 development and tests** use a separate app data folder (`wordie-v3-dev`) and fixtures. They never touch the archive in place.
- **Migration source of truth:** `appdata-wordie\wordie.sqlite`, cross-checked against `cards_backup.json`. Every row present in the JSON but missing in SQLite must be either explained (e.g. merged into a multi-candidate card) or migrated. The reconciliation is step S-005's job.
- **Hidden test set location:** `C:\Users\luzeb\Documents\wordie-holdout\` (outside the repo; WORKFLOW.md §6).
- **Privacy:** the archive contains personal data and API settings. No step copies archive content into the repo, except anonymized fixtures produced by an explicit step.

## Consequences
- Migration tests run against copies of real data, so formats are measured, not assumed.
- The archive folder must not be deleted until v3 has shipped and the owner has confirmed migrated data.
