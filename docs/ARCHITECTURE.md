# Wordie v3 System Architecture

Status: **Accepted (`S-201`).** Governs module boundaries, dependency rules (`dependency-cruiser`), boundary allowlists (`GUARDRAILS.md` W1–W4, W14), and data flows across Phases 3–7.

The main process installs a filtered file sink for shared loggers before database startup. IPC dispatch times each request and records failures during validation and handler execution. The Revision scheduler records prefetch failures, circuit transitions and per-lookup timing, queue wait, concurrency, sampling, selected count and cooldown. These events exclude card IDs, expressions, excerpts and URLs. The gateway records individual generation attempts with sanitized stage, timing and failure metadata. The filesystem adapter owns rotation in `userData/logs`. The renderer can request opening that fixed directory via IPC (ADR-0021).

## 1. Architectural Principles & Process Topology

Wordie v3 is an offline-first, single-user Electron desktop application (`ADR-0003`) split strictly across three runtime contexts:

1. **Shared Contracts & Pure Domain (`src/shared/`, `src/domain/`, `src/text/lang/`):** Zero I/O, zero Electron/Node/DOM imports. Contains immutable domain types, IPC/gateway contract schemas (`zod`), pure spaced-repetition math, edit-list span validation/application, and language-pair tokenization/lemmatization.
2. **Main Process (`src/main/`):** Owns all side effects—SQLite (`better-sqlite3` + Kysely, `ADR-0003`), local ONNX embedding (`@huggingface/transformers`, `M1`, `ADR-0007`), OpenAI-compatible LLM HTTP calls (`callStructured`), Sketch Engine concordance lookup and verification, local image storage (`images/`), self-contained backup archives (`ADR-0005`), and app updater.
3. **Preload Bridge (`src/preload/`) & Renderer UI (`src/renderer/`):** Context-isolated Electron preload exposing a typed `window.wordieApi` bridge (`contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`), consumed by React components and view hooks. The renderer never imports `src/main/**`, `better-sqlite3`, or `@huggingface/transformers`, and never calls `fetch` directly.

```mermaid
flowchart LR
    subgraph Renderer["Renderer (src/renderer)"]
        UI["Pages & Components"] --> Client["boundary/ipc-client"]
    end
    subgraph Preload["Preload (src/preload)"]
        Bridge["contextBridge (wordieApi)"]
    end
    subgraph Main["Main Process (src/main)"]
        IPC["boundary/ipc-handlers"] --> Svc["services/*"]
        Svc --> Dom["domain/* & text/lang/*"]
        Svc --> DB["boundary/db (SQLite + FTS5 + BLOBs)"]
        Svc --> LLM["boundary/llm-gateway (callStructured)"]
        Svc --> Emb["boundary/embedder (M1 ONNX q8)"]
        Svc --> FS["boundary/fs-archive & boundary/http-sketch"]
    end
    Client <--> Bridge <--> IPC
```

---

## 2. Directory Layout & Module Ownership (`SPEC.md` Coverage)

Every file is capped at `≤ 300` lines (`≤ 250` for UI components) and `≤ 60` lines per function (`GUARDRAILS.md` §8).

