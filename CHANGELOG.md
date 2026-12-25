# Changelog

[中文更新日志](./CHANGELOG.zh-CN.md)

All notable changes to Wordie are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [3.8.2] - 2026-12-25

### Changed

- Refactored **Settings → About** with a dedicated identity header showing the current version badge, live update status, runtime environment summary (platform, Electron/Chromium/Node, SQLite schema, embedding model) with one-click **Copy System Info**, and live local log stats.
- Rebuilt local diagnostic logging to write daily JSONL files (`wordie-YYYY-MM-DD.jsonl`) with 14-day / 20 MB retention, lock-safe part rolling past 2 MB, per-launch session headers (`sid`), full coverage of main-process errors and degraded IPC reasons (including `sqliteCode`, boundary actions, embedder errors, and `unhandledRejection`), basename-only stack frames, and reduced routine corpus-lookup noise.

## [3.8.1] - 2026-12-25

### Added

- Library sort now includes **Used Most** to order cards by `useCount` descending.

### Changed

- Useful Expressions in Revision now combine the ESIT Chinese front with the original English Cloze step (`Chinese prompt → Space → English Cloze → Space → Answer`), dropping the contextual semantic hint and tuning both Chinese and English font sizes so Chinese stays slightly larger.

## [3.8.0] - 2026-12-23

### Added

- Settings → Developer now includes **Interval Modifier** (`0.5–3.0×`, default `1.0`) to scale Review-stage SRS intervals for Hard, Good, and Easy ratings.

### Changed

- Useful Expressions in Revision now use an ESIT interpreting-style three-stage flashcard flow: the front displays a natural spoken Chinese prompt derived from a 1–2 sentence English context (Sketch Engine or AI), the first `Space` press reveals a concise contextual semantic hint (<8 words), and the second `Space` press reveals the expression, definition, nuance, source context, and the four grading buttons. Legacy `generate-revision-cloze` custom prompt overrides are ignored in favor of `generate-revision-exercise`.

## [3.7.1] - 2026-12-21

### Changed

- Revision now looks up corpus examples one at a time in the background without a fixed delay between requests. The current card can use a second lookup while AI generations keep their configured concurrency. Sketch timeouts stop after one attempt. Repeated service failures pause lookups and trigger one recovery check after cooldown.
- **Retry failed** requeues exercises together and skips expressions with no corpus match. Unseen failures move quietly behind viable cards. Individual retry remains available.

### Fixed

- Revision shows the Sketch Engine HTTP status and only suggests checking credentials for access errors. **Retry failed** now shows each distinct error once per batch and keeps retries marked as pending when the queue refreshes.

## [3.7.0] - 2026-12-20

### Changed

- Direct and prefetched Cloze requests now allow 60 seconds per attempt and retry transient failures once.
- Rewrite and Cloze identify the failing step and distinguish timeouts, network problems, authorization, quota, throttling and invalid output. Local diagnostics include IPC and background job timings without saving prompts or keys.
- Revision accepts any nonnegative prefetch count or ∞ for all remaining expressions. Concurrent generations still range from 1 to 10.
- Sketch Engine samples up to 30 matches. Revision remembers recent excerpt and exercise fingerprints across restarts, including on Forgot and Hard retries. Repeated exercises get one repair attempt.
- Removed the source row above Revision cards. Daily Words show the image above Chinese text. Ready Version translations match the prompt size. AI fallback notices dismiss after three seconds or on reveal.

### Fixed

- Settings and startup checks now load the Electron updater correctly and read update preferences independently of prompt files.

## [3.6.1] - 2026-12-18

### Fixed

- Rewrite now allows 180 seconds per AI request. Timeout messages identify the affected step. Local failure logs include the step, model and elapsed time.

## [3.6.0] - 2026-12-17

### Added

- Wordie now keeps local startup, update and error logs. Open the folder from Settings → About. Each of the five files holds up to 2 MB.

### Fixed

- Updater initialization failures now return a staged updater error instead of a generic IPC validation error.

## [3.5.0] - 2026-12-17

### Changed

- Simplified Chinese, English and Image labels in Daily Words and Ready Versions. Optional hints now appear inside empty fields.
- Restored larger New Cards fields, vertical category choices and a wider Revision card with four large rating buttons. Glossary and Ready Versions now randomize direction per card.
- Revision prepares five upcoming expressions with one worker by default. Sketch Engine retries transient failures once. Failed cards move to the end once and Skip keeps them in the session. AI-only fallback is opt-in under Developer.

### Removed

- Automatic v2 database conversion and its startup screen. Wordie now refuses to open legacy databases before enabling writes. Existing v3 backups remain supported.

