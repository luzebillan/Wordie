# Workflow: Roles, Steps, Verification

This process assumes **workers can be wrong or misleading** and that **the human is rarely available**. Evidence a machine produced counts; agents' claims don't.

## 1. Roles

| Role | Model | Does | Never does |
|---|---|---|---|
| **Architect / Auditor** | Claude (scarce) | Governance steps: decision records, contracts, SPEC, guardrail config, thresholds, phase audits, random spot audits | Routine implementation |
| **Orchestrator** | Hydrogen | Picks the next step from the ledger, writes build-step briefs from the templates, launches the implementer and verifier, updates ledger and status | Implements or verifies the same step it orchestrates |
| **Implementer** | Hydrogen (per the brief's `implementer`) | Executes exactly one step brief | Changes contracts, locked files or guardrails; verifies its own work |
| **Verifier** | Hydrogen, in a fresh conversation | Reruns acceptance commands, works through the checklist, approves or rejects | Reads the implementer's narrative; fixes the code itself |
| **Human** | You | ~10-minute phase-gate review; one-line kick-offs | Code review |

### Delegation rule
Only one level of delegation: the orchestrator launches implementer and verifier, and **they never delegate further**. Every delegated agent receives the brief path, not a paraphrase of it.

### Implementer eligibility
- **Hydrogen (routine tier, `diff_budget` ≤ 200):** when the contract and locked tests already exist and the step touches no prompt, schema, migration, retrieval, or UI logic.
- **Hydrogen (full tier, `diff_budget` ≤ 400):** everything else that isn't governance or audit.
- **Claude:** steps with `kind: governance` or `kind: audit`.

## 2. Step lifecycle

```mermaid
flowchart TD
    A["Orchestrator picks next ready step<br/>(all deps done)"] --> B{"Brief exists?"}
    B -- no --> C["Orchestrator writes brief from template<br/>(governance steps: Claude writes it)"]
    C --> D
    B -- yes --> D{"Code step?"}
    D -- yes --> E["Test-author step (separate conversation)<br/>writes failing tests, then locks them"]
    D -- no --> F
    E --> F["Implementer executes brief"]
    F --> G["CI / local acceptance commands"]
    G -- red --> F
    G -- green --> H["Verifier (fresh conversation)<br/>reruns acceptance + checklist"]
    H -- reject --> F
    H -- approve --> I["Orchestrator: ledger → done,<br/>STATUS.md updated, commit"]
    F -- "ESCALATION" --> J["Claude governance step<br/>or human question"]
```

- An implementer gets **at most 3 reject cycles**. After the 3rd rejection the step is escalated to Claude, because the brief is probably wrong.
- Each step = one conversation = one commit (or one small series), with message `type(S-xxx): summary`.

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

1. Verifier input: the brief, `git diff` of the step, CI output. **Not** the implementer's conversation.
2. Rerun every `acceptance` command; compare against the brief's expected results.
3. Work through [`VERIFIER_CHECKLIST.md`](VERIFIER_CHECKLIST.md). Each item is answered with `file:line` evidence, or `n/a` with a reason. A bare "looks good" is invalid.
4. For steps tagged `uses_holdout: true`: run the hidden test set (see §6) and attach the score.
5. Verdict: `approve` or `reject` with a numbered list of defects.

## 5. Escalation

Escalate (never improvise) when any trigger in `AGENTS.md` §3 fires. The orchestrator collects escalations and either:
- opens a Claude governance step (contract/decision/spec questions), or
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
1. Claude runs an **audit step**: randomly re-verifies 3 completed steps, checks docs against code, reviews metric trends.
2. The orchestrator fills in [`PHASE_GATE_TEMPLATE.md`](PHASE_GATE_TEMPLATE.md) as `docs/gates/G<n>.md`.
3. The human reads one page, does the listed 2–3 hands-on checks, and answers `go` / `no-go` plus any queued questions.

## 9. Kick-off prompts (what the human pastes)

- Continue the project: `Act as orchestrator. Follow docs/process/WORKFLOW.md and run the next ready step in docs/ROADMAP.md.`
- Run a specific step: `Act as orchestrator. Run step S-xxx per docs/process/WORKFLOW.md.`
- Verify in a fresh conversation: `Act as verifier. Verify step S-xxx per docs/steps/S-xxx.yaml and docs/process/VERIFIER_CHECKLIST.md.`
- Phase gate: `Act as auditor. Run the phase gate audit for phase <n> per docs/process/WORKFLOW.md §8.`

### End-of-turn handoff reminder
At the end of every step, verification, or gate response, always print a **Next-Step Handoff** block naming the next ready step (`id`, `title`, `kind`, `implementer`, `verifier`), whether to start a **fresh conversation** and/or switch models (`Hydrogen` vs `Claude`, explicitly flagging same-model blind-spot risk when `Hydrogen` verifies `Hydrogen`), and the exact prompt (or reply) for the human to run next.