| Path | Layer | Responsibilities & `SPEC.md` Requirement IDs |
|---|---|---|
| `src/shared/contracts/**` | Contracts (locked) | `zod` schemas and TypeScript types for Card entities (`BANK-1..3`), IPC requests/responses, settings (`SET-1..5`), backup manifest (`DATA-1`), and `Result<T, DomainError>` (`S-202`, `S-204`). |
| `src/shared/logger/` | Shared infra | Structured logger; the **only** module permitted to call `console.*` (`GUARDRAILS.md` W2). |
| `src/text/lang/**` | Language extension | Language-pack interface + `en` and `zh` implementations (`ADR-0003`). The **only** folder permitted to use language-detection or character-script regexes (`GUARDRAILS.md` W4). |
| `src/domain/cards/` | Pure domain | Card structural invariants, C3 embedding text builder (`${expr} — ${gloss}`, `ADR-0007`), and counter rules (`BANK-1..3`, `DW-1`, `GLOS-1..2`, `RV-1`, `NEW-4`). |
| `src/domain/srs/` | Pure domain | Standard Anki SM-2 4-rating scheduler (`REV-2`, `ADR-0010`), 03:00 logical day cutoff, deterministic fuzz, session queue & cloze prefetch lookahead state, undo state restoration (`REV-3`), and reset-to-New (`LIB-3`, `SRCH-3`). |
| `src/domain/rewrite/` | Pure domain | Deterministic Pass A / Pass B edit-list validator (`RW-10..12`, `RW-20..23`), `RW-21a..c` + any-overlap `RW-22` filter (`ADR-0007`), non-overlapping span resolver, and Useful Expressions retrieval (up to 20 initial dense picks, synonym matches and dense backfill under a configurable cap and optional minimum cosine, `ADR-0012`). |
| `src/domain/search/` | Pure domain | Structured search query parser (`is:due`, `tag:<field>`, `type:<kind>`, `SRCH-2`, `LIB-2`) and cosine similarity top-$K$ ranker (`NEW-3`, `LIB-4`). |
| `src/main/boundary/ipc-handlers/` | Main boundary | Registers `ipcMain.handle` channels, parses incoming payloads with `zod`, invokes main services, and returns `Result<T, DomainError>` (`APP-1`, `APP-5`). |
| `src/main/boundary/llm-gateway/` | Main boundary | On request, New API billing reads `dashboard/billing/subscription` and `dashboard/billing/usage` under the configured base URL and computes `hard_limit_usd - total_usage / 100` in site units. Daily Words can attach a validated image to the original user turn (ADR-0014). Single LLM entry point `callStructured(promptId, input, zodSchema)`: resolves built-in or user-overridden prompt (`SET-4`), calls OpenAI-compatible `/chat/completions`, parses JSON (`W3`), runs at most 1 schema-repair retry with the validation error, and returns typed `Result` (`ADR-0002`, `ADR-0005`, `RW-24`). |
| `src/main/boundary/embedder/` | Main boundary | Loads `Xenova/paraphrase-multilingual-MiniLM-L12-v2` (`q8`, mean pool, L2 norm, `ADR-0007`), serializes/deserializes `384`-d `Float32Array` $\leftrightarrow$ `1,536`-byte SQLite `BLOB`. |
| `src/main/boundary/db/` | Main boundary | `better-sqlite3` + Kysely connection, numbered SQL migrations (`db_meta.data_version`), atomic transaction runner, and `zod`-validated row mappers (`BANK-1..2`). |
| `src/main/boundary/fs-archive/` | Main boundary | Local image validation/copy (`DW-2`), self-contained backup archive pack/unpack bundling SQLite rows + `images/*` (`DATA-1`, `ADR-0005`). |
| `src/main/boundary/http-sketch/` | Main boundary | Sketch Engine corpus access and response validation (`SET-2`, `F-041`) and remote image download (`DW-2`, `F-032`). |
| `src/main/boundary/updater/` | Main boundary | `electron-updater` wrapper for check, download, cancel, and quit-and-install (`APP-4`). |
| `src/main/services/` | Main services | Orchestrates domain logic + boundaries: `card-service` (`BANK`, `LIB`, `NEW`, `DW`, `GLOS`, `RV`), `search-service` (`SRCH-1..3`, `NEW-3`, `LIB-4`), `revision-service` (`REV-1..6`), `rewrite-service` (`RW-1..25`, `PRAC-1..3`), `taxonomy-service` (`GLOS-2`, `SET-6`), `settings-service` (`SET-1..5`), `backup-service` (`DATA-1`). |
| `src/preload/` | Preload | Thin `contextBridge.exposeInMainWorld('wordieApi', ...)` wrapper mapping typed channel methods to `ipcRenderer.invoke`. |
| `src/renderer/boundary/ipc-client/` | Renderer boundary | Typed client calling `window.wordieApi` and unwrapping `Result<T, DomainError>` for UI state. |
| `src/renderer/pages/` | Renderer UI | `SplashScreen` (`APP-2`), `Dashboard` & `Sidebar` (`APP-3`), `NewCardsPage` (`NEW-1..4`, `DW`, `GLOS`, `RV`), `LibraryPage` (`LIB-1..5`), `SearchResultsPage` (`SRCH-1..3`), `RevisionPage` (`REV-1..6`), `PracticePage` (`RW-25`, `PRAC-1..4`). |
| `src/renderer/components/` | Renderer UI | Reusable modals and controls (`CardPreviewModal` `LIB-4`/`RW-25`, `NewCardModal` `PRAC-4`, `SettingsModal` `SET-1..6`/`DATA-1`, `ConfirmDialog` `LIB-3`, `FuzzyMatchList` `NEW-3..4`, `GlossaryTaxonomySelector` `GLOS-2`). |

