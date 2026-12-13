# Wordie v3 — Agent Guidelines (Maintenance Mode)

Wordie is a single-user desktop vocabulary app (Electron + React + TypeScript + SQLite) on branch `v3`.

## 1. Codebase Map

| Area | Path | Responsibility |
|---|---|---|
| Shared contracts & logger | `src/shared/contracts/`, `src/shared/logger/` | Domain types, `Result<T>`, `DomainError`, IPC channel schemas |
| Pure domain logic | `src/domain/{cards,rewrite,search,srs}/` | Pure business rules (no Electron/DB/network I/O) |
| Language packs | `src/text/lang/` | `en` / `zh` lemmatization, FTS tokenization, sentence splitting |
| Main process bootstrap | `src/main/index.ts`, `src/main/startup-upgrade.ts` | Electron lifecycle, window creation, v2→v3 startup upgrade |
| Main services | `src/main/services/` | Card, taxonomy, settings, search, revision, rewrite, backup, migration |
| Main boundaries | `src/main/boundary/{db,embedder,fs-archive,http-sketch,ipc-handlers,llm-gateway,updater}/` | All external I/O, zod validation, SQLite/Kysely, ONNX, LLM, `electron-updater` |
| Preload bridge | `src/preload/index.ts` | Context-isolated `window.wordie` IPC bridge |
| Renderer UI | `src/renderer/{shell,components,pages,new-cards,library,revision,practice,settings,boundary}/` | React UI, shell state (`useAppShell.ts`), IPC client |
| Prompts | `prompts/*.txt` | Default structured LLM prompt templates |
| Tests | `test/` | Unit, boundary, service, renderer (`happy-dom`), and Playwright E2E tests |

## 2. Tiered Change Workflow

Choose process weight by change risk:

- **Small** (bugfix, local UI polish, copy): implement → add/update regression test → run verification → update `CHANGELOG.md` (`[Unreleased]`) → commit.
- **Medium** (cross-process/IPC changes, behavior or UX flow changes, build/packaging config): align on design & edge cases with the user first → implement + tests → update affected living docs (`docs/SPEC.md`, `docs/CONTRACTS.md`) → run verification → update `CHANGELOG.md` → commit.
- **Large** (schema changes, new core modules, LLM/retrieval architecture changes): write a short ADR in `docs/adr/` (context, decision, trade-offs) before implementing, then execute in focused commits.

## 3. Engineering Guardrails

- **Never relax automated checks**: no `eslint-disable`, `@ts-ignore`, `@ts-expect-error`, `.skip`/`.only`, or loosening `governance/thresholds.json` without explicit user approval.
- **Validate at boundaries, trust inside**: external/IPC/DB/LLM inputs are validated in `**/boundary/**`; avoid defensive `|| []` or catch-and-default fallbacks in domain/service code.
- **No silent fallbacks**: every degradation must be explicitly typed (`Result.degraded`), surfaced to the user, and tested.
- **Regression test every bugfix**: reproduce the bug in a test before or alongside fixing it.
- **No hand-written fake LLM responses** in behavior tests; use the record/replay harness in `test/harness/`.
- **Comments explain why, never what.** Keep code clean and readable; avoid unnecessary abstractions.

## 4. Verification & Documentation Sync

Before finishing any code change, run the relevant checks (and always run full checks before committing/pushing):

```powershell
npm run typecheck
npm run lint
npm run format:check
npm run depcruise
npm run knip
npm run jscpd
npm test
npm run build
```

- **Commits**: use Conventional Commits (`feat(scope): ...`, `fix(scope): ...`, `refactor(scope): ...`, `chore(scope): ...`), one logical change per commit.
- **Changelog**: record user-visible or behavior-changing edits under `## [Unreleased]` in both `CHANGELOG.md` (English) and `CHANGELOG.zh-CN.md` (Chinese) (Keep a Changelog format).
- **Living docs**: keep `docs/SPEC.md`, `docs/ARCHITECTURE.md`, `docs/CONTRACTS.md`, and `docs/adr/` accurate at the boundary/contract level—do not document line-by-line implementation details.

## 5. Release Flow

1. Move `CHANGELOG.md` entries from `[Unreleased]` into a dated `[X.Y.Z]` section.
2. Bump `version` in `package.json`.
3. Commit, tag `vX.Y.Z`, and push branch + tag to `origin` to trigger `.github/workflows/release.yml`.
