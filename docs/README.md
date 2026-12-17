# Wordie v3 Documentation

This folder holds the living architectural and product reference for Wordie v3. Documents stay at the **requirements, boundaries, and decisions** level—source code is the single source of truth for implementation details.

## Living Documents

| Document | Purpose | When to update |
|---|---|---|
| [`../AGENTS.md`](../AGENTS.md) | Codebase map, maintenance workflow, guardrails, verification commands | When directory layout or dev/CI workflow changes |
| [`../CHANGELOG.md`](../CHANGELOG.md) | Chronological log of user-visible changes and fixes (Keep a Changelog) | On every user-visible or behavior-changing commit |
| [`SPEC.md`](SPEC.md) | Product requirements and acceptance behavior | When product requirements or UX contracts change |
| [`ARCHITECTURE.md`](ARCHITECTURE.md) | Module layers, boundaries, and dependency rules | When module boundaries or data flows change |
| [`CONTRACTS.md`](CONTRACTS.md) | Domain types, IPC channels, LLM gateway, and prompt schemas | When cross-process or schema contracts change |
| [`adr/`](adr/) | Architecture Decision Records (append-only; supersede explicitly) | Before large architectural or schema changes |
| [`CUTOVER_RUNBOOK.md`](CUTOVER_RUNBOOK.md) | Packaging, release, v2→v3 upgrade, and rollback notes | When release or rollback procedures change |

## Research

- [Personalized Vocabulary-Constrained Rewriting for Second Language Learners](research/phase-0-vocabulary-constrained-rewriting.md) — Phase 0 literature review in Chinese, with evidence from Wordie, evaluation criteria and proposed experiments.

## Historical Reference (Read-Only)

- [`FEATURE_INVENTORY.md`](FEATURE_INVENTORY.md), [`DATA_INVENTORY.md`](DATA_INVENTORY.md), [`PARITY_AUDIT.md`](PARITY_AUDIT.md), and [`spike/`](spike/) document the v2→v3 rewrite analysis and retrieval evaluation. Rewrite-phase step briefs (`docs/steps/`) and gate logs (`docs/gates/`) remain preserved in git history (`v3.0.0`).
