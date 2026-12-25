# Wordie v3 Contracts: Domain Types, IPC, LLM Gateway & Response Schemas

Status: **Accepted (`S-204`, updated `S-207`, `S-308`, `S-308b`).** Blueprint for `src/shared/contracts/**` and `prompts/**` (both hash-locked in Phase 3 per `GUARDRAILS.md` §7). No implementation step may alter these types or schemas without a `kind: governance` step.

---

## 1. Domain Entity Contracts (`src/shared/contracts/cards.ts`, `BANK-1..3`, `ADR-0009`)

Every card returned from SQLite, passed over IPC, or rendered in UI is a strictly typed `CardEntity` (the legacy v2 raw `front`/`back` record and duplicate `get-card-entity` channels `F-008` are eliminated):

```ts
export type LanguagePair = 'zh-en';
export type CardKind = 'useful_expression' | 'daily_word' | 'glossary' | 'ready_version';
export type SrsState = 0 | 1 | 2 | 3; // 0: New, 1: Learning, 2: Review, 3: Relearning (ADR-0010)
export type RegisterStyle = 'General' | 'Formal' | 'Informal';
export type SyntacticCategory = 'Noun Phrase' | 'Verb Phrase' | 'Adjective Phrase' | 'Sentence';

export type TaxonomyTag = { readonly domain: string; readonly field: string };

export type CardBase = {
  readonly id: number;
  readonly languagePair: LanguagePair;
  readonly expression: string;          // Canonical target-language text (C3 left side & RW-22 lemma source)
  readonly meaning: string;             // Canonical gloss/prompt text (C3 right side)
  readonly encounterCount: number;
  readonly useCount: number;
  readonly manualReviewCount: number;
  readonly state: SrsState;
  readonly repetitions: number;
  readonly intervalDays: number;
  readonly easeFactor: number;
  readonly lapses: number;
  readonly nextReviewDate: string;      // UTC ISO-8601 (...Z)
  readonly createdAt: string;           // UTC ISO-8601 (...Z)
  readonly updatedAt: string;           // UTC ISO-8601 (...Z)
};

export type UsefulExpressionCard = CardBase & {
  readonly kind: 'useful_expression';
  readonly definition: string;
  readonly nuance?: string;
  readonly style: RegisterStyle;
};

export type DailyWordCard = CardBase & {
  readonly kind: 'daily_word';
  readonly promptZh?: string;           // Required unless imageFilename is present (BANK-3)
  readonly candidates: readonly [string, ...string[]];
  readonly imageFilename?: string;      // Matches /^img_\d{13}_[0-9a-f]{8}\.(png|jpg|jpeg|webp)$/
};

export type GlossaryCard = CardBase & {
  readonly kind: 'glossary';
  readonly termCn: string;
  readonly termEn: string;
  readonly defCn: string;
  readonly defEn: string;
  readonly tags: readonly TaxonomyTag[];
};

export type ReadyVersionCard = CardBase & {
  readonly kind: 'ready_version';
  readonly sourceZh: string;
  readonly translationsEn: readonly [string, ...string[]];
  readonly syntacticCategory: SyntacticCategory;
};

export type CardEntity = UsefulExpressionCard | DailyWordCard | GlossaryCard | ReadyVersionCard;

export type CreateCardInput =
  | (Omit<UsefulExpressionCard, keyof CardBase> & { readonly expression: string; readonly languagePair?: LanguagePair })
  | (Omit<DailyWordCard, keyof CardBase> & { readonly languagePair?: LanguagePair })
  | (Omit<GlossaryCard, keyof CardBase> & { readonly languagePair?: LanguagePair })
  | (Omit<ReadyVersionCard, keyof CardBase> & { readonly languagePair?: LanguagePair });

export type UpdateCardInput = { readonly id: number; readonly patch: CreateCardInput };
```

---

## 2. Settings and Shortcut Contracts (`src/shared/contracts/settings.ts`, `SET-1..5`)

