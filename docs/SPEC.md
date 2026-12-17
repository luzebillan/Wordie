# Wordie v3 Product Specification

Status: **Accepted (S-006).** Complete v3.0 product specification derived from the feature inventory (`docs/FEATURE_INVENTORY.md`, S-004), data inventory (`docs/DATA_INVENTORY.md`, S-005), and architecture decisions (`docs/adr/0001`..`0005`).
Requirement IDs (`RW-1`, `LIB-3`, …) are stable: tests, decision records and verifier reports cite them. Never renumber; deprecate instead.

## 0. Product summary

Wordie is a personal, offline-first desktop app for building and actively using a foreign-language vocabulary bank. The user collects expressions (idioms, collocations, terms, scenario words), reviews them with spaced repetition, and practices using them in writing.

- **Language pairs:** Chinese ↔ English at launch. The architecture must support other pairs (Chinese ↔ French next) without schema changes (see ADR-0003).
- **Users:** a single local user. No accounts, no sync in v3.0.
- **LLM:** a user-configured, OpenAI-compatible endpoint (currently `https://bak.cabo.lol/v1`, model `gemini-3.8-flash`). The app must work, in degraded but declared form, when the LLM is unreachable.

### Application shell and window lifecycle (`APP`)
- **APP-1** Single-window Electron desktop shell with a custom frameless draggable titlebar providing minimize, maximize/restore, and close controls (`F-047`). The insecure legacy multi-window helper (`open-win`, `F-052`) is dropped.
- Sidebar order is New Cards, Revision, Practice, Library. Today uses the local 03:00 boundary. Cards Reviewed counts distinct finished cards. Cards To Review includes scheduled cards and pending retries once each. Retention Rate is the proportion of first surviving attempts graded Hard, Good or Easy, including new cards and pending retries. Show a dash before any attempt.
- **APP-2** Animated startup splash screen displaying a current-date greeting, cards due for review, and cards reviewed today (`F-048`), bypassed when `skipSplashScreen` is enabled (`F-040`).
- **APP-3** Main navigation shell (`Dashboard` and `Sidebar`) hosting 4-item view routing across New Cards, Library, Revision, and Practice, the global sidebar quick-search box (`Ctrl+K`), toast notifications, and global keyboard navigation shortcuts (`F-049`).
- **APP-4** Application updater that silently checks for updates on packaged startup (with manual check in Settings → About) and optional automatic background downloads (`autoDownloadUpdates`). The titlebar stays minimal when idle and reveals a compact pill button only when an update is detected (`vX.X.X available` → downloading progress bar with click-to-cancel → `Restart & Update`), installing silently and relaunching automatically on Windows NSIS (`F-050`).
- **APP-5** Main-process IPC health check (`ping` returning `'pong'`, `F-051`).

## 1. Card bank (`BANK`)

- **BANK-1** All vocabulary records are stored in a single SQLite database (`better-sqlite3` + Kysely, ADR-0003) and exposed across IPC and UI as unified, strictly typed card entities (`F-008`). Legacy v2 free-text `front`/`back` overload and dual raw/entity representations are eliminated so no module splits strings on `\n` or `/` or guesses language with regexes (GUARDRAILS W4).
- **BANK-2** Every card record carries:
  - `id` (integer primary key), `languagePair` (`'zh-en'` at launch), and `kind` (`'useful_expression' | 'daily_word' | 'glossary' | 'ready_version'`).
  - Usage counters (`encounterCount`, `useCount`, `manualReviewCount`, all integers `>= 0`) and timestamps (`createdAt`, `updatedAt` in UTC ISO-8601).
  - Spaced-repetition state (`state`: `0` New, `1` Learning, `2` Review, `3` Relearning; `repetitions`; `interval` in days; `easeFactor`; `lapses`; `nextReviewDate` in UTC ISO-8601).
  - Local vector embedding stored as a `Float32` `BLOB` column in the same SQLite transaction boundary (ADR-0003; no separate LanceDB store).
