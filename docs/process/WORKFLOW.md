# Workflow: Roles, Steps, Verification

This process assumes **workers can be wrong or misleading** and that **the human is rarely available**. Evidence a machine produced counts; agents' claims don't.

## 1. Roles

| Role | Model | Does | Never does |
|---|---|---|---|
| **Architect / Auditor** | `Claude Opus 5.5` (scarce; Opus-only) | Phase Gate audits (`G3`–`G7`, non-negotiable), 3rd-rejection escalations, contract/ADR dispute resolution, optional `governance` verification | Routine implementation or heavy mechanical log gathering |
| **Orchestrator** | `Gemini 4 Neon (High)` | Picks next ready step, writes step briefs from templates/ADRs, dispatches isolated `test-author`, `implementer`, and `verifier` subagents via `invoke_subagent`, verifies zero verifier edits via `git status --porcelain`, updates ledger/status, pre-packages `G<n>` Audit Dossiers | Implements code or verifies a step directly |
| **Implementer** | `Gemini 4 Neon (High)` via isolated `invoke_subagent` (`Hydrogen` optional manual backup for routine steps) | Executes exactly one step brief (including `governance` & `ops` steps under brief constraints) | Changes unlocked/out-of-scope files; verifies its own work; delegates further |
| **Verifier** | `Gemini 4 Neon (High)` in isolated `invoke_subagent` (`TypeName: "self"`, `Model: "inherit"`) or fresh conversation; `Claude Opus 5.5` optional on `governance` steps | Reruns acceptance commands, completes `VERIFIER_CHECKLIST.md` with `file:line` evidence, approves or rejects | Reads implementer's conversation/narrative; edits any file. **Zero `owner-waived` bypasses.** |
| **Human** | You | One Orchestrator kickoff per phase; ~10-minute `Opus` Phase Gate review (`go` / `no-go`) | Code review or manually spawning per-step tabs |

### Delegation rule (`invoke_subagent` isolation protocol)
- Only one level of delegation: Orchestrator spawns a fresh `invoke_subagent` (`TypeName: "self"`, `Model: "inherit"`) per role (`test-author`, `implementer`, `verifier`), and subagents **never delegate further**.
- Do **not** use `swarm` for implementer/verifier pairing (its shared message board leaks narrative across roles).
- Verifier subagent prompts pass **only** the brief path, `docs/process/VERIFIER_CHECKLIST.md`, and the `git diff` commit/range—never the implementer's conversation or `NOTES`.
- After the verifier exits, Orchestrator runs `git status --porcelain` to verify zero working-tree edits by the verifier.

### Implementer eligibility
- **Neon (routine tier, `diff_budget` ≤ 200):** when the contract and locked tests already exist and the step touches no prompt, schema, migration, retrieval, or UI logic (`Hydrogen` permitted as optional manual backup).
- **Neon (full tier, `diff_budget` ≤ 400):** complex `build`, `test-author`, `research`, `ops`, and `governance` implementation steps. Any `governance` step verified by `Neon` (instead of `Claude Opus 5.5`) is automatically pinned to the mandatory `Claude Opus 5.5` inspection list for the next Phase Gate `G<n>`.
- **Claude Opus 5.5:** all `kind: audit` Phase Gates (`G3`–`G7`, non-negotiable) and 3rd-rejection escalations.

## 2. Step lifecycle

```mermaid
flowchart TD
    A["Orchestrator picks next ready step<br/>(all deps done)"] --> B{"Brief exists?"}
    B -- no --> C["Orchestrator writes brief from template/ADRs"]
    C --> D
    B -- yes --> D{"Code step?"}
    D -- yes --> E["Test-author subagent (isolated)<br/>writes failing tests, then locks them"]
    D -- no --> F
    E --> F["Implementer subagent executes brief"]
    F --> G["CI / local acceptance commands"]
    G -- red --> F
    G -- green --> H["Verifier subagent (isolated, zero edits)<br/>reruns acceptance + checklist"]
    H -- reject --> F
    H -- approve --> I["Orchestrator: ledger → done,<br/>STATUS.md updated, commit"]
    F -- "ESCALATION / 3rd reject" --> J["Claude Opus 5.5 audit/governance<br/>or human question"]
```

- An implementer gets **at most 3 reject cycles**. After the 3rd rejection the step is escalated to `Claude Opus 5.5`, because the brief or contract is probably wrong.
- Each step = one isolated subagent execution + isolated verification = one commit (or small series), with message `type(S-xxx): summary`.

## 3. Reports (evidence format)

Every implementer and verifier report must contain exactly these sections:

```
STEP: S-xxx
ROLE: implementer | verifier
RESULT: done | rejected | ESCALATION
FILES CHANGED: <git diff --stat output, pasted verbatim>
ACCEPTANCE:
  $ <command 1>
  <real output, last ~30 lines>
  $ <command 2>
  ...
NOTES: <max 5 bullet points; facts only>
ESCALATION: <only if RESULT=ESCALATION: question, options, evidence>
```