---

## 3. Locked Boundary Allowlist & Guardrail Enforcement (`W1`–`W4`, `W14`)

Per `GUARDRAILS.md`, untrusted data enters **only** through boundary modules. In Phase 3, `governance/boundary-allowlist.json` locks the exact glob list below:

- **Sanctioned Boundary Paths (`**/boundary/**`):**
  - `src/main/boundary/ipc-handlers/**`
  - `src/main/boundary/llm-gateway/**`
  - `src/main/boundary/embedder/**`
  - `src/main/boundary/db/**`
  - `src/main/boundary/fs-archive/**`
  - `src/main/boundary/http-sketch/**`
  - `src/main/boundary/updater/**`
  - `src/renderer/boundary/ipc-client/**`
- **Rules enforced outside `**/boundary/**`:**
  1. **No `try / catch` returning default values (`W2`):** Services and domain modules never swallow errors; they propagate `Result<T, DomainError>`.
  2. **No `JSON.parse` (`W3`):** Permitted only inside `src/main/boundary/llm-gateway/**`, `src/main/boundary/db/**`, and `src/main/boundary/fs-archive/**`.
  3. **No defensive `|| []`, `|| ''`, or redundant null/typeof checks (`W1`):** Boundary `zod` schemas parse raw SQLite rows, IPC payloads, and LLM JSON into strict domain types before passing them inward.
  4. **No language-sniffing regexes (`W4`):** Character-range regexes (`/[a-zA-Z]/`, `\p{Script=Han}`) are banned outside `src/text/lang/**`.

---

## 4. Layer Dependency Rules (`dependency-cruiser`)

Imports must flow strictly downward (`GUARDRAILS.md` W10). Any cycle or forbidden cross-layer import fails CI:

| Source Layer | May Import From | Forbidden Imports |
|---|---|---|
| `src/shared/**` | `zod` | `src/domain/**`, `src/text/**`, `src/main/**`, `src/preload/**`, `src/renderer/**`, `electron`, `node:*` |
| `src/text/lang/**` | `src/shared/**` | `src/domain/**`, `src/main/**`, `src/preload/**`, `src/renderer/**` |
| `src/domain/**` | `src/shared/**`, `src/text/lang/**` | `src/main/**`, `src/preload/**`, `src/renderer/**`, `electron`, `node:*`, `better-sqlite3`, `@huggingface/transformers` |
| `src/main/services/**` | `src/shared/**`, `src/text/lang/**`, `src/domain/**`, `src/main/boundary/**` | `src/preload/**`, `src/renderer/**`, `better-sqlite3` (must go through `boundary/db`), `fetch` (must go through `boundary/llm-gateway` or `boundary/http-sketch`) |
| `src/main/boundary/**` | `src/shared/**`, `src/text/lang/**`, `src/domain/**`, external I/O packages (`better-sqlite3`, `kysely`, `@huggingface/transformers`, `electron`) | `src/main/services/**` (except `ipc-handlers` which calls `services`), `src/renderer/**` |
| `src/preload/**` | `src/shared/contracts/**`, `electron` | `src/domain/**`, `src/main/**`, `src/renderer/**` |
| `src/renderer/**` | `src/shared/contracts/**`, `src/domain/**` (pure helpers only), `react` | `src/main/**`, `src/preload/**`, `electron`, `node:*`, `better-sqlite3`, `@huggingface/transformers`, `globalThis.fetch` |

