# Wordie v3 — Agent Rules (always loaded)

Wordie is a desktop vocabulary app (Electron + React + TypeScript + SQLite) being **rebuilt from scratch** on branch `v3`.
The legacy v2 code lives read-only at `../Wordie-legacy` (branch `legacy/v2`). It is reference material, never a source to copy from without review.

## 1. Before doing anything

1. Read `docs/STATUS.md` (where the project is) and `docs/ROADMAP.md` (the step ledger).
2. Identify your step ID and read its brief in `docs/steps/S-xxx.yaml`. **No brief → no work.** Ask for one.
3. Read every document the brief lists under `read_first`. Do not rely on memory of earlier conversations.

- **`kind: audit` fast-start (`G5`–`G7`):** Phase Gate auditors are exempt from re-reading `WORKFLOW.md`, `GUARDRAILS.md`, `STATUS.md`, `ROADMAP.md`, and `PHASE_GATE_TEMPLATE.md` on Turn 1; `docs/steps/G<n>.yaml` and `docs/gates/G<n>.md` are self-contained (read other docs only if a concrete finding disputes a rule).

## 2. Hard rules (violations fail the step)

- **Stay in scope.** Modify only paths in the brief's `allowed_paths`. Respect its `diff_budget`.
- **Never modify locked paths** (see `docs/process/GUARDRAILS.md` §Locked files) unless the brief has `kind: governance`.
- **Never relax a guardrail**: no `eslint-disable`, `@ts-ignore`, `@ts-expect-error`, threshold edits, `.skip`/`.only`, or test deletion.
- **Validate at boundaries, trust inside.** No defensive `|| []`, redundant null/typeof checks, or `catch` that returns a default value outside `**/boundary/**`.
- **No silent fallbacks.** Any degradation must be declared in a decision record, reported in the result, and tested.
- **No new dependencies** and no dependency upgrades unless the brief explicitly allows them.
- **No hand-written fake LLM responses in behavior tests.** Use the record/replay harness.
- **No new abstractions** (interfaces, factories, options, generics) that the spec or a decision record does not require.
- **Comments explain why, never what.** No emoji, no `FIXED:`/changelog comments, no `TODO` without a step ID.

## 3. Escalate instead of improvising

Stop and report `ESCALATION` (do not work around it) when:
- the brief is ambiguous, contradicts a decision record, or the task cannot be done within `allowed_paths`/`diff_budget`;
- a contract, schema, prompt, or locked file appears to need changing;
- a bug's root cause lies in a contract or decision record rather than in the code you are touching.

## 4. Definition of done

A step is done only when **every command in the brief's `acceptance` list passes** and an independent verifier has signed off in an isolated fresh conversation (manual or via Orchestrator `invoke_subagent`). **`owner-waived` verification is prohibited.** Your own statement that it works counts for nothing.
Report using the evidence format in `docs/process/WORKFLOW.md` §Reports: commands run + their real output. Never summarize results you did not observe.

## 5. Conversation handoff (end of turn)

At the end of every step, verification, audit, or orchestration turn that finishes a unit of work, append a **Next-Step Handoff** block telling the human:
- the next ready step in `docs/ROADMAP.md` (ID, title, `kind`, `implementer`, `verifier`), or the pending verification/gate step;
- whether the next step runs inside the current **Gemini 4 Neon (High) Orchestrator** session via isolated `invoke_subagent` calls, OR requires a **new conversation + model switch to `Claude Opus 5.5`** (mandatory for Phase Gates `G3`–`G7` and 3rd-rejection escalations; optional for `governance` step verification). When `Neon` verifies `Neon` (including substituting for `Opus` on `governance` steps), warn about same-model blind spots, require isolated fresh-conversation context, and flag any Neon-verified `governance` step for the upcoming `G<n>` Opus audit;
- the exact prompt (or one-word reply) to trigger the next action.

## 6. Where things are

| What | Where |
|---|---|
| Process, roles, step lifecycle | `docs/process/WORKFLOW.md` |
| Code guardrails (Gemini-specific) | `docs/process/GUARDRAILS.md` |
| Verifier checklist | `docs/process/VERIFIER_CHECKLIST.md` |
| Product requirements | `docs/SPEC.md` |
| Architecture decisions | `docs/adr/` |
| Step ledger / project status | `docs/ROADMAP.md`, `docs/STATUS.md` |
