# Wordie v2.3 Feature Inventory

This document provides a comprehensive inventory of all user-visible features, keyboard shortcuts, settings keys, and IPC channels present in Wordie v2.3 (reference codebase at `../Wordie-legacy`).

Every feature is classified with a ratified status (`keep` | `change` | `drop`) for the v3 rewrite (ratified in step S-006; see `docs/SPEC.md` and `docs/adr/0005-archive-policy-and-prompt-overrides.md`).

---

## 1. Library

| ID | Feature (user-visible behavior, one sentence) | Entry points | Legacy evidence | Status | Notes |
|---|---|---|---|---|---|
| F-001 | Browse and toggle view between table and grid displays for all vocabulary cards. | `Library`, `get-cards`, `Sidebar` | src/pages/Library.tsx:53 | keep | Displays cards across all 4 types with responsive grid and dense table options. |
| F-002 | Filter card library by card type, review stage status, taxonomy labels, and text query. | `Library`, `AdvancedFilterBar`, `TaxonomyTagBadge` | src/components/AdvancedFilterBar.tsx:37 | keep | Status counts (New, Learning, Review, Memorized) and label badges update live. |
| F-003 | Select multiple cards to perform bulk permanent deletion. | `Library`, `delete-cards`, `ConfirmDialog` | src/pages/Library.tsx:106 | keep | Multi-select toolbar shows count and prompts via confirmation modal before deletion. |
| F-004 | Reset spaced repetition learning progress for selected cards back to new status. | `Library`, `reset-cards-progress` | src/pages/Library.tsx:133 | keep | Clears review intervals, repetition counts, and lapses back to zero. |
| F-005 | Open context menu or row actions to inspect, edit, reset progress, or delete an individual card. | `Library`, `delete-card`, `reset-card-progress` | src/pages/Library.tsx:177 | keep | Right-click or meatball icon triggers contextual single-card menu. |
| F-006 | Open card preview modal to view card details, taxonomy tags, encounter stats, Web Speech pronunciation, and similar cards. | `CardPreviewModal`, `Modal`, `get-card`, `find-similar-cards`, `modal.close` | src/components/CardPreviewModal.tsx:35 | keep | Escape key closes modal via `modal.close`. Includes speech synthesis audio preview. |
| F-007 | Edit card front, back, label, or register style inline using type-specific forms. | `CardEditForm`, `update-card`, `card.submit`, `card` | src/components/CardEditForm.tsx:14 | keep | Ctrl+Enter shortcut saves updates. Validates structure according to card type. |
| F-008 | Retrieve full domain card entity records with structured metadata. | `get-card-entity`, `get-card-entities` | electron/main/index.ts:236 | change | Legacy v2 dual-representation channel; v3 will use unified typed card entities directly. |

---

## 2. Search

| ID | Feature (user-visible behavior, one sentence) | Entry points | Legacy evidence | Status | Notes |
|---|---|---|---|---|---|
| F-009 | Focus global search bar from anywhere via keyboard shortcut and view instant debounced matches. | `Sidebar`, `search-cards`, `nav.search` | src/components/Sidebar.tsx:54 | keep | Ctrl+K focuses sidebar search input; floating popup displays up to 15 top matching cards. |
| F-010 | Full search results view with support for search syntax filters and CJK FTS5 full-text indexing. | `SearchResults`, `search-cards`, `AdvancedFilterBar` | src/pages/SearchResults.tsx:45 | keep | Supports syntax like `is:due`, `tag:field` and Chinese character search via FTS5 CJK unigram. |
| F-011 | Perform card preview, batch deletion, and progress reset directly from search results view. | `SearchResults`, `delete-cards`, `reset-cards-progress`, `ConfirmDialog` | src/pages/SearchResults.tsx:153 | keep | Allows users to manage cards matched by search without switching to the library page. |

---

## 3. Revision