---

## 5. Sanctioned Extension Point: Language Packs (`ADR-0003`, `W12`)

Per `ADR-0003` and `GUARDRAILS.md` W12, **only one extension interface exists in the codebase**: `LanguagePack` in `src/text/lang/types.ts`. No other factory, plugin, or generic repository abstraction is permitted without an ADR.

- `LanguagePack` provides:
  - `code`: `'en' | 'zh'` (extensible to `'fr'`).
  - `contentLemmas(text: string): ReadonlySet<string>` — deterministic content-word lemmatizer (`STOP_WORDS`, irregular lemma map, suffix rules ported from `scripts/generate_rewrite_eval.py`, used for `RW-21c` and `RW-22`).
  - `ftsTokens(text: string): string[]` — segments CJK into unigrams and normalizes Latin diacritics so SQLite FTS5 indexes both scripts cleanly (`SRCH-2`, `ADR-0003`).
  - `splitSentences(text: string): Array<{ text: string; start: number; end: number }>` — deterministic sentence/window chunker for the `Q3` degraded fallback (`ADR-0007`).

---

## 6. Key End-to-End Data Flows

### 6.1 Card Creation & Atomic Embedding (`BANK-1..3`, `NEW-1..4`, `DW-1..2`, `GLOS-1..2`, `RV-1..2`)
1. **Optional AI Assist:** Renderer calls `generate-expression` / `generate-daily-word` / `generate-glossary` / `generate-ready-version` $\rightarrow$ `ipc-handlers` $\rightarrow$ `card-service` $\rightarrow$ `llm-gateway.callStructured(promptId, input, schema)`. If the LLM is unreachable, the UI surfaces the typed error and allows manual entry (`NEW-2`).
2. **Save & Embed:** On `Ctrl+Enter` (`card.submit`), `card-service` validates the card via `domain/cards`, builds the `C3` string (`${expression} — ${meaning}` for all four card kinds, `ADR-0007`), computes the `384`-d `Float32` vector via `boundary/embedder`, and writes the card row, `card_tags` rows, FTS5 index entry, and `1,536`-byte embedding `BLOB` inside **one SQLite transaction** (`boundary/db`, `ADR-0003`).

### 6.2 Live Similarity & Global Search (`NEW-3`, `LIB-2`, `LIB-4`, `SRCH-1..3`)
- **Draft matches (NEW-3, ADR-0015)** use SQLite equality and FTS5 during typing. After generation the main process merges local M1 cosine matches with text results. Only opt-in refinement sends draft text and non-exact candidate expressions and meanings to the configured model. The renderer ignores replies for superseded drafts. Library similarity stays local (LIB-4).
- **Global & Full Search (`SRCH-1..2`, `LIB-2`):** `domain/search` parses filter tokens (`is:due`, `tag:<field>`, `type:<kind>`) and passes remaining text tokens (segmented via `LanguagePack.ftsTokens`) to SQLite FTS5 (`boundary/db`).
- **Library browsing (`LIB-1..2`):** The grid and table request sorted pages via `query-library-cards` and render a window of rows around the viewport. SQLite applies filters, counts matches by review stage, and fetches the requested page without loading embedding vectors.

### 6.3 Spaced-Repetition Review Session (`REV-1..6`, `ADR-0010`)

The dashboard reads one SQLite aggregate over card metadata and the indexed local day of logs (ADR-0013). Retention is a fraction in [0, 1] or null before any grades. The renderer refreshes after mutations, at the next non-pending due timestamp if present, and at local 03:00. Normal queue progress starts with today's completed cards.