```ts
export type PromptId =
  | 'generate-expression'       // NEW-2 (F-030)
  | 'generate-daily-word'       // DW-1 (F-031)
  | 'generate-glossary'         // GLOS-1 (F-033)
  | 'generate-ready-version'    // RV-2 (F-036)
  | 'generate-revision-exercise' // REV-5 (F-018). Ignore legacy generate-revision-cloze overrides on load.
  | 'practice-essentials'    // PRAC-2 (F-022). Ignore legacy practice-pure-listener overrides on load.
  | 'practice-ai-version'       // PRAC-3 (F-025)
  | 'rewrite-pass-a'            // RW-10..12 + Q4-Syn intents (ADR-0002, ADR-0007)
  | 'refine-draft-matches'
  | 'rewrite-pass-b';           // RW-20..25 polish edits (ADR-0002, ADR-0007)

export type ShortcutId =
  | 'nav.newCards' | 'nav.library' | 'nav.revision' | 'nav.practice' | 'nav.search' | 'nav.settings'
  | 'modal.close' | 'card.submit' | 'card.clear' | 'card.new' | 'practice.clear'
  | 'revision.flip' | 'revision.forget' | 'revision.hard' | 'revision.easy' | 'revision.undo'
  | 'revision.shuffle' | 'revision.edit' | 'revision.save' | 'revision.cancel'
  | 'tab.usefulExpressions' | 'tab.dailyWords' | 'tab.glossary' | 'tab.readyVersions';

export type AppSettings = {
  // General & Updater (SET-1, APP-2, APP-4)
  readonly skipSplashScreen: boolean;             // default: false
  readonly theme: 'system' | 'light' | 'dark';    // default: 'system'
  readonly themeColor: string;                    // default 'monochrome', legacy 'colorful' maps to 'violet'
  readonly autoDownloadUpdates: boolean;          // default: false
  // modal.close is normalized to Escape. Developer Mode gates prompt editing in the UI.
  // External APIs (SET-2). AI and Sketch send independent patches. Sketch credential edits clear the last successful verification time.
  readonly sketchEngineUrl: string;               // default: 'https://api.sketchengine.eu/bonito/run.cgi'
  readonly sketchEngineKey: string;               // default: '' (omitted from backup exports)
  readonly sketchEngineValidUntil: string;        // legacy only
  readonly allowAiOnlyFallback: boolean;         // default false
  readonly srsIntervalModifier: number;           // default 1.0, range [0.5, 3.0], scales Review-stage intervals
  readonly clozeLookahead: number | null;         // nonnegative safe integer, default 5. Zero means current only. Null means all remaining.
  readonly clozeConcurrency: number;              // parallel AI generations, integer 1–10, default 1, includes manual retries
  readonly sketchExcerptCount: number;            // integer 1–3, default 1
  readonly sketchEnabled: boolean;                // default true
  readonly sketchCheckedAt: string;              // ISO timestamp or empty, excluded from backups
  readonly aiUrl: string;                         // default: 'https://bak.cabo.lol/v1'
  readonly aiKey: string;                         // default: '' (omitted from backup exports)
  readonly aiModel: string;                       // default: 'gemini-3.8-flash'
  // Retrieval & practice parameters (SET-3, zod range-validated; SRS timer knobs removed per ADR-0010)
  readonly semanticMatchDistance: number;         // default: 1.4, range [0.1, 2.0]
  readonly developerMode: boolean;                // default false
  readonly llmRefinement: boolean; // default false
  readonly showPipelineInspector: boolean;        // default false, also requires developerMode
  readonly rewriteMaxCandidates: number;          // integer 20–200, default 100
  readonly rewriteMinSimilarity: number | null;  // integer percent 0–100, null disables (default)
  readonly practiceUsageCount: number;            // default: 0, integer >= 0 (PRAC-1)
  // Custom Prompt Overrides & Shortcuts (SET-4, SET-5, ADR-0005)
  readonly customPrompts: Partial<Record<PromptId, string>>;
  readonly customShortcuts: Record<ShortcutId, string>;
};
```

---

## 3. LLM Gateway & Structured Prompt Contracts (`src/main/boundary/llm-gateway/`, `prompts/**`)

### 3.1 Gateway Entry Signature (`ADR-0002`, `ADR-0005`, `ADR-0008`, `GUARDRAILS.md` W3)

