# ADR-0008: Error model, `Result<T, E>` envelope, and degraded-mode contract

- **Status:** Accepted
- **Date:** 2026-11-11
- **Deciders:** Owner, Claude (`S-202`)
- **Supersedes:** none (completes the error-model requirement in `GUARDRAILS.md` W2 and `docs/ARCHITECTURE.md` §3)

## Context

- In Wordie v2 (`docs/process/GUARDRAILS.md` §1), `scan_legacy.py` found `152` `catch` blocks (`29` completely empty), `67` `console.warn/error` calls used in place of error handling, and `153` defensive `|| []` / `|| ''` / `|| {}` defaults (`scan_legacy.py` output in `GUARDRAILS.md:18-20`). When the vector store or LLM failed, the app caught the exception, returned `[]` or unchanged text, and presented the failure as "no results" or "no changes" (`SPEC.md` `RW-23`, `RW-24`).
- `GUARDRAILS.md` W2 requires a decision record defining:
  1. A small, closed set of typed domain errors (`DomainError`).
  2. How boundary modules convert raw exceptions into `Result<T, E>` without silent fallbacks.
  3. How approved degraded modes declare themselves via a typed `degraded` list (`ADR-0007` §Decision 4).

## Decision

### 1. The `Result<T, E>` Envelope (`src/shared/contracts/result.ts`)

Every failable boundary call, service method, and IPC channel **must** return a JSON-serializable discriminated union `Result<T, E = DomainError>`:

```ts
export type DegradedReason =
  | 'intent_extraction_empty'     // ADR-0007 §4: Pass A returned 0 valid intents; fell back to M1/C3/Q3
  | 'embedder_unavailable';       // NEW-2 / SRCH-2: ONNX runtime offline; lexical FTS5 used alone

export type OkResult<T> = {
  readonly ok: true;
  readonly value: T;
  readonly degraded?: readonly DegradedReason[];
};

export type ErrResult<E = DomainError> = {
  readonly ok: false;
  readonly error: E;
};

export type Result<T, E = DomainError> = OkResult<T> | ErrResult<E>;
```

- Helper constructors `ok<T>(value: T, degraded?: readonly DegradedReason[]): OkResult<T>` and `err<E>(error: E): ErrResult<E>` live in `src/shared/contracts/result.ts`.
- **Empty success vs. error (`RW-23`, `RW-24`):** An empty list (`ok([])`) means the query or pipeline succeeded and zero items matched. A failure **must** return `err(DomainError)` and **must never** be converted into `ok([])` or unchanged text.
- **IPC serialization:** `ipcMain.handle` handlers never reject promises for expected runtime errors; they return `Result<T, DomainError>` across Electron IPC so the renderer receives the full structured error without Electron stripping properties from thrown `Error` instances.

### 2. Closed `DomainError` Union (`src/shared/contracts/errors.ts`)

`DomainError` is a discriminated union keyed by `code`. No module may invent untyped error strings or ad-hoc error objects:

| `code` | Owning Boundary (`ARCHITECTURE.md` §3) | Fields (`message: string` on all) | When Emitted & `SPEC.md` Mapping |
|---|---|---|---|
| `VALIDATION_ERROR` | All boundaries (`zod` parse) | `issues: ReadonlyArray<{ path: string; message: string }>` | Incoming IPC payload, settings value (`SET-3`), card invariant (`BANK-3`), or backup manifest fails `zod` validation. |
| `NOT_FOUND` | `boundary/db`, `services/*` | `entity: 'card' \| 'tag' \| 'review_log' \| 'image'`, `id: string \| number` | Requested card ID, taxonomy tag, undo log (`REV-3`), or local image does not exist. |
| `CONFLICT_ERROR` | `boundary/db`, `services/*` | `reason: string` | Duplicate taxonomy `(domain, field)` tag (`GLOS-2`, `SET-6`) or constraint conflict. |
| `DB_ERROR` | `boundary/db` | `action: string`, `sqliteCode?: string` | SQLite I/O, locking, schema upgrade, or transaction failure (`BANK-1`). |
| `EMBEDDER_ERROR` | `boundary/embedder` | `modelId: string`, `cause: string` | Local ONNX model (`M1`) fails to load or embed (`ADR-0007`). |
| `LLM_UNCONFIGURED` | `boundary/llm-gateway` | `missing: 'aiUrl' \| 'aiKey' \| 'aiModel'` | User invokes an AI feature before configuring API credentials (`SET-2`, `RW-24`). |
| `LLM_UNREACHABLE` | `boundary/llm-gateway` | `statusCode?: number`, `endpoint: string` | Network timeout, DNS failure, or HTTP `4xx`/`5xx` from the OpenAI-compatible relay (`RW-24`, `SET-2`). |
| `LLM_SCHEMA_INVALID` | `boundary/llm-gateway` | `promptId: string`, `attempts: 2`, `validationError: string`, `isCustomPrompt: boolean` | LLM output fails `JSON.parse` or `zod` validation after the single repair retry (`ADR-0002`, `SET-4`, `RW-24`). When `isCustomPrompt: true`, the UI notes that a user prompt override in Settings (`SET-4`) may have broken structured output. |
| `EXTERNAL_API_ERROR` | `boundary/http-sketch` | `service: 'sketch_engine' \| 'image_download'`, `statusCode?: number` | Sketch Engine check (`SET-2`, `F-041`) or remote image download (`DW-2`, `F-032`) fails. |
| `FS_ARCHIVE_ERROR` | `boundary/fs-archive` | `action: 'read' \| 'write' \| 'backup_export' \| 'backup_import' \| 'v2_migrate'`, `path?: string` | Corrupt backup file, missing/invalid image format (`DW-2`), disk full (`DATA-1`), or unreadable v2 SQLite source (`MIG-1`). |
| `UPDATER_ERROR` | `boundary/updater` | `stage: 'check' \| 'download' \| 'install'` | Electron auto-updater failure (`APP-4`). |