| ID | Feature (user-visible behavior, one sentence) | Entry points | Legacy evidence | Status | Notes |
|---|---|---|---|---|---|
| F-012 | Start daily spaced repetition review session with auto-loaded due cards. | `Revision`, `get-due-cards`, `get-revision-stats`, `nav.revision`, `revision` | src/pages/Revision.tsx:118 | keep | Loads cards with `nextReviewDate <= now` and displays remaining queue count and progress bar. |
| F-013 | Flip flashcard to reveal answer and mark card as remembered with Space key. | `Revision`, `revision.flip`, `review-card` | src/pages/Revision.tsx:499 | keep | Space key flips card or marks it known; computes new interval using elapsed time vs thresholds. |
| F-014 | Mark current flashcard as forgotten using keyboard shortcut. | `Revision`, `revision.forget`, `review-card` | src/pages/Revision.tsx:504 | keep | F key marks card forgotten, resets repetition interval, increments lapses, and requeues card. |
| F-015 | Undo the most recent review action and restore previous SRS card state. | `Revision`, `revision.undo`, `undo-review` | src/pages/Revision.tsx:437 | keep | Ctrl+Z reverts last rating in database review log and steps backward in session queue. |
| F-016 | Shuffle remaining unreviewed cards in current review session queue. | `Revision`, `revision.shuffle` | src/pages/Revision.tsx:373 | keep | Ctrl+Tab randomizes remaining cards in memory while resetting flipped display state. |
| F-017 | Inline card text quick-editing mode during active review. | `Revision`, `revision.edit`, `revision.save`, `revision.cancel`, `update-card-text` | src/pages/Revision.tsx:451 | keep | E key enters edit mode, Ctrl+S saves updated front/back text to database, Escape cancels. |
| F-018 | AI cloze (fill-in-the-blank) sentence generation with audio chime indicator. | `Revision`, `generate-revision-cloze` | src/pages/Revision.tsx:270 | keep | Synthesizes contextual cloze test sentence for card; plays pleasant chime on completion. |
| F-019 | Targeted single-card review drill launched from Library or Search result item. | `Revision`, `get-card`, `review-card` | src/pages/Revision.tsx:143 | keep | Allows user to drill a specific card immediately without waiting for daily due schedule. |
| F-020 | Toggle prompt/answer reversal during review of Glossary and Ready Versions cards. | `Revision` | src/pages/Revision.tsx:91 | keep | Allows bi-directional practice (English -> Chinese or Chinese -> English). |

---

## 4. Practice

| ID | Feature (user-visible behavior, one sentence) | Entry points | Legacy evidence | Status | Notes |
|---|---|---|---|---|---|
| F-021 | Track lifetime writing practice usage and milestone achievement progress. | `Practice`, `nav.practice`, `practice` | src/pages/Practice.tsx:15 | keep | Visual achievement bar shows progress toward 50-text practice milestones. |
| F-022 | Pure Listener mode: get AI feedback on draft comprehension, logic, and natural tone. | `Practice`, `practice-pure-listener` | src/pages/Practice.tsx:128 | keep | Evaluates user draft from listener perspective without inserting vocabulary bank words. |
| F-023 | Practice Rewrite: replace draft spans with collected cards from user's vocabulary bank. | `Practice`, `practice-rewrite` | src/pages/Practice.tsx:226 | change | Broken in v2.3; rebuilt in v3 per SPEC §5 (Pass A auto-correct + Pass B structured edits replacing draft spans with bank cards). |
| F-024 | Legacy multi-target AI rewrite IPC channel. | `ai-rewrite-practice` | electron/main/index.ts:349 | drop | Obsolete prototype channel superseded by `practice-rewrite`; not called in v2 frontend. |
| F-025 | AI Version mode: generate high-register native-speaker alternative for draft. | `Practice`, `practice-ai-version` | src/pages/Practice.tsx:372 | keep | Provides an elite, idiomatic rewrite of the user's input text for comparative learning. |
| F-026 | Clear draft inputs and AI results atomically in the active practice mode. | `Practice`, `practice.clear` | src/pages/Practice.tsx:114 | keep | Ctrl+Q clears input and feedback panels across all Practice tabs. |
| F-027 | Open quick card creation modal without leaving Practice workspace. | `Practice`, `NewCardModal`, `UsefulExpressions`, `card.new` | src/pages/Practice.tsx:355 | keep | Ctrl+N opens card form in modal overlay to capture expressions discovered while writing. |
| F-028 | Click integrated vocabulary chips in rewrite output to preview source card. | `Practice`, `CardPreviewModal` | src/pages/Practice.tsx:244 | keep | Clicking highlighted span in rewrite opens CardPreviewModal for the matched card. |

---

## 5. New cards: Daily Words / Glossary / Useful Expressions / Ready Versions