```ts
export async function callStructured<T>(
  promptId: PromptId,
  input: Record<string, unknown>,
  schema: z.ZodType<T>,
  config: LlmGatewayConfig,
  imageUrl?: string
): Promise<Result<{ readonly data: T; readonly attempts: 1 | 2; readonly tokensUsed: number; readonly isCustomPrompt: boolean }, DomainError>>;
```

Revision additionally checks the normalized sentence against the last ten exercise fingerprints for that card. A repeat uses the same single repair turn as a schema error (ADR-0023).

Daily Words accepts an empty prompt only with a managed image filename. The main process loads validated bytes as a data URL and includes the image in the user message, including during schema repair (ADR-0014).

**Gateway invariants:**
1. Resolves prompt template from `settings.customPrompts[promptId]` if non-empty (`isCustomPrompt = true`), otherwise reads locked `prompts/${promptId}.txt` (`isCustomPrompt = false`).
2. Interpolates `input` fields, sends `POST ${aiUrl}/chat/completions` (`temperature: 0`, `response_format: { type: 'json_object' }`).
3. Parses output with `JSON.parse` and `schema.safeParse`. On failure, sends **1** repair turn including `zodError.message`. If attempt 2 fails, returns `err({ code: 'LLM_SCHEMA_INVALID', promptId, attempts: 2, validationError, isCustomPrompt })`.
4. `JSON.parse` is banned outside `llm-gateway`, `db`, and `fs-archive`. Alias-chain property guessing (`c.term || c.word || ...`) is impossible because callers receive `T` directly.
5. For `generate-revision-exercise` (60 seconds per request) and `rewrite-pass-a` / `rewrite-pass-b` (180 seconds each), `LLM_UNREACHABLE` includes the prompt ID in `stage` and a `failure` category (`timeout`, `network`, `auth`, `quota`, `rate_limit`, `provider` or `response_format`). HTTP 429 indicates a rate limit unless the provider explicitly reports exhausted quota. Malformed HTTP success envelopes use `response_format`. Invalid content that still fails after repair keeps `LLM_SCHEMA_INVALID`.

### 3.2 Prompt Registry & Fixed `zod` Response Schemas (`SET-4`, `RW-10..25`, `ADR-0007`)

| `PromptId` (`prompts/<id>.txt`) | Input Payload | Fixed `zod` Response Schema (`T`) |
|---|---|---|
| `generate-expression` (`NEW-2`, `F-030`) | `{ expression: string; context?: string }` | `z.object({ definition: z.string().min(1), nuance: z.string().optional() })` |
| `generate-daily-word` (`DW-1`, `F-031`) | `{ promptZh: string; context?: string }` | `z.object({ candidates: z.array(z.object({ expression: z.string().min(1), nuance: z.string().min(1) })).min(1).max(4) })` |
| `generate-glossary` (`GLOS-1`, `F-033`) | `{ term: string; context?: string; existingDomains: string[]; existingTaxonomy: string }` | `z.object({ termCn: z.string().min(1), termEn: z.string().min(1), defCn: z.string().min(1), defEn: z.string().min(1), suggestedTags: z.array(z.object({ domain: z.string().trim().min(1), field: z.string().trim().min(1) })) })` |
| `generate-ready-version` (`RV-2`, `F-036`) | `{ text: string }` | `z.object({ sourceZh: z.string().min(1), translationsEn: z.array(z.string().min(1)).min(1).max(3), syntacticCategory: z.enum(['Noun Phrase', 'Verb Phrase', 'Adjective Phrase', 'Sentence']) })` |
| `generate-revision-exercise` (`REV-5`, `F-018`) | `{ expression: string; meaning: string; corpus?: string }` | `z.object({ sentenceWithBlank: z.string().includes('___'), answer: z.string().trim().min(1), promptZh: z.string().trim().min(1) })` |
| `practice-essentials` (`PRAC-2`, `F-022`) | `{ draft: string }` | `{ correctedText: string; issues: Array<{ category: "Tense Control" \| "Reference Chain / Articles" \| "Collocation"; original: string; anchor: string; occurrence: number; explanation: string }> }`. Use one-based exact occurrences in correctedText. Deletions include surrounding words (ADR-0017). |
| `practice-ai-version` (`PRAC-3`, `F-025`) | `{ draft: string }` | `z.object({ rewrittenText: z.string().min(1), keyImprovements: z.array(z.object({ original: z.string().min(1), improved: z.string().min(1), reason: z.string().min(1) })) })` |
| `rewrite-pass-a` (`RW-10..12`, `ADR-0002`, `ADR-0007`) | `{ draft: string }` | `z.object({ corrections: z.array(z.object({ span: z.string().min(1), replacement: z.string().min(1), explanation: z.string().min(1) })), intents: z.array(z.object({ span: z.string().min(1), plainMeaning: z.string().min(1), synonyms: z.array(z.string().min(1)).min(1).max(6) })) })` |
| `refine-draft-matches` | `{ text: string; candidates: { id: number; expression: string; meaning: string }[] }` | `{ ids: number[] }` ordered unique subset of candidate IDs (0–6) |
| `rewrite-pass-b` (`RW-20..25`, `ADR-0002`, `ADR-0011`) | `{ correctedDraft: string; candidates: ReadonlyArray<{ id: number; kind: 'useful_expression'; expression: string; meaning: string; suggestedFor: string }> }` | `z.object({ edits: z.array(z.object({ span: z.string().min(1), replacement: z.string().min(1), cardId: z.number().int().positive(), explanation: z.string().min(1) })) })` |