## [3.4.0] - 2026-12-17

### Added

- AI & Models can check the remaining account or key balance on New API providers without generating text.
- Developer settings now control how many cloze exercises to prepare ahead (0–10, default 3) and how many can run at once (1–10, default 2). Set lookahead to 0 to generate only the current exercise.

### Fixed

- Repeated queue updates no longer generate extra cloze exercises beyond the selected window when nearby cards are already cached.

### Changed

- Developer settings now use a number field with minus and plus buttons for the Sketch Engine excerpt limit (1–3).

### Removed

- Removed the chime that played when a cloze exercise appeared in Revision.

## [3.3.0] - 2026-12-17

### Added

- Revision uses one Sketch Engine excerpt by default. Adjust the limit from 1 to 3 in Settings → Developer. Corpus lookup is on by default and falls back to AI alone with a notice. AI & Models now checks corpus access and shows the last successful check.
- Enable Developer Mode in Settings → About to configure Rewrite’s candidate limit (20–200, default 100), optional minimum similarity and Pipeline Inspector. The same minimum applies to synonyms, backfill and fallback retrieval. Leave it blank to preserve previous recall.

### Changed

- Essentials replaces Pure Listener. Copy the corrected draft or follow highlights to English notes on tense, reference and articles, or collocation. Old listener prompt overrides are ignored. AI Version keeps the full rewrite visible and folds Key Improvements by default.
- New Cards pins exact matches, shows local text results while typing and adds semantic results after generation. Preview matches or record an encounter directly. Optional LLM Refinement is off by default.
- Reordered New Cards tabs and restored multiline context. Useful Expressions keeps your style and optional nuance. Existing example lists are removed from the active database and search index during upgrade and ignored on backup restore.
- Daily Words supports image-only or combined AI input, selectable recommendations and editable candidates. Glossary uses selected tags as context and Ready Versions preserves the selected type.
- Restored sidebar navigation order and daily retention. Today counts completed cards once, keeps retries in the queue across restarts and refreshes at 03:00. Indexed statistics avoid loading card content.
- AI & Models saves connections separately so Sketch verification preserves pending AI keys. Accent colors now apply in light and dark themes. Escape stays fixed and shortcut hints reflect custom bindings.
- Copy prompts or confirm a single reset in normal mode. Enable Developer Mode to edit templates or restore all defaults.
- Rewrite displays one complete draft. Compare changes inline, copy the clean text and open cards from highlighted expressions. Use the preview’s +1 buttons to record encounters, uses and manual reviews.
- Replaced the inactive Rewrite divider. Similar-card search has a separate percentage control. General preferences now save immediately, and update controls moved to About.

## [3.2.0] - 2026-12-16

### Added

- Added a collapsible **Inspect Pipeline** diagnostic panel (`PipelineInspector`) and one-click **Copy JSON** export in Practice → Rewrite: traces all four stages of each Rewrite run (Pass A LLM metadata and kept vs. span-mismatched intents, Useful Expressions count, per-query top-5 matches, final candidate pool with cosine scores and channels, raw Pass B LLM edits, and per-edit validator lemma verdicts), plus an inline **Why Not Card X?** single-card probe (`probe-rewrite-card` IPC channel) to check a Useful Expression's rank, closest query, synonym/overlap status, and funnel fate.
- Added a compact icon-triggered **Sort** dropdown in the Library header (`Newest first` default, `Oldest first`, `Expression (A–Z)`, `Due soonest`) backed by SQLite-level sorting.
- Persisted main window size, position, and maximized state in `userData/window-state.json` (`src/main/boundary/fs-archive/window-state.ts`), clamping restored dimensions to minimum bounds and recentering automatically when saved coordinates fall outside current displays.

### Changed

- Rewrite now selects only Useful Expressions. The primary candidate limit increased from 30 to 100. The fallback still selects up to 20. With no Useful Expressions, Rewrite keeps grammar corrections and skips vocabulary polishing.
- Rebuilt Library loading and rendering for large collections (2,000+ cards): added the `query-library-cards` paginated IPC channel pushing all filters, FTS/operator search, sorting, and `GROUP BY state` stage counts into SQLite; excluded `embedding_blob` from non-vector card queries in `cards-repo.ts`; added virtualized infinite-scroll rendering (`useVirtualRows`) with memoized Grid cards and Table rows; and removed the `Select Visible` bulk-select-all control.
- Upgraded Practice → Rewrite candidate retrieval and polishing (`rewrite-pass-a.txt`, `rewrite-pass-b.txt`, `src/domain/rewrite/trace.ts`): Pass A now extracts de-contextualized dictionary-style intent glosses (stripping draft topic nouns into generic placeholders so domain-agnostic idioms are not drowned out by concrete nouns); candidate selection allocates slots via per-intent round-robin with strict phrase-coverage synonym matching (`>= 60%` card lemma coverage and `>= 50%` synonym coverage, eliminating single-word collisions such as `harm → self-harm` and `effect → Base Effect`); and Pass B encourages natural idiomatic and register upgrades while retaining surface-word collision and factual fidelity guards.