- **BANK-3** Card-kind structural invariants (enforced by zod at every boundary):
  - *Useful Expressions*: target-language expression (`en`, non-empty single line), target-language explanation/definition (`en`), optional nuance, and mandatory register `style` (`'General' | 'Formal' | 'Informal'`).
  - *Daily Words*: source-language concept prompt (`zh`, optional only when an image asset is attached), 1..N distinct target-language candidate expressions stored as structured list items (never slash-delimited text), and optional local image filename (`img_<13-digit-ts>_<8-hex>.(png|jpg|jpeg|webp)`). At least one of text prompt or valid local image file must be present; placeholder strings such as `"[Image Only]"` are rejected.
  - *Glossary*: source-language term (`termCn`), target-language term (`termEn`), source-language definition (`defCn`), target-language definition (`defEn`), and 0..N hierarchical `(domain, field)` tags stored relationally in `card_tags` as the single source of truth.
  - *Ready Versions*: source-language phrase or sentence (`zh`), 1..N target-language translations (`en`), and mandatory syntactic category (`'Noun Phrase' | 'Verb Phrase' | 'Adjective Phrase' | 'Sentence'`).

## 2. Library and search (`LIB`, `SRCH`)

### Library (`LIB`)
- **LIB-1** Library displays all four card kinds in a responsive grid or dense table (`F-001`). Both layouts load more results as the user scrolls. Cards appear newest first by default. Users can also sort by oldest first, expression (A–Z), or next review date (due soonest).
- **LIB-2** Advanced filter bar unifies Library filtering and backend search: users can filter by card kind, `Due only` toggle (`is:due`), SRS status stage (`New`, `Learning`, `Review`, `Relearning` with live counts), hierarchical taxonomy `Domain/Field` badges (`F-034`), and an FTS5/operator search query (`is:due`, `type:<kind>`, `tag:<field>`, `is:<stage>`) (`F-002`, `F-010`).
- **LIB-3** Users can act on individual cards via row/card context menu (`F-005`) or on multiple selected cards via the batch toolbar to permanently delete cards after a confirmation modal (`F-003`) or reset SRS progress back to `New` (`state = 0`, `repetitions = 0`, `interval = 0`, `lapses = 0`, `easeFactor = 2.5`; `F-004`).
- **LIB-4** Card preview modal (`Escape` / `modal.close` to dismiss) shows full structured card fields, taxonomy badges, manual encounter/use/review increment buttons, Web Speech synthesis pronunciation playback, and semantically similar cards (`F-006`).
- **LIB-5** Inline type-specific edit form (`Ctrl+Enter` / `card.submit` to save) validates and updates card fields, register style, syntactic category, or taxonomy tags according to BANK-3 (`F-007`).

### Search (`SRCH`)
- **SRCH-1** Pressing `Ctrl+K` (`nav.search`) from any screen focuses the global sidebar search box and displays an instant debounced popup of up to 15 top matching cards (`F-009`); submitting a query (`Enter` or "View all results") routes to `Library` with that query active.
- **SRCH-2** Unified `Library` search supports structured filter operators (such as `is:due`, `tag:<field>`, `type:<kind>`) and the `Due only` toggle combined with SQLite FTS5 full-text indexing that handles CJK unigrams, Latin diacritics, and Latin/alphanumeric prefix matching (`F-010`, ADR-0003).
- **SRCH-3** Users can open card preview, drill, edit, reset SRS progress in batch, and permanently delete selected cards with confirmation directly on searched results in `Library` (`F-011`).

## 3. Revision / spaced repetition (`REV`)