---

## 4. IPC Channel Contracts (`src/shared/contracts/ipc.ts`, `window.wordieApi`)

Every `ipcRenderer.invoke` channel returns `Promise<Result<Res, DomainError>>` (`ADR-0008`). Legacy channels `ai-rewrite-practice` (`F-024`), `open-win` (`F-052`), and `get-card-entity` / `get-card-entities` (`F-008`) are removed.

### 4.1 Card Bank, Library & Search Channels (`BANK`, `LIB`, `SRCH`, `NEW`)

| Channel | Request (`Req`) | Response (`Res` inside `Result<Res>`) | Spec / Feature IDs |
|---|---|---|---|
| `get-cards` | `{ kind?: CardKind; state?: SrsState; tag?: TaxonomyTag }` | `readonly CardEntity[]` | `LIB-1..2`, `F-001..002`, `F-008` |
| `query-library-cards` | `LibraryQueryInput` (`query`, `dueOnly`, `kind`, `state`, `domain`, `field`, `style`, `syntacticCategory`, `withImageOnly`, `sort`, `offset`, `limit`) | `{ items: readonly CardEntity[]; totalFiltered: number; hasMore: boolean; stageCounts: Record<SrsState, number> }` | `LIB-1..2`, `SRCH-2` |
| `get-card` | `{ id: number }` | `CardEntity` | `LIB-4`, `REV-1`, `F-006`, `F-019` |
| `create-card` | `CreateCardInput` | `CardEntity` | `BANK-1..3`, `NEW-1..2`, `F-030..035` |
| `update-card` | `UpdateCardInput` | `CardEntity` | `LIB-5`, `REV-4`, `F-007`, `F-017` |
| `delete-cards` | `{ ids: readonly [number, ...number[]] }` | `{ deletedCount: number }` | `LIB-3`, `SRCH-3`, `F-003`, `F-005`, `F-011` |
| `reset-cards-progress` | `{ ids: readonly [number, ...number[]] }` | `{ resetCount: number }` | `LIB-3`, `SRCH-3`, `F-004`, `F-005`, `F-011` |
| `search-cards` | `{ query: string; limit?: number }` | `readonly CardEntity[]` | `SRCH-1..2`, `F-009..010` |
| `find-similar-cards` | `{ text: string; limit?: number; excludeId?: number }` | `ReadonlyArray<{ card: CardEntity; similarity: number }>` | `LIB-4`, `NEW-3`, `F-006`, `F-037` |
| `match-draft` | `{ kind: CardKind; terms: readonly string[]; text: string; semantic: boolean }` | `ReadonlyArray<{ card: CardEntity; exact: boolean; similarity: number \| null }>` | NEW-3, text results survive semantic failure (`semantic_matches_unavailable`) |
| `refine-draft-matches` | `{ text: string; ids: readonly number[] }` | `readonly number[]` | NEW-3, on `refinement_unavailable` preserve original IDs |
| `get-random-cards` | `{ limit: number; kind?: CardKind }` | `readonly CardEntity[]` | Retained for compatibility |
| `increment-card-counter` | `{ id: number; counter: 'encounterCount' \| 'useCount' \| 'manualReviewCount' }` | `CardEntity` | `NEW-4`, `LIB-4`, `RW-25`, `F-038` (manual increments only) |
| `upload-local-image` | `{ sourcePath: string }` | `{ imageFilename: string }` | `DW-2`, `F-032` |
| `download-image` | `{ url: string }` | `{ imageFilename: string }` | `DW-2`, `F-032` |