### Fixed

- Fixed Glossary suggestions, card saves, and manual tag creation so capitalization differences reuse the existing domain and field spelling. Ambiguous matches now prompt you to resolve the duplicate in Settings → Taxonomy.
- Fixed English lemmatization (`src/text/lang/en.ts`) and validator fallback (`src/domain/rewrite/trace.ts`): preserved inherent double-letter stems (`missing → miss`, `calling → call`, `passing → pass`), expanded irregular verb lemmatization, and added surface-token validation fallback so stopword-only phrasal cards (e.g. `back-to-back`, `come up with`) are no longer unconditionally rejected as `rw21cCardMismatch`.
- Fixed the inverted Windows titlebar Restore Down button glyph (`Titlebar.tsx`) so the foreground square sits at the bottom-left and the occluded background square peeks out at the top-right, matching native Windows caption controls.

## [3.1.3] - 2026-12-15

### Fixed

- Fixed Glossary AI generation continuously inventing new taxonomy tags even after custom prompt edits (`card-service.ts`, `prompts/generate-glossary.txt`, `src/shared/contracts/prompts.ts`, `GlossaryForm.tsx`, `GlossaryTaxonomySelector.tsx`): injected the full `Domain: fields` hierarchy via `{{existingTaxonomy}}` (while keeping `{{existingDomains}}` for backwards compatibility), relaxed `suggestedTags` validation to allow `[]`, preserved manually pre-selected tags when running AI assist, and highlighted unsaved tags with a `New` badge in the assigned tags row before saving.
- Preserved workspace state across view navigation for Practice (`Rewrite`, `Pure Listener`, `AI Version` drafts, active tab, results, applied edits, and in-flight LLM requests with a sidebar activity indicator), Library (filters, Grid/Table layout, and scroll position while silently refreshing card data on return), and Revision (active session queue, requeued cards, undo stack, revealed/reversed state, and cloze prefetch state, with automatic reload when returning to an empty queue or after the 3:00 AM logical-day rollover).
- Fixed drag-and-drop backup import and Daily Words image upload UX (`useFileDropZone`): added a dedicated dashed dropzone cue in Settings → Data & Backup (`ImportBackupSection`) that immediately opens the import confirmation dialog when a `.wordie-backup.zip` archive is dropped, expanded the Daily Words image drop target to the entire image section, eliminated child-boundary drag highlight flicker with depth-tracked `dragEnter`/`dragLeave`, trapped `getPathForFile` bridge errors cleanly, and prevented accidental window navigation on unhandled file drops (`App.tsx` + `main/index.ts` `will-navigate`).

## [3.1.2] - 2026-12-14

### Fixed

- Fixed v2→v3 automatic startup upgrade failing with `[FS_ARCHIVE_ERROR] Invalid previousState: interval: Expected integer, received float` on legacy v2 databases containing fractional SRS intervals: round non-negative float `interval` / counter fields in `cards` and `review_logs.previousState`, clamp legacy `easeFactor` values below `1.3`, tolerate missing/null `state`/`lapses` in `previousState`, and normalize non-standard `review_logs.rating` strings.

## [3.1.1] - 2026-12-14

### Fixed

- Hardened v2→v3 automatic startup upgrade against real-world Wordie v2.x (`v2.0.0`–`v2.3.2`) data shapes: derive Glossary taxonomy tags from `cards.label` when `card_tags` does not exist; tolerate missing SQLite `settings`/`review_logs` tables and nullable v2 timestamps, ratings, styles, categories, and `previousState`; parse JSON-encoded `customShortcuts` and drop empty/out-of-range settings so `getSettings` never fails post-upgrade; tolerate extra blank lines / multiline inputs in legacy v2 free-text cards (skipping unrecoverable rows as `malformed_v2_card` instead of aborting the whole library); and verify cached v2 image magic bytes (auto-fixing misnamed JPEG/WebP extensions and clearing unsupported/corrupt files such as AVIF saved as `.png`).

## [3.1.0] - 2026-12-14

### Added