- **REV-1** Opening Revision (`nav.revision`) starts a daily spaced-repetition session preloaded with all scheduled cards due now and pending learning or relearning retries from today, showing remaining queue count and a daily progress bar (session-only for drills) (`F-012`). Users can also launch a targeted single-card review drill directly from any card in Library (including searched or `Due only` results) (`F-019`).
- **REV-2** During review, standard Anki SM-2 4-button grading (`'forgot' | 'hard' | 'good' | 'easy'`, `ADR-0010`) replaces response-time grading: `Space` (`revision.flip`) flips the card when the front is shown and submits `'good'` when the answer is revealed; `F` (`revision.forget`), `H` (`revision.hard`), and `E` (`revision.easy`) submit their ratings when the answer is revealed (`F-013..014`). Ratings update `state`, `repetitions`, `intervalDays`, `easeFactor`, `lapses`, and `nextReviewDate` (03:00 local cutoff with Anki fuzz), requeueing the card in the current session on `'forgot'` and learning/relearning `'hard'`. Every review atomically updates the card and inserts a `review_logs` row recording `previousState`.
- **REV-3** Pressing `Ctrl+Z` (`revision.undo`) reverts the most recent review action in the current session by restoring `previousState` from `review_logs` and stepping back in the queue (`F-015`). Pressing `Ctrl+Tab` (`revision.shuffle`) randomizes remaining unreviewed cards in the session queue and resets flip state (`F-016`).
- **REV-4** Pressing `Ctrl+E` (`revision.edit`) enters inline card text quick-editing mode during review (`ADR-0010`); `Ctrl+S` (`revision.save`) validates and persists updated fields to SQLite, and `Escape` (`revision.cancel`) cancels edits (`F-017`).
- **REV-5** Cloze generation (`generate-revision-cloze`) synthesizes a contextual fill-in-the-blank sentence for `Useful Expressions` cards via the structured LLM gateway (`callStructured`) and displays it silently when ready (`F-018`, `ADR-0010`). Settings → Developer controls how many upcoming expressions to prepare (0–10, default 5) and how many cloze jobs may run at once (1–10, default 1). Zero lookahead generates only the current exercise. Pending, ready and failed entries count toward the window (ADR-0018). The in-memory cache uses `(cardId, epoch)`, survives shuffles and invalidates on session requeue. Revision handles failures with per-card error isolation, a quota/auth circuit-breaker requiring explicit manual Resume, and explicit **Retry**, **Review without cloze**, and **Skip** controls when reaching a failed card. Sketch Engine is enabled by default. Send one corpus excerpt by default. Settings → Developer lets users set the maximum to 1, 2 or 3 for new exercises. Retry transient Sketch errors once. Without evidence, fail unless Developer → Allow AI-only fallback is enabled, then notify once per reason. Defer a failed exercise once and keep skipped cards at the tail. Block reveal while waiting. Explicitly disabling Sketch selects AI-only generation (ADR-0019). Developer Mode shows the source count or fallback reason (ADR-0016).
- **REV-6** Glossary and Ready Versions independently choose a random direction per presentation. Keep it stable through reveal and editing (`F-020`).

## 4. New-card creation flows (`NEW`)

- **NEW-1** The New Cards workspace (`nav.newCards`) provides a top tab bar switching among `Useful Expressions`,  `Glossary`, `Daily Words`, and `Ready Versions`, showing unsaved draft dots and a separate progress header for the active kind (`F-029`) and supporting two-stage `Ctrl+Enter` (`card.submit`: generate **Back Side** when back fields are empty, save card once populated) and `card.clear` to reset the active form.
- **NEW-2** Useful Expressions creation (`F-030`) accepts a target-language expression and optional context, calls `generate-expression` through the structured LLM gateway to propose a definition and optional nuance. The user selects register independently. Existing example lists are retired on database upgrade and backup restore (ADR-0014). Manual entry works when the LLM is unreachable.
- **NEW-3** Blank drafts show a hint. Typing searches local text only. Successful generation adds semantic matches. Show up to six cards, pin exact matches and favor the same kind. Optional LLM Refinement filters non-exact candidates on enable and after generation. Ignore stale replies and keep local results visible on failure without blocking save (F-037).
- **NEW-4** Open a match to preview the card or use Encounter +1 directly in the list (F-038).

## 5. Practice → Rewrite (`RW`)

**Purpose:** an *active vocabulary polisher*. Given a draft the user typed, propose edits that replace parts of the draft with expressions from the user's own card bank, so the user practices using vocabulary they've collected.

### Input
- **RW-1** Input is text the user typed. The user is responsible for its basic quality. Wordie does not special-case speech-to-text transcripts.
- **RW-2** Input language is the target language of a language pair (English at launch).

### Pass A: essential auto-correct
- **RW-10** Before vocabulary polishing, an auto-correct pass fixes **clear errors only**: spelling, grammar, agreement, missing or duplicated words, broken punctuation. It does not rephrase for style and does not insert vocabulary-bank expressions.
- **RW-11** Each correction is reported as a separate edit (`kind: correction`), shown to the user as distinct from vocabulary edits.
- **RW-12** Pass B works on the corrected text.

### Pass B: vocabulary polishing
- **RW-20** Output is a **list of edits**, each `{span in the corrected text, replacement, cardId, explanation}`. It is never a free-form rewritten text that the app then has to reverse-engineer.
- **RW-21** Every vocabulary edit must, after code validation:
  - (a) refer to a span that exists in the corrected text;
  - (b) change the text (no-op edits are rejected);
  - (c) contain a recognizable form of the card's expression (inflection allowed);
  - (d) preserve the meaning of the span in its context.
