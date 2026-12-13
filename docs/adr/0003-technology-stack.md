# ADR-0003: Technology stack

- **Status:** Accepted (embedding model and retrieval strategy decided in ADR-0007)
- **Date:** 2026-10-29
- **Deciders:** Claude (owner delegated the stack decision)

## Context
- A single-user desktop app, ~1,000–1,500 cards today and growing by a few thousand a year. Offline-first.
- v2's problems came from schema design and code structure, not from the frameworks.
- v2 kept vectors in LanceDB, a second store that silently went out of sync (errors were logged, then ignored).
- Additional language pairs (zh–fr) are planned.

## Decision
| Concern | Choice |
|---|---|
| Shell / UI | Electron + React + TypeScript (strict) + Vite |
| Database | SQLite via `better-sqlite3`, one database file in a single store |
| Query layer | Kysely (typed SQL builder) + numbered plain-SQL migrations tracked by `db_meta.data_version` (starting at `3`; amended in `S-808`) |
| Validation | zod at every boundary (IPC, LLM gateway, DB row mapping, file I/O) |
| Full-text search | SQLite FTS5; the tokenizer must handle CJK and Latin diacritics (exact tokenizer decided in the schema step) |
| Vectors | Float32 BLOB column in SQLite; brute-force cosine search in memory. **No LanceDB, no separate vector store.** |
| Embeddings | Local ONNX model via transformers.js. Must be multilingual (at least zh, en, fr). Which model, and what gets embedded (phrase vs gloss), is decided after the Phase 1 spike. |
| LLM | OpenAI-compatible HTTP API, endpoint and model configurable by the user. The app must not depend on provider-specific features beyond chat completions. |
| Tests | Vitest, Stryker (mutation), Playwright (E2E smoke) |
| Lint / structure | typescript-eslint (strict-type-checked), dependency-cruiser, knip, jscpd, Prettier |

- Language-specific logic (tokenization, inflection matching) is the one sanctioned extension point: one module per language behind a single interface.

## Consequences
- 2k–20k vectors × 384 dims is about 3–30 MB in memory, and a full scan takes milliseconds. sqlite-vec is the upgrade path past roughly 100k entries; it is **not** adopted now.
- One store means one transaction boundary: a card and its embedding are written atomically, or not at all.
- Kysely gives compile-time checked queries without an ORM's hidden behavior.

## Alternatives considered
- **LanceDB:** rejected, since it's a second store with sync risk and a heavy native dependency, for a dataset that fits in memory.
- **Drizzle / Prisma:** rejected in favor of Kysely's thinner layer. Prisma's engine is heavy for Electron.
- **Remote embeddings via the LLM endpoint:** rejected as the primary path because of the offline-first requirement and an unknown relay. It can be reconsidered after the spike.