1. `revision-service.getDueCards()` loads due cards and today's pending retries (`REV-1`); entering Revision or updating queue order invokes `sync-revision-prefetch`. The scheduler selects the active expression and the next K expressions before filtering cached entries (ADR-0018). The main process coalesces direct requests and background prefetch by card and epoch. A shared Sketch schedule admits one background lookup and one priority lookup for the active front. The model stage has its own concurrency setting. Single-attempt lookups share backoff and pause independently of the model circuit (ADR-0024). Revision sends cache and circuit changes over `revision-cloze-event`. Both paths require Sketch evidence by default and support explicit AI-only fallback (ADR-0019). Only the expression goes to the corpus provider. Excerpts stay out of persistent storage and IPC (ADR-0016). Unlimited lookahead selects every remaining eligible expression. The local `cloze_history` table retains up to 30 corpus fingerprints and 10 exercise fingerprints per card across restarts. It cascades on card deletion and stays out of backup archives (ADR-0023).
2. On explicit 4-button rating (`Space` flip/`Good`, `F` `Forgot`, `H` `Hard`, `E` `Easy`), `domain/srs` computes the new `(state, repetitions, intervalDays, easeFactor, lapses, nextReviewDate, requeueInSession)` via standard Anki SM-2 (`REV-2`), `boundary/db` atomically updates `cards` and inserts a `review_logs` row containing `previousState`, and `revision-service` increments the card's cloze `epoch` after grading so revisiting it starts a new exercise.
3. On `Ctrl+Z` (`undo`), `revision-service` reads the latest session `review_logs` row, restores `previousState` on the card, and deletes the log entry in one transaction (`REV-3`).

### 6.4 Practice → Rewrite Pipeline (`RW-1..25`, `ADR-0002`, `ADR-0007`)

The companion modes use single structured prompts independent of vocabulary retrieval. Essentials links exact corrected-text anchors to grouped notes in the renderer (ADR-0017). AI Version keeps its existing output shape. All three modes copy plain text independently of annotations.

```mermaid
sequenceDiagram
    participant UI as PracticePage
    participant Svc as rewrite-service
    participant GW as boundary/llm-gateway
    participant Emb as boundary/embedder (M1)
    participant DB as boundary/db (SQLite)
    participant Dom as domain/rewrite

    UI->>Svc: practiceRewrite(draft)
    Svc->>GW: 1. callStructured('rewrite-pass-a', draft, PassASchema)
    GW-->>Svc: { corrections: CorrectionEdit[], intents: ReplaceableIntent[] }
    Svc->>Dom: applyCorrections(draft, corrections) -> correctedDraft + validIntents
    Svc->>DB: listCardEmbeddings(db, 'useful_expression')
    break No Useful Expressions
        Svc-->>UI: Return corrections and no vocabulary edits
    end
    alt validIntents.length > 0 (Primary Path)
        Svc->>Emb: embedBatch(validIntents.map(i => i.plainMeaning))
        Svc->>Dom: evaluateRetrieval(p2_union_synonyms, cards, queries) -> qualifying candidates up to configured limit
    else validIntents.length === 0 (Declared Degraded Fallback)
        Svc->>Emb: embedBatch(Q3 sentences + 4/6/8/10-word windows)
        Svc->>Dom: evaluateRetrieval(q3_sliding_window, cards, queries) -> top 20 + degraded: ['intent_extraction_empty']
    end
    Svc->>GW: 2. callStructured('rewrite-pass-b', { correctedDraft, candidates }, PassBSchema)
    GW-->>Svc: { edits: RawPolishEdit[] }
    Svc->>Dom: validatePassBEdits(correctedDraft, edits, candidates) [RW-21a..c, RW-22]
    Dom-->>Svc: { validEdits, rejectedDiagnostics }
    Svc-->>UI: Result.ok({ correctedDraft, corrections, vocabularyEdits, diagnostics }, degraded)
```

### 6.5 Self-Contained Backup and Database Compatibility (`DATA-1..2`, `ADR-0020`)
- **Backup Export / Import (`DATA-1`):** `backup-service` uses `boundary/fs-archive` to package all `cards` (including `state` and `lapses`), `card_tags`, `review_logs`, non-secret `settings`, and all referenced files in `images/*` into a single verified archive file, and restores them atomically on import.
- **Database compatibility** — The database boundary inspects existing files read-only before opening a writable connection or enabling WAL. Startup displays an error and exits for unsupported databases. No migration IPC or legacy archive reader is registered.