### 4.2 Revision & Statistics Channels (`REV`, `APP-2`, `NEW-1`)

| Channel | Request (`Req`) | Response (`Res` inside `Result<Res>`) | Spec / Feature IDs |
|---|---|---|---|
| `get-due-cards` | `{ limit?: number }` | `readonly CardEntity[]` | `REV-1`, `F-012` |
| `review-card` | `{ id: number; rating: ReviewRating }` | `{ card: CardEntity; reviewLogId: number; rating: ReviewRating; requeueInSession: boolean }` | `REV-2`, `ADR-0010`, `F-013..014`, `F-019` |
| `undo-review` | `{ reviewLogId: number }` | `CardEntity` | `REV-3`, `F-015` |
| `sync-revision-prefetch` | `{ upcomingCardIds: readonly number[]; activeCardId?: number; resumePaused?: boolean; retryFailed?: boolean }` | `RevisionPrefetchSnapshot` | `REV-5`, `ADR-0010` |
| `get-dashboard-stats` | `void` | `{ dueCount: number; reviewedTodayCount: number; retentionRate: number &#124; null; nextDueAt: string &#124; null; totalCards: number; byKind: Record<CardKind, { total: number; due: number; reviewedToday: number }> }` | `APP-2`, `NEW-1`, `REV-1`, `F-012`, `F-029`, `F-048` |

### 4.3 AI Synthesis & Practice → Rewrite Channels (`NEW-2`, `DW-1`, `GLOS-1`, `RV-2`, `REV-5`, `RW`, `PRAC`)

| Channel | Request (`Req`) | Response (`Res` inside `Result<Res>`) | Spec / Feature IDs |
|---|---|---|---|
| `generate-expression` | `{ expression: string; context?: string }` | Schema of `generate-expression` (§3.2) | `NEW-2`, `F-030` |
| `generate-daily-word` | `{ promptZh: string; imageFilename?: string; context?: string }` | Schema of `generate-daily-word` (§3.2) | `DW-1`, `F-031` |
| `generate-glossary` | `{ term: string; context?: string }` | Schema of `generate-glossary` (§3.2) | `GLOS-1`, `F-033` |
| `generate-ready-version` | `{ text: string }` | Schema of `generate-ready-version` (§3.2) | `RV-2`, `F-036` |
| `generate-revision-cloze` | `{ cardId: number; forceRegenerate?: boolean }` | `RevisionCloze` (§3.2 output plus source metadata) | `REV-5`, `ADR-0010`, `F-018` |
| `practice-essentials` | `{ draft: string }` | Schema of `practice-essentials` (§3.2) | `PRAC-2`, `F-022` |
| `practice-ai-version` | `{ draft: string }` | Schema of `practice-ai-version` (§3.2) | `PRAC-3`, `F-025` |
| `practice-rewrite` | `{ draft: string }` | `PracticeRewriteResponse` (below) | `RW-1..25`, `F-023`, `F-028` |
| `probe-rewrite-card` | `ProbeRewriteCardRequest` (`{ query, correctedDraft, validIntents, rawPassBEdits, limits?: RewriteLimits }`) | `ProbeRewriteCardResponse` (rank, score, overlap diagnostics and outcome including below_similarity_floor within Useful Expressions only) | `RW-25` |