- Seeded the 10 default Glossary domains / 55 initial taxonomy fields once on startup (`db_meta` `taxonomy_seeded`), and added a `restore-default-taxonomy` IPC channel with a **Restore Defaults** action in Settings → Taxonomy.
- Registered the `local-asset://` Electron protocol handler (`local-asset-protocol.ts`) to securely serve cached local Daily Words images with strict filename and magic-byte validation, and rendered image thumbnails in Daily Words creation, Card Preview, and Revision.
- Added `list-ai-models` IPC channel (`GET {aiUrl}/models`) and replaced the manual AI Model text box in Settings → API with a searchable model dropdown (`AiModelCombobox`) featuring a Fetch button, keyboard navigation, and manual input fallback when a provider does not expose `/models`.
- Added Chinese changelog (`CHANGELOG.zh-CN.md`).

### Changed

- Redesigned the Library filter bar (`AdvancedFilterBar`) to a clean two-row layout with contextual sub-filters next to the card-kind selector: cascading **Domain → Field** dropdowns (hiding zero-card categories and hidden altogether when no glossary cards exist) for `All kinds`/`Glossary`, **Style** for `Useful Expressions`, **Category** for `Ready Versions`, and a **With image** toggle for `Daily Words`, removing the flat taxonomy chip wall.
- Overhauled the New Cards workspace for consistency and speed: rebuilt `GlossaryTaxonomySelector` into a two-tier Category dropdown + subfield chips + inline `+ Field` + `Assigned` bar with a `Manage in Settings` shortcut; narrowed `RegisterStyle` to `General` / `Formal` / `Informal` (with automatic migration of legacy `Academic`/`Written`/`Spoken` rows) using compact pill radio selectors; defaulted Ready Versions category to `Noun Phrase` with pill radio selectors; moved Daily Words visual image above the AI button as part of Front Side; unified all AI generation buttons to **Back Side**; and restored two-stage `Ctrl+Enter` (`Back Side` when back is empty, `Save Card` when populated).
- Unified modal backdrop dismissal with a shared `useBackdropDismiss` hook (requiring both `pointerdown` and `pointerup` on the backdrop to prevent text-selection drags from closing dialogs): enabled backdrop dismissal on `SettingsModal`, and enabled it on `NewCardModal` and `CardEditForm` when pristine while blocking it once unsaved edits exist.
- Replaced all native browser `<select>` dropdowns across Settings, Library filters, New Cards, and Card Edit dialogs with a unified portal-positioned `CustomSelect` popover matching Wordie's light/dark/monochrome desktop theme, and polished `AiModelCombobox` to share the same visual system.
- Changed the default OpenAI-compatible AI API base URL (`aiUrl`) from `https://bboluo.com/v1` to `https://bak.cabo.lol/v1`.

- Replaced the permanent top-right `Check Updates` button and floating updater banner with a contextual titlebar pill that appears only when an update is detected (`vX.X.X available` → downloading progress bar → `Restart & Update`).
- Added silent automatic update checking on startup in packaged builds (`src/main/index.ts`), and moved manual update checks (with current version display) into Settings → General → Startup & Updates.
- Enabled Windows NSIS one-click silent update installation with automatic relaunch (`electron-builder.json`, `quitAndInstall(true, true)`).
- Switched repository workflow from rewrite-phase step briefs (`S-xxx`) and locked-file manifests to lightweight maintenance mode (`AGENTS.md`, `CHANGELOG.md`, and streamlined CI).

### Fixed

- Preserved in-progress New Cards drafts, active card-kind tab, and in-flight AI Assist / image upload state across view and tab switches within the session (`NewCardDraftsProvider`), with unsaved-draft dot indicators on card-kind tabs and the New Cards sidebar entry.

## [3.0.0] - 2026-12-14

### Added

- Complete v3 desktop rewrite built on Electron, React 19, TypeScript (`strict`), SQLite (`better-sqlite3` + Kysely), and local ONNX embeddings (`paraphrase-multilingual-MiniLM-L12-v2`, `q8`).
- Unified 4-kind vocabulary card bank (`Useful Expressions`, `Daily Words`, `Glossary`, `Ready Versions`) with FTS5 + semantic vector search, custom glossary taxonomy, and self-contained `.wordie-backup.zip` backup/restore.
- Standard 4-button Anki SM-2 spaced-repetition revision (`Forgot`, `Hard`, `Good`, `Easy`), session undo, inline editing (`Ctrl+E`), and bounded LLM cloze prefetch.
- Two-pass Practice Rewrite pipeline with structured LLM validation, two-channel candidate retrieval, Pure Listener, and AI Version companions.
- Automatic v2→v3 database and asset upgrade on startup (retaining local API keys and SRS history).
- Cross-platform `electron-builder` packaging with bundled offline `q8` model and GitHub Releases workflow.
