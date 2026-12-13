# Step Ledger

Statuses: `todo` → `ready` (dependencies done, brief exists) → `in-progress` → `verify` → `done` | `blocked` | `escalated`.
Only the orchestrator updates this file, and only after verification. Detailed steps for phases 3–7 are written in phase 2 (S-2xx), once the architecture exists.

## Phase 0: Gather (goal: know exactly what we're rebuilding)

| ID | Title | Kind | Implementer | Verifier | Depends | Status |
|---|---|---|---|---|---|---|
| S-001 | Archive v2 data (hash-verified) and delete `%APPDATA%\wordie` | ops | Claude | owner | — | done |
| S-002 | Reset repo: `legacy/v2` branch, clean `v3` branch, legacy worktree | ops | Claude | owner | — | done |
| S-003 | Process foundation: AGENTS.md, WORKFLOW, GUARDRAILS, checklist, templates, ADR 0001–0004, SPEC skeleton | governance | Claude | owner | S-001, S-002 | done |
| S-004 | Feature inventory of v2 (`docs/FEATURE_INVENTORY.md`) | research | Flash | Argon | S-003 | done |
| S-005 | Data inventory and JSON↔SQLite reconciliation (`docs/DATA_INVENTORY.md`) | research | Argon | Argon | S-003 | done |
| S-006 | Complete SPEC.md; final keep/change/drop decisions | governance | Argon | Argon + owner (gate) | S-004, S-005 | done |
| S-007 | Rewrite test-set design: case schema, metrics, generation method, visible/hidden split | governance | Argon | Argon | S-006 | done |
| S-008 | Generate Rewrite test cases from real cards (visible + hidden) | build | Argon | Argon | S-007 | done |
| S-009 | Owner spot-checks 20 test cases | human | owner | — | S-008 | done |
| G0 | Phase gate 0 | audit | Claude | owner | S-009 | done |

## Phase 1: Search spike (goal: measured evidence for the retrieval design)

| ID | Title | Kind | Implementer | Verifier | Depends | Status |
|---|---|---|---|---|---|---|
| S-101 | Spike design: candidate strategies (phrase vs gloss embedding, intent extraction, model choices), metrics | governance | Claude | owner | G0 | done |
| S-102a | Spike harness (Node, `spike/`) + Stage 1 local dense grid and BM25 on the visible set | research | Argon | Argon | S-101 | done |
| S-102b | Stage 2 LLM-assisted arms + whole-bank reference + final spike report | research | Argon | Argon | S-102a | done |
| S-102c | End-to-end Pass B Rewrite evaluation (P1 local Q3, P2 LLM intent Q4, P3 Q4-Syn hybrid, P4 whole-bank direct) | research | Argon | Argon | S-102b | done |
| S-103 | ADR: retrieval and embedding strategy, based on the spike results | governance | Claude | owner (gate) | S-102c | done |
| G1 | Phase gate 1 | audit | Claude | owner | S-103 | done |
| S-103a | Rewrite ADR-0007 (two-channel union, source-cited metrics, no card text) + ADR citation guardrail | governance | Claude | owner | G1 | done |

## Phase 2: Architecture (goal: every contract and decision exists before code)

| ID | Title | Kind | Implementer | Verifier | Depends | Status |
|---|---|---|---|---|---|---|
| S-201 | ARCHITECTURE.md: modules, boundaries, data flow | governance | Claude | — | S-103a | done |
| S-202 | ADR: error model and `Result` types | governance | Claude | — | S-201 | done |
| S-203 | v3 schema + migration mapping from DATA_INVENTORY | governance | Claude | — | S-201 | done |
| S-204 | Contracts: domain types, IPC, LLM gateway, prompts and response schemas | governance | Claude | — | S-202, S-203 | done |
| S-205 | Detailed step ledger for phases 3–7 | governance | Claude | owner (gate) | S-204 | done |
| S-206 | Replace Argon/Flash roster with Hydrogen & add end-of-turn handoff rule (`WORKFLOW`, `GUARDRAILS`, `STEP_BRIEF_TEMPLATE`, `AGENTS`, `ROADMAP`, `STATUS`) | governance | Hydrogen (owner-authorized) | owner | S-205 | done |
| G2 | Phase gate 2 | audit | Claude (Hydrogen, owner-authorized) | owner | S-206 | done |
| S-207 | Fix `CONTRACTS.md` C1/C2 defects (`UsefulExpression` `CreateCardInput` & taxonomy delete/reorder IPC) + align `ARCHITECTURE.md:153` / `S-304` kind | governance | Claude (Hydrogen, owner-authorized) | owner | G2 | done |
| S-208 | Adopt Gemini 4 Neon subagent-isolated orchestration, ban owner-waived verification, and reserve Claude Opus 5.5 for phase gates (`WORKFLOW`, `GUARDRAILS`, `STEP_BRIEF_TEMPLATE`, `AGENTS`, `ROADMAP`, `STATUS`) | governance | Neon (owner-authorized) | owner | S-207 | done |