- **RW-22** Candidate expressions are found by **meaning** (what the draft is trying to say ↔ what the expression means), not by shared surface words. An expression whose words already appear in the span is not a candidate for that span.
  - Rewrite and single-card probes search only Useful Expressions. The intent path sends at most the configured number of distinct candidates (default 100) to Pass B. Q3 caps at 20. The optional minimum applies to the best eligible cosine per card, including synonyms, backfill and Q3. Empty results retain the corrected draft and skip Pass B. Probes use the run’s original limits (ADR-0012).
- **RW-23** Precision matters more than the number of edits. Zero edits is a valid result when no card fits. When there are no Useful Expressions, keep grammar corrections, skip Pass B and explain how to add expressions. Distinguish these outcomes from a failure.
- **RW-24** Failures (LLM unreachable, invalid response after one repair attempt) are shown as errors and never presented as "no changes".
- **RW-25** Rewrite presents a single complete draft with all validated corrections and vocabulary edits applied. Compare shows original spans inline. Copy always returns the clean text and the left draft stays intact. Highlighted expressions reveal the source phrase on hover and open the card preview on click. Only explicit manual actions increment counters. When both Developer Mode and Show Rewrite Pipeline Inspector are enabled, a collapsible **Inspect Pipeline** drawer in the Rewrite result pane exposes the four-stage funnel trace (Pass A kept/dropped intents, candidate retrieval pool and per-query top matches, raw Pass B output, and validator lemma verdicts), an inline single-card probe (`probe-rewrite-card`), and one-click JSON trace copy. The obsolete prototype IPC channel `ai-rewrite-practice` (`F-024`) is dropped.