| ID | Feature (user-visible behavior, one sentence) | Entry points | Legacy evidence | Status | Notes |
|---|---|---|---|---|---|
| F-029 | New cards tab navigation bar with daily reviewed/unreviewed progress bar. | `Dashboard`, `get-stats-by-type`, `nav.newCards` | src/pages/Dashboard.tsx:32 | keep | Top tab switch between 4 creation forms; updates review stats per card type. |
| F-030 | Useful Expressions creation with AI explanation, nuance, examples, and register style selector. | `UsefulExpressions`, `generate-expression`, `create-card`, `card.submit`, `card.clear` | src/components/NewCards/UsefulExpressions.tsx:43 | keep | Generates bilingual definition and style tag (General, Academic, Spoken, Written). |
| F-031 | Daily Words creation with AI multi-candidate recommendations and context parsing. | `DailyWords`, `generate-daily-word`, `create-card`, `card.submit`, `card.clear` | src/components/NewCards/DailyWords.tsx:50 | keep | AI returns 2-3 structured candidate choices with nuance/tags from an input Chinese term. |
| F-032 | Attach visual image to Daily Words card via local upload or remote download. | `DailyWords`, `upload-local-image`, `download-image` | src/components/NewCards/DailyWords.tsx:127 | keep | Downloads or caches image locally into app data folder (downloadImage at line 127, uploadLocalImage at line 144). |
| F-033 | Glossary term creation with AI bilingual definitions and hierarchical taxonomy selection. | `Glossary`, `generate-glossary`, `create-card`, `GlossaryTaxonomySelector`, `card.submit` | src/components/NewCards/Glossary.tsx:44 | keep | Generates technical bilingual definitions and binds card to domain/field taxonomy tags. |
| F-034 | Glossary taxonomy selector and tag badges for hierarchical domain/field tagging. | `GlossaryTaxonomySelector`, `TaxonomyTagBadge` | src/components/GlossaryTaxonomySelector.tsx:33 | keep | Allows choosing or creating fields under domains (e.g. `Finance: Derivatives`). |
| F-035 | Ready Versions manual entry with category classification (Noun/Verb/Adjective Phrase, Sentence). | `ReadyVersions`, `create-card`, `card.submit`, `card.clear` | src/components/NewCards/ReadyVersions.tsx:40 | keep | Quick entry for curated bilingual phrases and complete sentence translation templates. |
| F-036 | AI generation endpoint for Ready Versions translation pairs. | `generate-ready-version` | electron/main/index.ts:339 | change | Backend IPC handler exists in legacy main/preload; expose in v3 UI for automated pair drafting. |
| F-037 | Real-time duplicate detection and fuzzy similarity suggestions while typing new cards. | `FuzzyMatchList`, `find-similar-cards`, `get-random-cards` | src/components/NewCards/FuzzyMatchList.tsx:17 | keep | Component renders matching existing cards; shows random cards when input is empty. |
| F-038 | Increment encounter and manual review counters on existing matching cards. | `FuzzyMatchList`, `increment-manual-review-count`, `increment-encounter-count`, `increment-use-count` | src/components/NewCards/FuzzyMatchList.tsx:167 | keep | One-click "+1" button increments encounter/use counters without creating duplicate card. |

---

## 6. Settings