## Phase 3: Foundation (goal: tooling, guardrails, and locked contracts before product code)

| ID | Title | Kind | Implementer | Verifier | Depends | Status |
|---|---|---|---|---|---|---|
| S-301 | Project scaffold (`package.json`, Electron + Vite + React + TS `strict` configs, directory skeleton per `ARCHITECTURE.md`) | governance | Neon | Opus (or Neon → G3) | S-208 | done |
| S-302 | Lint, architecture, and mutation guardrails (`eslint.config.mjs` strict-type-checked + W1–W4/W6/W13/W14 bans, `.dependency-cruiser.cjs`, `knip.json`, `.jscpd.json`, `stryker.config.mjs`, `governance/thresholds.json`, `governance/boundary-allowlist.json`) | governance | Neon | Opus (or Neon → G3) | S-301 | done |
| S-303 | Scope guard, locked-file manifest, and CI workflow (`scripts/check_scope.py`, `scripts/check_locked_manifest.py`, `scripts/check_adr_citations.py`, `governance/locked-manifest.json`, `.github/workflows/ci.yml`) | governance | Neon | Opus (or Neon → G3) | S-302 | done |
| S-303a | Support monotonic test-file locking in `scripts/check_locked_manifest.py` (`--lock-test`) and `scripts/check_scope.py` (strictly monotonic `chore(orchestrator)` manifest updates) | governance | Neon | Opus (or Neon → G3) | S-303 | done |
| S-304 | Prove guardrails against `../Wordie-legacy` (must flag every `GUARDRAILS.md` §1 pattern: 180 `any`, 29 empty catches, alias chains, duplicate helpers, oversized files, fetch mocks, language regexes; output `docs/process/evidence/guardrail-verification.md`) | governance | Neon | Neon (subagent) | S-303 | done |
| S-304a | Close G3 ESLint guardrail bypasses (boundary `orBans`, silent `TSAsExpression`/`.catch()` fallbacks, `JSON.parse` aliases, `Object.assign` fetch mock) and add `test/**/*.tsx` to `tsconfig.json` | governance | Neon | Opus (or Neon → G4) | S-304 | done |
| S-305 | Commit locked TypeScript contracts & structured logger (`src/shared/contracts/{result,errors,cards,settings,ipc}.ts`, `src/shared/logger/index.ts` per `CONTRACTS.md` & `ADR-0008`) | governance | Neon | Opus (or Neon → G3) | S-303 | done |
| S-306t | Write and lock tests for `LanguagePack` (`en` & `zh`: `contentLemmas`, `ftsTokens`, `splitSentences`) | test-author | Neon | Neon (subagent) | S-305, S-303a | done |
| S-306 | Implement `src/text/lang/{types,en,zh}.ts` (Stryker mutation score ≥ 70%) | build | Neon | Neon (subagent) | S-306t | done |
| S-307a | Record/replay LLM test harness (`test/harness/record-replay.ts`, `test/harness/record-replay.test.ts`) | build | Neon | Neon (subagent) | S-306 | done |
| S-307b | Rewrite evaluation dataset loader & schema validator (`test/harness/eval-loader.ts`, `test/harness/eval-loader.test.ts`) | build | Neon | Neon (subagent) | S-307a | done |
| S-307c | Rewrite evaluation scorer & holdout-gap runner (`test/harness/rewrite-eval-runner.ts`, `test/harness/rewrite-eval-runner.test.ts`) | build | Neon | Neon (subagent) | S-307b | done |
| S-308 | Amend Revision contracts & ADR-0010 for 4-button Anki SM-2 (`Forgot`/`Hard`/`Good`/`Easy`, `Ctrl+E` edit) and Option 1+ bounded Useful Expressions cloze prefetch | governance | Neon | Opus (or Neon → G3) | S-305, S-307c | done |
| S-308a | Remove obsolete `elapsed_seconds` column from `ADR-0009` `review_logs` DDL and `ADR-0010` (clean v3 schema per `ADR-0005`) | governance | Neon | Opus (or Neon → G3) | S-308 | done |
| S-308b | Align `SrsState = 3` (`Relearning`, not `Memorized`) and `review_logs.is_correct`/`is_first_try` write rules across `SPEC`, `CONTRACTS`, `ADR-0009`, `ADR-0010` (G3 Defect D1) | governance | Neon | Opus (or Neon → G4) | S-308a | done |
| G3 | Phase gate 3 | audit | Claude Opus (Neon finalization, owner-authorized) | owner | S-304a, S-307c, S-308b | done |

