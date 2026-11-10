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
| S-202 | ADR: error model and `Result` types | governance | Claude | — | S-201 | ready |
| S-203 | v3 schema + migration mapping from DATA_INVENTORY | governance | Claude | — | S-201 | ready |
| S-204 | Contracts: domain types, IPC, LLM gateway, prompts and response schemas | governance | Claude | — | S-202, S-203 | todo |
| S-205 | Detailed step ledger for phases 3–7 | governance | Claude | owner (gate) | S-204 | todo |
| G2 | Phase gate 2 | audit | Claude | owner | S-205 | todo |

## Phases 3–7 (detailed in S-205)

| Phase | Goal | First steps (fixed now) |
|---|---|---|
| 3. Foundation | Tooling and guardrails before any product code | Project scaffold; lint/CI config per GUARDRAILS; locked-file manifest + scope guard; **check the rules against legacy code (must flag every §1 pattern)**; record/replay harness; test-set runner |
| 4. Data layer | Schema, repositories, v2→v3 migration tested on real data | per S-205 |
| 5. Core services | LLM gateway, card enrichment, search, spaced repetition | per S-205 |
| 6. Features | Rewrite first (test set first), then the rest of the feature inventory | per S-205 |
| 7. Cutover | Migration rehearsal, parity check against the feature inventory, release | per S-205 |