```ts
export type CorrectionEdit = {
  readonly kind: 'correction';
  readonly span: string;
  readonly start: number;
  readonly end: number;
  readonly replacement: string;
  readonly explanation: string;
};

export type VocabularyEdit = {
  readonly kind: 'vocabulary';
  readonly span: string;                // Exact substring in correctedDraft (RW-21a)
  readonly start: number;
  readonly end: number;
  readonly replacement: string;         // Non-no-op, shares >= 1 content lemma with card.expression (RW-21b, RW-21c)
  readonly cardId: number;              // Verified in candidate set & RW-22 zero-overlap with span
  readonly explanation: string;
};

export type PracticeRewriteResponse = {
  readonly originalDraft: string;
  readonly correctedDraft: string;
  readonly corrections: readonly CorrectionEdit[];
  readonly vocabularyEdits: readonly VocabularyEdit[];
  readonly emptyReason?: 'no_matching_cards_in_bank'; // Set when vocabularyEdits.length === 0 (RW-23)
  readonly diagnostics: {
    readonly candidateCount: number;
    readonly rejectedByValidator: {
      readonly rw21aSpanMissing: number;
      readonly rw21bNoOp: number;
      readonly rw21cCardMismatch: number;
      readonly rw22AlreadyUsed: number;
      readonly overlappingSpan: number;
    };
  };
  readonly trace?: RewritePipelineTrace; // Useful Expressions only. retrieval.limits records rewriteMaxCandidates and rewriteMinSimilarity. Q3 caps at 20.
};
```

### 4.4 Taxonomy, Settings, Backup & Shell Channels (`SET`, `DATA`, `APP`)

| Channel | Request (`Req`) | Response (`Res` inside `Result<Res>`) | Spec / Feature IDs |
|---|---|---|---|
| `get-settings` | `void` | `{ settings: AppSettings; defaultPrompts: Record<PromptId, string>; defaultShortcuts: Record<ShortcutId, string> }` | `SET-1..5`, `F-039..045` |
| `save-settings` | `Partial<AppSettings>` | `AppSettings` | `SET-1..5`, `F-039..045` |
| `validate-sketch-engine` | `{ url: string; apiKey: string }` | `{ checkedAt: string }` | `SET-2`, `F-041` |
| `validate-ai-api` | `{ url: string; apiKey: string; model: string }` | `{ model: string; latencyMs: number }` | `SET-2`, `F-042` |
| `check-ai-balance` | `{ url: string; apiKey: string }` | `{ remaining: number }` in site units, scoped by provider to account or key. New API unlimited keys and unsupported billing data return an error. | `SET-2` |
| `list-ai-models` | `{ url: string; apiKey: string }` | `{ models: readonly string[] }` | `SET-2`, `F-042` |
| `get-taxonomy-counts` | `void` | `ReadonlyArray<{ domain: string; field: string; sortOrder: number; cardCount: number }>` | `GLOS-2`, `SET-6`, `F-034`, `F-046` |
| `upsert-taxonomy-field` | `{ domain: string; field: string; sortOrder?: number }` | `{ domain: string; field: string }` | `GLOS-2`, `SET-6`, `F-034`, `F-046` |
| `delete-taxonomy-field` | `{ domain: string; field?: string }` | `{ deletedCount: number }` | `SET-6`, `F-046` |
| `reorder-taxonomy-fields` | `{ items: ReadonlyArray<{ domain: string; field: string; sortOrder: number }> }` | `{ updatedCount: number }` | `SET-6`, `F-046` |
| `migrate-glossary-domain` | `{ fromDomain: string; toDomain: string }` | `{ updatedCards: number }` | `SET-6`, `F-046` |
| `migrate-glossary-field` | `{ domain: string; fromField: string; toField: string; targetDomain?: string }` | `{ updatedCards: number }` | `SET-6`, `F-046` |
| `get-orphaned-glossary-tags` | `void` | `ReadonlyArray<TaxonomyTag & { cardCount: number }>` | `SET-6`, `F-046` |
| `batch-migrate-glossary-tags`| `{ mappings: ReadonlyArray<{ from: TaxonomyTag; to: TaxonomyTag \| null }> }` | `{ updatedCards: number }` | `SET-6`, `F-046` |
| `restore-default-taxonomy` | `void` | `{ addedCount: number }` | `GLOS-2`, `SET-6`, `F-034`, `F-046` |
| `export-data` | `{ destinationPath?: string }` | `{ archivePath: string; cardCount: number; imageCount: number }` | `DATA-1`, `F-053` |
| `import-data` | `{ archivePath: string }` | `{ cardCount: number; tagCount: number; reviewLogCount: number; imageCount: number }` | `DATA-1`, `F-054` |
| `clear-data` | `{ confirm: true }` | `{ cleared: true }` | `DATA-1`, `F-055` |
| `open-logs` | `void` | `{ opened: true }` | `APP-6` Opens only the profile logs folder. Failures return `FS_ARCHIVE_ERROR`. |
| `get-app-info` | `void` | `AppInfo` | `APP-4`, `APP-6` Returns app version, packaged flag, platform/arch, Electron/Chrome/Node versions, DB schema version, embedder model ID, and sanitized log folder summary. |
| `window-control` | `{ action: 'minimize' \| 'toggle-maximize' \| 'close' \| 'is-maximized' }` | `{ isMaximized: boolean }` | `APP-1`, `F-047` |
| `updater-control` | `{ action: 'get-version' \| 'check' \| 'start-download' \| 'cancel-download' \| 'quit-and-install' }` | `{ version: string; updateAvailable?: boolean }` | `APP-4`, `F-050` |
| `ping` | `void` | `'pong'` | `APP-5`, `F-051` |