## Phase 4: Data layer (goal: SQLite schema, repositories, backup archive, and v2→v3 import verified on real data)

| ID | Title | Kind | Implementer | Verifier | Depends | Status |
|---|---|---|---|---|---|---|
| S-401t | Write and lock unit tests for pure card domain invariants & C3 text builder (`BANK-1..3`, `ADR-0007`) | test-author | Neon | Neon (subagent) | G3 | done |
| S-401 | Implement `src/domain/cards/**` (structural validation, C3 `${expression} — ${meaning}` builder, counter rules; Stryker ≥ 70%) | build | Neon | Neon (subagent) | S-401t | done |
| S-402t | Write and lock contract tests for SQLite connection, migration `001_init.sql`, Kysely schema, and `zod` row mappers (`ADR-0009`) | test-author | Neon | Neon (subagent) | S-401 | done |
| S-402 | Implement `src/main/boundary/db/{connection,migrations,schema,mappers}.ts` (`PRAGMA user_version = 1`, `WAL`, `foreign_keys = ON`, `cards_fts`) | build | Neon | Neon (subagent) | S-402t | done |
| S-403t | Write and lock tests for card, taxonomy, review-log, and settings repositories + FTS5 CJK/diacritic sync (`BANK`, `GLOS-2`, `SET-6`, `SRCH-2`) | test-author | Neon | Neon (subagent) | S-402 | done |
| S-403a | Implement `src/main/boundary/db/repos/cards-repo.ts` (atomic card+tags+FTS5+BLOB transactions; split from `S-403` for `<= 400` diff budget) | build | Neon | Neon (subagent) | S-403t | done |
| S-403b | Implement `src/main/boundary/db/repos/{taxonomy,review-logs,settings}-repo.ts` (atomic taxonomy migrations + FTS5 sync, 4-rating review logs/undo, JSON settings) | build | Neon | Neon (subagent) | S-403a | done |
| S-404t | Write and lock tests for local image asset validation/storage and self-contained `.wordie-backup.zip` pack/unpack (`DW-2`, `DATA-1`, `ADR-0005`, `ADR-0009`) | test-author | Neon | Neon (subagent) | S-403b | done |
| S-404a | Implement `src/main/boundary/fs-archive/{images,backup-archive}.ts` (magic-byte image validation/storage + zero-dep PKZIP SHA-256 backup pack/unpack) | build | Neon | Neon (subagent) | S-404t | done |
| S-404b | Implement `src/main/services/backup-service.ts` (atomic `exportBackup`, `importBackup`, and confirmed `clearData` preserving SRS/images and redacting secrets) | build | Neon | Neon (subagent) | S-404a | done |
| S-405t | Write and lock tests for deterministic v2→v3 archive import (`MIG-1..3`, `ADR-0009`, `V2ImportReport` invariants on synthetic & archived data) | test-author | Neon | Neon (subagent) | S-404b | done |
| S-405a | Implement `src/main/boundary/fs-archive/v2-loader.ts` (read-only temp-copy v2 SQLite + `config.json` + `images/` loader) | build | Neon | Neon (subagent) | S-405t | done |
| S-405b | Implement `src/main/services/migration-service.ts` and verify against a read-only copy of archived `wordie.sqlite` (`1,064` imported, `#11`/`#725` skipped, `#413` normalized, `#867` untagged, `187` cleared image refs; Stryker ≥ 70%) | build | Neon | Neon (subagent) | S-405a | done |
| S-406t | Write and lock regression tests for `G4` findings `D1` (atomic `replaceLocalImages` rollback) & `N1` (`importV2Archive` `imagesDir` copy + empty-library guard) | test-author | Neon | Neon (subagent) | S-405b | done |
| S-406 | Fix `G4` findings `D1` (`replaceLocalImages` staging/backup rollback) & `N1` (`importV2Archive` verified image copy + empty-DB guard; Stryker ≥ 70%) | build | Neon | Neon (subagent) | S-406t | done |
| S-407 | Implement 4-pillar Gate Audit Protocol (`scripts/check_gate.py`, `AGENTS.md` §1 audit fast-start, `WORKFLOW.md` §8, `locked-manifest.json`) for `G5`–`G7` | governance | Neon | Opus (or Neon → G5) | S-406 | done |
| G4 | Phase gate 4 | audit | Claude Opus (Carbon finalization, owner-authorized) | owner | S-407 | done |

