# Wordie v3 Documentation

This folder is the **single source of truth** for Wordie v3. If the code and these documents disagree, that is a defect: either the code is wrong, or a decision record must explicitly change the document.

## Reading order for a new conversation

1. [`../AGENTS.md`](../AGENTS.md): hard rules (loaded automatically)
2. [`STATUS.md`](STATUS.md): where the project is right now
3. [`ROADMAP.md`](ROADMAP.md): the step ledger
4. The step brief in [`steps/`](steps/)
5. Whatever the brief lists under `read_first`

## Map

| Document | Purpose | Who may change it |
|---|---|---|
| [`SPEC.md`](SPEC.md) | What the product must do, with acceptance examples | Governance steps (Claude) |
| [`adr/`](adr/) | Architecture decision records; append-only, superseded explicitly | Governance steps (Claude) |
| [`process/WORKFLOW.md`](process/WORKFLOW.md) | Roles, step lifecycle, verification, escalation, phase gates | Governance steps |
| [`process/GUARDRAILS.md`](process/GUARDRAILS.md) | Code rules targeting known Gemini weaknesses, and how each is enforced | Governance steps |
| [`process/VERIFIER_CHECKLIST.md`](process/VERIFIER_CHECKLIST.md) | Questions a verifier must answer with evidence | Governance steps |
| [`process/STEP_BRIEF_TEMPLATE.yaml`](process/STEP_BRIEF_TEMPLATE.yaml) | Template for every step brief | Governance steps |
| [`process/PHASE_GATE_TEMPLATE.md`](process/PHASE_GATE_TEMPLATE.md) | One-page report for the human at each phase end | Governance steps |
| [`ROADMAP.md`](ROADMAP.md) | Step ledger | Orchestrator, after verification |
| [`STATUS.md`](STATUS.md) | Current state, open questions, risks | Orchestrator, after every step |
| [`steps/`](steps/) | One brief per step | Orchestrator (briefs for build steps), Claude (governance briefs) |