### 3. Where `try / catch` Is Permitted (`GUARDRAILS.md` W2)

1. **Boundaries only (`src/main/boundary/**`, `src/renderer/boundary/ipc-client/**`):**
   - Only modules inside `**/boundary/**` (`governance/boundary-allowlist.json`) may use `try / catch` to trap third-party package exceptions (`better-sqlite3`, `fetch`, `node:fs`, `JSON.parse`, `@huggingface/transformers`, `electron-updater`, `ipcRenderer.invoke`).
   - Every `catch` block in a boundary **must** log the raw error via `src/shared/logger/` and return `err(<DomainError>)` (or, for an explicitly approved degraded path, return `ok(fallbackValue, ['<DegradedReason>'])`).
   - Unexpected uncaught throws trapped by `boundary/ipc-handlers` `dispatchChannel` must log the raw `cause` server-side via `src/shared/logger/` and return a sanitized `VALIDATION_ERROR` without forwarding raw `cause.message` or filesystem paths to the renderer.
   - Empty `catch {}` blocks and `catch` blocks returning bare `[]`, `null`, `''`, or `{}` are banned across the entire repository by ESLint (`no-restricted-syntax`).
2. **Forbidden outside boundaries (`src/domain/**`, `src/text/lang/**`, `src/main/services/**`, `src/renderer/pages/**`, `src/renderer/components/**`):**
   - `try / catch` and `.catch()` are banned by ESLint outside `**/boundary/**` and `test/**`.
   - Domain functions are pure and return either values directly (when total) or `Result<T, DomainError>` (when input validation can fail).
   - Services compose boundary `Result`s explicitly: `if (!res.ok) return res;`.

### 4. Degraded Mode & Fallback Rules (`GUARDRAILS.md` W2, `ADR-0007`)

A fallback is legal **only** if its `DegradedReason` is listed in §1 above and authorized by an ADR:

1. **`intent_extraction_empty` (`ADR-0007` §4):** In `rewrite-service`, if Pass A succeeds (`ok`) but returns zero valid substring `intents` on a non-empty draft, retrieval falls back to `M1/C3/Q3` (sentence + 4/6/8/10-word sliding windows) and returns `degraded: ['intent_extraction_empty']`. If Pass A itself returns `err(LLM_UNREACHABLE | LLM_SCHEMA_INVALID)`, Rewrite stops immediately and returns that `err(...)` (`RW-24`)—it never falls back when the LLM call failed.
2. **`embedder_unavailable` (`NEW-2`, `SRCH-2`):** If `boundary/embedder` fails during live similarity search (`NEW-3`) or global search (`SRCH-1..2`), `search-service` may serve lexical FTS5 matches with `degraded: ['embedder_unavailable']`. Card creation (`BANK-2`) still requires atomic embedding on save unless explicitly waived in a future ADR.
3. **UI surfacing:** Whenever an `OkResult` carries a non-empty `degraded` array, the renderer (`ipc-client` / toast banner) **must** display a non-blocking notice naming the degraded reason. Silent degradation is forbidden.

## Consequences

- **Zero silent failures (`RW-23`, `RW-24`):** Users always distinguish "no vocabulary cards fit this draft" (`ok({ vocabularyEdits: [] })`) from "LLM relay timed out" (`err({ code: 'LLM_UNREACHABLE', ... })`) or "custom prompt broke JSON schema" (`err({ code: 'LLM_SCHEMA_INVALID', isCustomPrompt: true, ... })`).
- **Machine-checkable in Phase 3 CI:** ESLint `no-restricted-syntax` bans `TryStatement` outside `**/boundary/**` and bans empty/default-returning `catch` everywhere; Stryker mutation tests verify that every error branch and `degraded` tag is asserted by tests.

## Alternatives considered

- **Throwing `DomainError` subclasses across layers:** Rejected. TypeScript does not type-check thrown exceptions, so callers forget to handle them or wrap everything in defensive `try / catch` (`W1`/`W2`), and Electron IPC serializes thrown errors lossily.
- **Third-party functional `Result` package (`neverthrow`, `effect`):** Rejected per `AGENTS.md` §2 ("No new dependencies" and "No new abstractions that the spec or a decision record does not require"). A 15-line discriminated union in `src/shared/contracts/result.ts` is zero-dependency and works natively with TypeScript narrowing (`if (!res.ok) return res`).