## Phase 5: Core services (goal: LLM gateway, ONNX embedder, search, SRS, and card/taxonomy/settings services)

| ID | Title | Kind | Implementer | Verifier | Depends | Status |
|---|---|---|---|---|---|---|
| S-501 | Commit and hash-lock default prompt templates (`prompts/*.txt` for all 9 `PromptId` entries per `CONTRACTS.md` §3.2) | governance | Neon | Opus (or Neon → G5) | G4 | done |
| S-502t | Write and lock contract/parser tests for `callStructured` (1-retry schema repair, custom prompt override `SET-4`, typed `DomainError` mapping `ADR-0008`) | test-author | Neon | Neon (subagent) | S-501 | done |
| S-502 | Implement `src/main/boundary/llm-gateway/**` (`callStructured<T>(promptId, input, schema)`) | build | Neon | Neon (subagent) | S-502t | done |
| S-503t | Write and lock contract tests for local ONNX embedder boundary (`M1` `q8`, `384`-d `Float32Array` $\leftrightarrow$ `1,536`-byte `BLOB`, degraded fallback) | test-author | Neon | Neon (subagent) | G4 | done |
| S-503 | Implement `src/main/boundary/embedder/**` (`Xenova/paraphrase-multilingual-MiniLM-L12-v2`, mean pool, L2 norm per `ADR-0007`) | build | Neon | Neon (subagent) | S-503t | done |
| S-504t | Write and lock unit/service tests for search query parser (`is:due`, `tag:`, `type:`), cosine top-$K$ ranker, and `search-service` (`SRCH-1..3`, `NEW-3`, `LIB-4`) | test-author | Neon | Neon (subagent) | S-503 | done |
| S-504a | Implement pure `src/domain/search/**` (filter token parser + cosine similarity ranker; Stryker ≥ 70%) | build | Neon | Neon (subagent) | S-504t | done |
| S-504b | Implement `src/main/services/search-service.ts` (combining FTS5, structured filters, and in-memory `M1/C3` vector similarity) | build | Neon | Neon (subagent) | S-504a | done |
| S-505t | Write and lock unit/service tests for standard Anki SM-2 4-button scheduling, session requeue, undo, and bounded cloze prefetch (`REV-1..6`, `LIB-3`, `ADR-0010`) | test-author | Neon | Neon (subagent) | S-403b | done |
| S-505 | Implement pure `src/domain/srs/**` (Anki SM-2 4-rating scheduler, 3 AM day cutoff, deterministic fuzz, session queue & prefetch lookahead helpers, reset-to-New, undo snapshot; Stryker ≥ 70%) and `src/main/services/revision-service.ts` (due queue, atomic review + `review_logs`, session undo, Option 1+ bounded lookahead LLM cloze prefetch cache & circuit-breaker `REV-5`, `ADR-0010`) | build | Neon | Neon (subagent) | S-505t, S-502 | done |
| S-506t | Write and lock tests for `card-service`, `taxonomy-service`, `settings-service`, `boundary/http-sketch`, and `boundary/updater` (`NEW-2`, `DW-1..2`, `GLOS-1..2`, `RV-1..2`, `SET-1..6`, `APP-4`) | test-author | Neon | Neon (subagent) | S-502, S-503 | done |
| S-506 | Implement `src/main/services/{card,taxonomy,settings}-service.ts`, `src/main/boundary/http-sketch/**`, and `src/main/boundary/updater/**` | build | Neon | Neon (subagent) | S-506t | done |
| S-507 | Targeted workflow convergence (`diff_budget` 800/1200 + ceiling guard, selective `t`-locking + orchestrator lock check, batched briefs, Stryker scope lock) | governance | Neon | Opus (or Neon → G5) | S-504b | done |
| G5 | Phase gate 5 | audit | Claude Opus (Carbon, owner-authorized) | owner | S-504b, S-505, S-506, S-507 | done |
| S-508t | Write and lock regression tests for `G5` findings `D1` (`undoReview` `isFirstTry` rollback) and `D2` (`resumePaused` circuit-breaker cache eviction) | test-author | Neon | Neon (subagent) | G5 | done |
| S-508 | Fix `G5` findings `D1` (`revision-service.ts` per-log `reviewedInSession` rollback) and `D2` (`revision-prefetch.ts` circuit-breaker error eviction on `resumePaused`) | build | Neon | Neon (subagent) | S-508t | done |