### Acceptance examples
- **RW-E1 (regression, from the v2.3 bug report):** the bank contains `(China) hand`, and the draft contains "China". Required: no edit replaces "China" with "China" or any other no-op. `(China) hand` may only be used if the draft actually talks about an expert on China.
- **RW-E2 (real user draft, typed):**
  > Air pollution is not only worrying Beijing recently from the central North to the southeast of China. Everywhere seems to be covered with smoke. Generally speaking, air pollution hit hardest in winter. However, MR. Fog, MR. Smog, the pollution of pm 2 . 5, gets clearer and clearer. Pollution cannot be contained. Therefore, everyone might be at risk. We can no longer neglect the impact to our air quality of the cars, chimneys and the ashes, not having a and air pollution in our place doesn't mean that we are immune from it. The impact of pm 2 . 5 been everywhere and affecting everyone.

  Required:
  - Pass A fixes clear errors (e.g. "hit hardest" → "hits hardest", "been everywhere" → "has been everywhere", "pm 2 . 5" → "PM2.5", and the broken fragment "not having a and air pollution").
  - Pass B makes only edits that satisfy RW-21. Plausible card uses (from a keyword scan, to be confirmed by the search spike): "brush off" (#977) for "neglect"; "mushroom" (#1449) for spreading pollution.
  - Few edits is acceptable. Wrong edits are not.

### Companion Practice modes and workspace controls (`PRAC`)
- **PRAC-1** Practice workspace (`nav.practice`) tracks lifetime completed practice sessions (`practiceUsageCount`) and displays an achievement progress bar toward 50-session milestones (`F-021`).
- **PRAC-2** Essentials (`practice-essentials`) corrects objective errors and preserves voice. It explains only Tense Control, Reference Chain / Articles and Collocation in English. Ambiguous pronouns remain unchanged. Lettered highlights and expanded explanation groups link in both directions. Empty groups are omitted. Copy includes only corrected text (F-022, ADR-0017).
- **PRAC-3** AI Version mode (`practice-ai-version`) generates a high-register, idiomatic native-speaker rewrite of the user's draft for comparative learning (`F-025`). Show a copyable rewrite with Key Improvements collapsed. Request three to five useful English explanations or fewer when warranted.
- **PRAC-4** Pressing `Ctrl+Q` (`practice.clear`) clears draft inputs and AI results atomically across Practice tabs (`F-026`). Pressing `Ctrl+N` (`card.new`) opens `NewCardModal` in an overlay so the user can save new expressions without leaving Practice (`F-027`).

## 6. Daily Words, Glossary, Ready Versions (`DW`, `GLOS`, `RV`)

- **DW-1** Daily Words creation (`F-031`) accepts a Chinese concept, an attached image, or both with optional context, calls `generate-daily-word` to return 2–3 structured English candidate expressions with nuance notes, and selects the first recommendation. Selecting another replaces the first editable row and preserves additional rows. Only edited or selected entries are saved.
- **DW-2** Daily Words supports attaching a visual image via local file upload (`upload-local-image`) or remote URL download (`download-image`), validating image type (`.png`, `.jpg`, `.jpeg`, `.webp`) and caching the file in app data `images/` as `img_<13-digit-ts>_<8-hex>.<ext>` (`F-032`).
- **GLOS-1** Glossary creation (`F-033`) accepts a Chinese or English term, generates structured bilingual terms (`termCn`, `termEn`) and bilingual technical definitions (`defCn`, `defEn`) via `generate-glossary`, and includes selected taxonomy tags in the generation context. Suggested tags are applied only when no tags were selected. The user assigns one or more hierarchical `(domain, field)` tags.
- **GLOS-2** `GlossaryTaxonomySelector` and `TaxonomyTagBadge` allow selecting existing `Domain / Field` tags or creating new fields under a domain inline during card creation and editing (`F-034`).
  - Suggestions, card saves, and manual additions reuse the stored spelling of a matching domain and field, ignoring capitalization. A new field inherits the existing domain spelling. New names retain their capitalization and repeated suggestions collapse to one tag.
  - Existing case variants stay distinct. Exact matches take priority. If a match remains ambiguous, the user can choose an exact spelling or merge categories in Settings → Taxonomy. Explicit migrations may change capitalization.
- **RV-1** Ready Versions creation (`F-035`) captures curated bilingual phrase/sentence pairs (`zh` source and `en` translations) with a mandatory syntactic category (`Noun Phrase`, `Verb Phrase`, `Adjective Phrase`, `Sentence`).
- **RV-2** AI generation preserves the chosen syntactic category. Ready Versions exposes AI translation pair generation (`generate-ready-version`) in the UI so users can draft idiomatic translation candidates and category tags via the structured LLM gateway before saving (`F-036`).

## 7. Settings and data backup (`SET`, `DATA`)

- **SET-1** Settings modal (`Ctrl+,` / `nav.settings`) provides tabbed configuration across General, AI & Models, Prompts, Shortcuts, Taxonomy, Data, and About (`F-039`), including general preferences `skipSplashScreen` (default `false`), `theme` (`'system' | 'light' | 'dark'`, default `'system'`), and `themeColor` (default `'monochrome'`, `F-040`).
- Accent choices are Monochrome, Violet (including legacy Colorful), Indigo and Emerald. Semantic status colors remain independent.
- **SET-2** In AI & Models, **Check balance** requests New API billing data only on click. It displays remaining provider units (account or key), clears the result on connection edits and does not persist it. AI & Models saves each connection independently on field blur, model selection or successful validation. Credential edits invalidate old status. Validation checks English corpus access and records successful check time, independent of subscription expiry. API settings configure and verify Sketch Engine credentials (`sketchEngineUrl`, `sketchEngineKey`, `sketchEnabled`, `sketchCheckedAt` via `validate-sketch-engine`, `F-041`) and the OpenAI-compatible LLM endpoint (`aiUrl` default `'https://bak.cabo.lol/v1'`, `aiKey`, `aiModel` default `'gemini-3.8-flash'` via `validate-ai-api` and searchable model selection via `list-ai-models`, `F-042`).
- **SET-3** General preferences save on selection. About contains update controls and Developer Mode (off by default). Developer exposes minimum similarity for similar cards (0–95%, distance 1.4 means 30%), independent Rewrite candidate limit (20–200, default 100), optional Rewrite minimum cosine (0–100%, blank disables), and Pipeline Inspector visibility (off by default). Numeric settings save on blur or Enter. Hiding Developer leaves retrieval settings in effect and hides the inspector. Legacy `rewriteDivider` is ignored.
- **SET-4** Anyone can inspect, copy and confirm restoration of a single template. Developer Mode enables explicit saves and confirmed reset of all templates. Custom AI prompt overrides (`F-044`, ADR-0005) allow users to edit prompt templates for AI pipelines (`promptGlossary`, `promptDailyWord`, `promptExpression`, `promptRevisionCloze`, `promptPureListener`, `promptAiVersion`, and the Pass A / Pass B Rewrite prompts) and reset any prompt to its built-in default. Every customized prompt still runs through `callStructured(promptId, input, zodSchema)` and must satisfy the pipeline's fixed zod response schema. The Settings Prompts UI must display a clear warning/disclaimer explaining how prompts interact with strict structured output validation, advising users against modifying them unnecessarily, and cautioning them to edit with care.
- **SET-5** Escape is fixed for modal dismissal. Keyboard shortcut settings (`customShortcuts`, `F-045`) support interactive key-chord recording, persistent keybinding overrides, and resetting shortcuts to defaults.
- **SET-6** Glossary Taxonomy Manager (`GlossaryTaxonomyManager`, `F-046`) provides full CRUD and reordering for domains and fields, displays per-tag card counts (`get-taxonomy-counts`), migrates cards across renamed/merged domains or fields (`migrate-glossary-domain`, `migrate-glossary-field`), and batch-remaps orphaned tags (`get-orphaned-glossary-tags`, `batch-migrate-glossary-tags`).
- **DATA-1** Data management in Settings supports exporting a full backup (`export-data`, `F-053`), importing a v3+ backup (`import-data`, `F-054`), native file selection (`pick-file`) and drag-and-drop for backup archives, and wiping all cards and review history after confirmation (`clear-data` via `ConfirmDialog`, `F-055`). Per ADR-0005 and ADR-0009, v3 backups are self-contained `.wordie-backup.zip` archives recording `dataVersion: 3` (and optional `appVersion`) in `manifest.json` alongside local images (`images/*`), `cards` (preserving all SRS fields including `state` and `lapses`), `card_tags`, `review_logs`, and non-secret settings; importing checks `dataVersion` explicitly and rejects non-v3/legacy v2 backup files or incompatible versions with actionable messages.

## 8. Data migration from v2 (`MIG`)

- **MIG-1** Legacy Wordie v2 databases (`wordie.sqlite`, `config.json`, `images/` in the standard Electron `userData` directory, lacking `db_meta.data_version`) are detected and upgraded automatically on startup into v3 (`db_meta.data_version = 3`) with a dedicated startup progress screen (`StartupUpgradeScreen`) and atomic swap that archives the original v2 files into `<userData>/v2-backup-<timestamp>/` for rollback (ADR-0005, ADR-0009). Manual path-picking v2 import in Settings is removed. Nothing is silently dropped: every source row is either migrated or listed in the startup migration report with a reason.
- **MIG-2** Per ADR-0005, the v2 database is migrated directly without bespoke recovery code for v2 archive quirks: startup upgrade reads `wordie.sqlite` directly without joining `cards_backup.json` to patch zeroed `state`/`lapses`, and without synthesizing prompts or recovering missing image files for `[Image Only]` rows. Because in-place upgrade happens strictly locally on the user's machine, local API keys (`aiKey`, `sketchEngineKey`) from `config.json`/`settings` are preserved across the v2→v3 upgrade (while exported `.wordie-backup.zip` archives continue stripping secrets).
- **MIG-3** Deterministic v2→v3 row mapping from `wordie.sqlite` (`1,066` cards, `598` `card_tags`, `3` `review_logs`, `settings` + `config.json` per `docs/DATA_INVENTORY.md`):
  - `Useful Expressions` (`360` rows): `front` → `expression`, `back` → `definition` (normalizing the mid-sentence newline in `SQLite id = 413`), `style` → `style`.
  - `Daily Words` (`248` rows): `247` text-prompt rows map `front` → Chinese prompt and `back` → structured candidate list; `SQLite id = 11` (`front = '[Image Only]'` with missing image file) and `SQLite id = 725` (`front = 'son-in-law'`, `back = '女婿'`) are recorded in the migration report; the `187` rows referencing missing files in the empty `appdata-wordie/images/` directory have their broken image reference cleared and logged in the migration report.
  - `Glossary` (`394` rows): 2-line `front` splits on `\n` into `(termCn, termEn)` and 2-line `back` splits on `\n` into `(defCn, defEn)`; `598` `card_tags` rows migrate 1-to-1 (`SQLite id = 867` with `label = NULL` migrates with `0` tags and is noted in the report).
  - `Ready Versions` (`64` rows): `front` → Chinese source, `back` → English translation list, `label` → syntactic category.
  - `review_logs` (`3` rows) and local settings (retaining local `aiKey`/`sketchEngineKey` per `MIG-2`, while omitting legacy `semantic_model_version` and timer/multiplier SRS knobs) migrate 1-to-1; embeddings are regenerated using the v3 local embedding model selected in Phase 1 (ADR-0003).