| ID | Feature (user-visible behavior, one sentence) | Entry points | Legacy evidence | Status | Notes |
|---|---|---|---|---|---|
| F-039 | Settings modal dialog with tabbed configuration interface. | `SettingsModal`, `Modal`, `get-settings`, `save-settings`, `nav.settings` | src/components/SettingsModal.tsx:15 | keep | Ctrl+, opens Settings modal across General, API, Prompts, Shortcuts, Taxonomy, and Data. |
| F-040 | General app preferences: splash screen display, theme mode, and theme color. | `SettingsModal` | src/components/SettingsModal.tsx:133 | keep | Keys: `skipSplashScreen` (default `'false'`), `theme` (default `'system'`), `themeColor` (default `'monochrome'`). |
| F-041 | Sketch Engine API credentials and validity verification. | `SettingsModal`, `validate-sketch-engine` | src/components/SettingsModal.tsx:244 | keep | Keys: `sketchEngineUrl` (default `'https://api.sketchengine.eu/bonito/run.cgi'`), `sketchEngineKey` (default `''`), `sketchEngineValidUntil` (default `''`). |
| F-042 | OpenAI-compatible AI API endpoint, API key, and model configuration with test button. | `SettingsModal`, `validate-ai-api` | src/components/SettingsModal.tsx:265 | keep | Keys: `aiUrl` (default `'https://api.openai.com/v1'`), `aiKey` (default `''`), `aiModel` (default `'gpt-4o'`). Note v3 SPEC §0 defaults to `https://bboluo.com/v1` and `gemini-3.8-flash`. |
| F-043 | Advanced algorithm parameter configuration for SRS and semantic matching. | `SettingsModal` | src/components/SettingsModal.tsx:137 | keep | Keys: `semanticMatchDistance` (default `'1.4'`), `srsReward` (default `'2.5'`), `srsPenalty` (default `'0.2'`), `rewriteDivider` (default `'20'`), `easyThreshold` (default `'2'`), `goodThreshold` (default `'30'`), `practiceUsageCount` (default `'0'`). |
| F-044 | Custom AI prompt template overrides for all AI generation pipelines. | `SettingsModal` | src/components/SettingsModal.tsx:143 | change | Keys: `promptGlossary`, `promptDailyWord`, `promptRewrite`, `promptExpression`, `promptRevisionCloze`, `promptPureListener`, `promptPracticeExtract`, `promptPracticeRewrite`, `promptAiVersion`, `promptSynonyms` (defaults in `constants/prompts.ts`). In v3 (ADR-0005), overrides still validate against fixed zod schemas and Settings Prompts UI displays a warning/disclaimer advising caution. |
| F-045 | Custom shortcut key recording, persistent keybinding overrides, and reset to defaults. | `SettingsModal` | src/components/SettingsModal.tsx:180 | keep | Key: `customShortcuts` (default serialized `DEFAULT_SHORTCUTS`). Records keyboard events directly in settings UI. |
| F-046 | Glossary taxonomy manager for domain/field CRUD and batch tag migration. | `GlossaryTaxonomyManager`, `get-taxonomy-counts`, `migrate-glossary-domain`, `migrate-glossary-field`, `get-orphaned-glossary-tags`, `batch-migrate-glossary-tags` | src/components/GlossaryTaxonomyManager.tsx:25 | keep | Full UI to add/rename/delete domains/fields, reorder domains, view counts, and re-map orphaned legacy tags. |

---

## 7. Window/App

| ID | Feature (user-visible behavior, one sentence) | Entry points | Legacy evidence | Status | Notes |
|---|---|---|---|---|---|
| F-047 | Frameless titlebar with window control buttons and maximize state tracking. | `Titlebar`, `window-minimize`, `window-maximize`, `window-maximized`, `window-close` | src/components/Titlebar.tsx:22 | keep | Custom draggable titlebar with minimize, maximize/restore down, and close buttons. |
| F-048 | Animated splash screen with current date greeting and review statistics summary. | `Splash`, `get-stats` | src/pages/Splash.tsx:42 | keep | Displays formatted date, cards to review count, cards reviewed count, with smooth fade animation into main app. |
| F-049 | Application main navigation shell with sidebar navigation shortcuts. | `Dashboard`, `Sidebar`, `nav.library`, `navigation` | src/pages/Dashboard.tsx:112 | keep | Houses sidebar nav buttons, view router, toast notifications, and global keyboard shortcuts. |
| F-050 | Automatic and manual application update check, download progress, and install restart. | `SettingsModal`, `Sidebar`, `get-app-version`, `check-update`, `start-download`, `cancel-download`, `quit-and-install`, `update-can-available`, `download-progress`, `update-downloaded`, `update-error` | electron/main/update.ts:34 | keep | Key: `autoDownloadUpdates` (default `'false'`). Displays update ready badge in sidebar and controls in settings. |
| F-051 | Main process diagnostic IPC ping test. | `ping` | electron/main/index.ts:416 | keep | Internal diagnostic channel that returns `'pong'`. |
| F-052 | Auxiliary child window opener helper. | `open-win` | electron/main/index.ts:430 | drop | Template boilerplate with insecure `nodeIntegration: true`; not required in v3 single-window architecture. |

---

## 8. Data import/export

| ID | Feature (user-visible behavior, one sentence) | Entry points | Legacy evidence | Status | Notes |
|---|---|---|---|---|---|
| F-053 | Full database and local media export to self-contained backup archive. | `SettingsModal`, `export-data` | electron/main/index.ts:265 | change | Opens native save dialog; in v3 (ADR-0005), bundles local `images/` files alongside cards, `card_tags`, `review_logs`, and non-secret settings into a self-contained backup. |
| F-054 | Import database and local media backup from self-contained archive. | `SettingsModal`, `import-data` | electron/main/index.ts:283 | change | Native open file dialog; in v3 (ADR-0005), validates backup with zod and restores cards (preserving `state` and `lapses`), review history, taxonomy, and bundled local images. |
| F-055 | Clear all database cards and review history with confirmation warning. | `SettingsModal`, `clear-data`, `ConfirmDialog` | electron/main/index.ts:303 | keep | Danger zone action in settings; requires modal confirmation before wiping user data. |