## Phase 6: Features (goal: Rewrite pipeline verified on visible + hidden test sets, IPC wiring, and full React UI)

| ID | Title | Kind | Implementer | Verifier | Depends | Status |
|---|---|---|---|---|---|---|
| S-601t | Write and lock unit tests for pure Rewrite domain: Pass A correction applier, two-channel candidate set union (`P2` dense top-20 $\cup$ synonym-lemma match ≤ 30), `Q3` window chunker, and `RW-21a..c`/`RW-22` validator (`RW-10..23`, `ADR-0007`) | test-author | Neon | Neon (subagent) | G5, S-508 | done |
| S-601 | Implement pure `src/domain/rewrite/**` (correction applier, `rankP2UnionSynonyms`, `rankDenseQ3`, `validatePassBEdits`; Stryker ≥ 70%) | build | Neon | Neon (subagent) | S-601t | done |
| S-602t | Write and lock behavior tests (recorded LLM fixtures) for `rewrite-service` (`practice-rewrite`, `practice-pure-listener`, `practice-ai-version`, `Q3` degraded fallback `RW-24`) | test-author | Neon | Neon (subagent) | S-601 | done |
| S-602a | Refine locked `prompts/rewrite-pass-{a,b}.txt` (`RW-10` grammar/noun-number recall & `RW-23` precision-first) and update `governance/locked-manifest.json` | governance | Neon | Opus (or Neon → G6) | S-602t | done |
| S-602 | Implement `src/main/services/rewrite-service.ts` and verify on `eval/rewrite-visible.json` + hidden holdout (`uses_holdout: true`; `CompositeScore >= 75.0`, `Precision >= 0.80`, `VocabRecall >= 0.50`, `TrapViolationRate == 0`) | build | Neon | Neon (subagent) | S-602t, S-602a | done |
| S-603t | Write and lock contract tests for all 44 IPC `invoke` handlers, preload bridge, push events, and renderer IPC client (`CONTRACTS.md` §4) | test-author | Neon | Neon (subagent) | S-602 | done |
| S-603 | Implement `src/main/boundary/ipc-handlers/**`, `src/preload/index.ts`, and `src/renderer/boundary/ipc-client/**` | build | Neon | Neon (subagent) | S-603t | done |
| S-603a | Pre-flight UI test harness: install `happy-dom` & `@testing-library/react` scoped strictly to `test/renderer/**` (`vitest.config.ts`) | governance | Neon | Opus (or Neon → G6) | S-603 | done |
| S-604 | Implement app shell UI: frameless `Titlebar`, `SplashScreen`, `Dashboard` & `Sidebar` router, global shortcut dispatcher, and toast/degraded-mode banner (`APP-1..5`, `SET-5`) | build | Neon | Neon (subagent) | S-603a | done |
| S-605a | Implement shared card modals UI (`CardPreviewModal` across all 4 card kinds with counters, Web Speech pronunciation, and similar cards; `NewCardModal` quick `UsefulExpression` creation with AI fill; `RW-25`, `PRAC-4`, `LIB-4`) | build | Neon | Neon (subagent) | S-604 | done |
| S-605b | Implement Practice workspace UI (`PracticePage`, separate `RewritePanel` & `CompanionPanels`, inline Pass A/B diff chips, click-to-preview & apply `useCount`, Pure Listener, AI Version, `Ctrl+Q`/`Ctrl+N`, 50-session milestone bar, `workspaceRouter`; `RW-23..25`, `PRAC-1..4`) | build | Neon | Neon (subagent) | S-605a | done |
| S-606a | Implement New Cards shell, `FuzzyMatchList`, and Useful Expressions / Daily Words forms (`NewCardsPage` tab bar & shortcuts, live similar/random `FuzzyMatchList` with `+1` counters, `UsefulExpressionsForm`, `DailyWordsForm` with discrete candidates & image upload/download; `NEW-1..4`, `DW-1..2`) | build | Neon | Neon (subagent) | S-605b | done |
| S-606g | Decouple locked `test/renderer/new-cards-core.test.tsx` from temporary `S-606a` `tab-placeholder-*` testids (`aria-selected` tab assertions + `get-taxonomy-counts` stub) and refresh `locked-manifest.json` | governance | Neon | Opus (or Neon → G6) | S-606a | done |
| S-606b | Implement Glossary & Ready Versions creation UI (`GlossaryTaxonomySelector`, `TaxonomyTagBadge`, `GlossaryForm` with AI assist & inline tag upsert, `ReadyVersionsForm` with discrete translations & AI pair drafting, wired into `NewCardsPage`; `GLOS-1..2`, `RV-1..2`) | build | Neon | Neon (subagent) | S-606g | done |
| S-607a | Implement Library workspace UI (`LibraryPage` grid/table toggle, `AdvancedFilterBar`, batch delete/reset with `ConfirmDialog`, `CardPreviewModal` integration; `LIB-1..4`) | build | Neon | Neon (subagent) | S-606b | done |
| S-607b | Implement Library `CardEditForm` UI (4-kind inline/modal editor, `BANK-3` validation via `src/domain/cards`, `GlossaryTaxonomySelector`, `Ctrl+Enter` submit; `LIB-5`) | build | Neon | Neon (subagent) | S-607a | done |
| S-607c | Implement Search UI (`SearchResultsPage` wired in `workspaceRouter` + global `Ctrl+K` quick-search popup with filter/semantic results; `SRCH-1..3`) | build | Neon | Neon (subagent) | S-607b | done |
| S-608a | Implement Revision workspace UI (`RevisionPage` with 4-button Anki SM-2 `Space`/`F`/`H`/`E`, `Ctrl+E` inline-edit, undo/shuffle/reversal, prefetched cloze + Retry/plain-card/Skip & circuit-breaker banner; `REV-1..6`, `ADR-0010`) | build | Neon | Neon (subagent) | S-607c | done |
| S-608b | Implement Settings modal core UI (`SettingsModal` wired in `Dashboard`: General & Algorithm settings, API validators, Prompts editor with mandatory `SET-4` warning banner, Shortcuts recorder; `SET-1..5`) | build | Neon | Neon (subagent) | S-608a | done |
| S-608g | Raise `diffBudgetDefault` and `diffBudgetUi` ceilings to `5000` (owner-directed anti-code-golfing revision) and refresh `locked-manifest.json` | governance | Neon | Opus (or Neon → G6) | S-608b | done |
| S-608c | Implement Settings Taxonomy & Data tabs (`GlossaryTaxonomyManager` CRUD/reorder/migrate/orphan-remap & `DataSettingsTab` Backup/Import/v2-Import/Clear behind `ConfirmDialog` wired into `SettingsModal`; `SET-6`, `DATA-1`) | build | Neon | Neon (subagent) | S-608b, S-608g | done |
| G6 | Phase gate 6 | audit | Claude Opus (Pass A + Pass B) | owner | S-605b, S-608c | done |
| S-609g | G6 remediation (governance): require `import-data` `archivePath` (`D1` Option c), widen `revision-service.test.ts` timeout budget (`D2` Option a), and document/test IPC throw sanitization (`N3`) | governance | Neon | Opus (or Neon → G7) | G6 | done |
| S-609 | G6 remediation (build): enforce required `archivePath` in `DataSettingsTab`/`DataSettingsSections` (`D1`), arm global shortcuts via `useLayoutEffect` in `useAppShell.ts` (`D2`), and sanitize `dispatchChannel` throws (`N3`) | build | Neon | Neon (subagent) | S-609g | done |