The verifier treats an implementer's NOTES as **unverified claims**. It reruns every acceptance command itself.

## 4. Verification protocol

1. Verifier runs in an isolated `invoke_subagent` (`TypeName: "self"`, `Model: "inherit"`) or dedicated fresh conversation. **`owner-waived` verification is banned.**
2. Verifier input: the brief, `git diff` of the step, CI output. **Not** the implementer's conversation or `NOTES`.
3. Rerun every `acceptance` command; compare against the brief's expected results.
4. Work through [`VERIFIER_CHECKLIST.md`](VERIFIER_CHECKLIST.md). Each item is answered with `file:line` evidence, or `n/a` with a reason. A bare "looks good" is invalid.
5. For steps tagged `uses_holdout: true`: run the hidden test set (see §6) and attach the score.
6. Verdict: `approve` or `reject` with a numbered list of defects. Orchestrator confirms `git status --porcelain` shows zero verifier file edits.

## 5. Escalation

Escalate (never improvise) when any trigger in `AGENTS.md` §3 fires. The orchestrator collects escalations and either:
- opens a `Claude Opus 5.5` governance/audit resolution step (contract/decision/spec questions or 3rd-rejection escalations), or
- adds the question to `STATUS.md` → *Questions for the human*, which get answered at the next phase gate unless they block.

## 6. Hidden test set

- Location: **outside the repo**, at `C:\Users\luzeb\Documents\wordie-holdout\`. It is never copied into the repo, never shown to implementers, and never quoted in briefs.
- Only verifier and auditor steps tagged `uses_holdout: true` run it, via a script that prints aggregate scores only.
- Expected pattern: visible and hidden scores move together. A visible score that rises while the hidden one stays flat means overfitting, and the step is rejected.

## 7. Bug protocol (also applies after release)

1. Reproduce the bug as a failing test or test-set case. This happens in a separate test-author step.
2. Write a root-cause note in the fix step's report: **which contract, assumption or decision was wrong.**
3. Fix it at that layer. If the layer is a contract or decision record, escalate to a governance step.
4. Patching a symptom (a new special case, a fallback, an extra prompt rule) without a root-cause note is rejected by the verifier.

## 8. Phase gates

At the end of each phase:
1. **Pre-package Audit Dossier (Orchestrator / `Neon`):** run all mechanical checks (CI, `check_locked_manifest.py`, `check_adr_citations.py`, Stryker, `knip`, `jscpd`, `git log --stat`), fill the Traffic Lights table in [`PHASE_GATE_TEMPLATE.md`](PHASE_GATE_TEMPLATE.md) as `docs/gates/G<n>.md`, and compile a compact **Audit Dossier** listing: (a) every `governance` step in the phase verified by `Neon` (mandatory `Opus` inspection), (b) 2–3 sampled `build`/`test-author` diffs, and (c) raw machine outputs.
2. **`Claude Opus 5.5` audit step (dedicated fresh conversation, never substituted by `Neon`):** reads the Audit Dossier + targeted files/diffs, reruns targeted spot-checks, completes `§4 Audit findings` in `docs/gates/G<n>.md`, and finishes within a single 5h quota window.
3. **Human decision:** reads the one-page gate report, does the 2–3 hands-on checks, and answers `go` / `no-go` plus any queued questions.

## 9. Kick-off prompts (what the human pastes)

- Continue the project (Orchestrator + isolated subagents): `Act as orchestrator. Follow docs/process/WORKFLOW.md and run the next ready step in docs/ROADMAP.md via isolated invoke_subagent calls.`
- Run a specific step: `Act as orchestrator. Run step S-xxx per docs/process/WORKFLOW.md via isolated invoke_subagent calls.`
- Verify manually in a fresh conversation: `Act as verifier. Verify step S-xxx per docs/steps/S-xxx.yaml and docs/process/VERIFIER_CHECKLIST.md.`
- Phase gate (`Claude Opus 5.5`): `Act as auditor. Run the phase gate audit for phase <n> per docs/process/WORKFLOW.md §8 using the Audit Dossier.`

### End-of-turn handoff reminder
At the end of every step, verification, or gate response, always print a **Next-Step Handoff** block naming the next ready step (`id`, `title`, `kind`, `implementer`, `verifier`), whether the next step continues inside the current **Gemini 4 Neon (High) Orchestrator** session via isolated `invoke_subagent` calls or requires a **fresh conversation + model switch to `Claude Opus 5.5`** (explicitly flagging same-model blind-spot risk when `Neon` verifies `Neon` and any `Neon`-verified `governance` step pinned to `G<n>`), and the exact prompt (or reply) for the human to run next.