For `generate-glossary`, glossary card creation and updates, and `upsert-taxonomy-field`, trimmed tags resolve to the exact stored pair first, then a unique case-insensitive pair. For new fields the same rule applies to the domain. Ambiguity returns `CONFLICT_ERROR` with reason `ambiguous_taxonomy_case`. Resolved tags use stored spelling and are deduplicated in input order. A case variant of an existing pair preserves its sort position on upsert. Explicit migrations use exact names.

**Main $\rightarrow$ Renderer Push Events (`window.wordieApi.onWindowMaximized` / `onUpdaterEvent` / `onRevisionClozeEvent`):**
- `window-maximized`: `{ isMaximized: boolean }` (`APP-1`, `F-047`).
- `updater-event`: `{ type: 'update-available' \| 'download-progress' \| 'update-downloaded' \| 'update-error'; version?: string; percent?: number; error?: DomainError }` (`APP-4`, `F-050`).
- `revision-cloze-event` carries `RevisionClozeEvent` (REV-5, ADR-0024). `entry-removed` invalidates only the matching epoch.
- `sync-revision-prefetch` accepts `retryFailed` to requeue retryable failures in the submitted queue. Dispatch still honors the lookahead window. A paused queue requires `resumePaused` for manual recovery. Resume cannot bypass Retry-After. Concurrent requests for the same card and epoch share one job.
- For corpus errors, `EXTERNAL_API_ERROR` preserves optional `statusCode`, `timedOut`, `retryAfterMs` and `sketchReason` (SketchFallback). A zero-match result has reason `sketch_no_match` and stays available for individual retry. An enabled fallback retains the reason in the exercise source and Result.degraded.

```ts
export type ReviewRating = 'forgot' | 'hard' | 'good' | 'easy';
export type RevisionCloze = PromptOutputMap['generate-revision-exercise'] & {
  source?: { excerpts: number; fallback?: SketchFallback };
};
type SketchFallback = 'sketch_unconfigured' | 'sketch_no_match' | 'sketch_quota'
  | 'sketch_timeout' | 'sketch_unavailable' | 'sketch_custom_prompt';
type RevisionClozeEntry =
  | Readonly<{ cardId: number; epoch: number; status: 'pending' }>
  | Readonly<{ cardId: number; epoch: number; status: 'ready'; cloze: RevisionCloze }>
  | Readonly<{ cardId: number; epoch: number; status: 'failed'; error: DomainError }>;
export type RevisionPrefetchSnapshot = Readonly<{ entries: readonly RevisionClozeEntry[]; circuitPaused: boolean; pauseError?: DomainError }>;
export type RevisionClozeEvent =
  | Readonly<{ type: 'entry-updated'; entry: RevisionClozeEntry }>
  | Readonly<{ type: 'entry-removed'; cardId: number; epoch: number }>
  | Readonly<{ type: 'circuit-paused'; error: DomainError }>
  | Readonly<{ type: 'circuit-resumed' }>;
```