## Phase 7: Cutover (goal: migration rehearsal, 100% parity verification, packaging, and v3.0.0 release)

| ID | Title | Kind | Implementer | Verifier | Depends | Status |
|---|---|---|---|---|---|---|
| S-701 | Full v2→v3 import & backup round-trip rehearsal on a copy of the archived v2 dataset + Playwright E2E smoke suite across all 6 pages | build | Neon | Neon (subagent) | G6, S-609 | done |
| S-702 | Feature parity & requirement verification audit (`55/55` `FEATURE_INVENTORY.md` items and `57/57` `SPEC.md` requirements verified with `file:line` & test evidence) | research | Neon | Neon (subagent) | S-701 | done |
| S-703 | Production Electron build/packaging verification, cutover runbook, and `v3.0.0` release tag | ops | Neon | Opus (or Neon → G7) | S-702 | done |
| G7 | Final release gate | audit | Claude Opus | owner | S-703 | done |

## Phase 8: Post-v3.0.0 Maintenance (v3.0.1 polish)

| ID | Title | Kind | Implementer | Verifier | Depends | Status |
|---|---|---|---|---|---|---|
| S-801 | Consolidate `SearchResultsPage` into `Library` with unified FTS5 + Latin prefix search and `Due only` filter | governance | Neon | Neon (subagent) | G7 | done |
| S-802 | Install v2 UI stack (Tailwind v4, `lucide-react`, assets) and replicate v2 App Shell UI | governance | Neon | Neon (subagent) | S-801 | done |
| S-803 | Replicate v2 UI style across New Cards workspace and taxonomy/fuzzy-match components | build | Neon | Neon (subagent) | S-802 | done |
| S-804 | Replicate v2 UI style across Library workspace and shared card modals | build | Neon | Neon (subagent) | S-803 | done |
| S-805 | Replicate v2 UI style across Revision and Practice workspaces | build | Neon | Neon (subagent) | S-804 | done |
| S-806 | Replicate v2 UI style across Settings modal and remove obsolete legacy CSS files | build | Neon | Neon (subagent) | S-805 | done |
| S-807 | Fix UAT UX bugs: toast auto-dismiss, modal outside-click guards, and SplashScreen auto-advance | build | Neon | Neon (subagent) | S-806 | done |
| S-808 | Unified `data_version=3` (DB `db_meta` & backup manifest), seamless startup v2→v3 auto-upgrade (retaining local API keys), and file-picker/drag-drop contracts | governance | Neon | Neon (subagent) | S-807 | done |
| S-808g | Adopt Option A line-cap policy (`src` 500/400/80 skipping blanks/comments, `test/**` exempt, anti-code-golfing stop rule) & restore `backup-archive.ts` clarity | governance | Neon | Neon (subagent) | S-808 | done |
| S-809 | Add native `Browse…`, drag-and-drop, and Import `ConfirmDialog` to Data Settings & Daily Words local image upload | governance | Neon | Neon (subagent) | S-808g | done |
| S-810 | Configure `electron-builder` packaging, bundled offline `q8` model prefetch, packaged embedder cache path, and GitHub Release workflow | governance | Neon | Neon (subagent) | S-809 | ready |
