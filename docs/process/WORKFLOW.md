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
- **Neon (full tier, `diff_budget` ≤ 5000 for both default and Phase 6 UI pages `S-604`–`S-608`):** complex `build`, `test-author`, `research`, `ops`, and `governance` implementation steps. `scripts/check_scope.py` machine-enforces these brief ceilings strictly against `diffBudgetDefault` and `diffBudgetUi` (both `5000`, granting `diffBudgetUi` only to `kind: build` briefs whose `allowed_paths` are exclusively non-boundary `src/renderer/**` UI paths plus `test/**`, rejecting `src/renderer/boundary/**` overlap and mixed main+renderer briefs). Any `governance` step verified by `Neon` (instead of `Claude Opus 5.5`) is automatically pinned to the mandatory `Claude Opus 5.5` inspection list for the next Phase Gate `G<n>`.
- **Claude Opus 5.5:** all `kind: audit` Phase Gates (`G3`–`G7`, non-negotiable) and 3rd-rejection escalations.

## 2. Step lifecycle

```mermaid
flowchart TD
    A["Orchestrator picks next ready step<br/>(all deps done)"] --> B{"Brief exists?"}
    B -- no --> C["Orchestrator writes brief from template/ADRs"]
    C --> D
    B -- yes --> D{"Pre-locked test step?"}
    D -- yes --> E["Test-author subagent (isolated)<br/>writes failing tests, then locks them"]
    D -- no --> F
    E --> F["Implementer subagent executes brief"]
    F --> G["CI / local acceptance commands"]
    G -- red --> F
    G -- green --> H["Verifier subagent (isolated, zero edits)<br/>reruns acceptance + checklist"]
    H -- reject --> F
    H -- approve --> I["Orchestrator: lock new tests (--lock-test),<br/>ledger → done, STATUS.md updated, commit"]
    F -- "ESCALATION / 3rd reject" --> J["Claude Opus 5.5 audit/governance<br/>or human question"]
```

- An implementer gets **at most 3 reject cycles**. After the 3rd rejection the step is escalated to `Claude Opus 5.5`, because the brief or contract is probably wrong.
- Each step = one isolated subagent execution + isolated verification = one commit (or small series), with message `type(S-xxx): summary`.
- **Selective pre-locked test steps (`S-xxxt`):** separate pre-implementation `test-author` + SHA-256 test-locking steps are mandatory for all high-risk algorithmic, data-integrity, boundary, and contract steps (remaining: `S-505t`, `S-506t`, `S-601t`, `S-602t`, `S-603t`). Phase 6 UI page steps (`S-604`–`S-608`) author implementation and tests in a single step verified by an isolated verifier subagent, and the Orchestrator **must** lock all newly added test files via `scripts/check_locked_manifest.py --lock-test` during the closeout commit (machine-enforced by `scripts/check_scope.py`, which fails any `chore(orchestrator)` commit leaving unlocked `test/**/*.{test,spec}.{ts,tsx}` files outside `test/harness/**`).
- **Orchestrator batching:** pre-write briefs for 3–4 dependency-ready steps in a single `chore(orchestrator)` commit, and combine step closeout (`done` + `--lock-test` + next `ready`) into one commit.
- **Stryker mutation scope:** locked to `stryker.config.mjs` verbatim (`src/domain/**/*.ts`, `src/text/lang/**/*.ts`, `src/main/services/rewrite-service.ts`, `src/main/services/migration-service.ts`). Targeted `--mutate` is permitted only for per-step local acceptance; CI and `scripts/check_gate.py` always run full `npm run mutation`.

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

## 8. Phase gates (4-pillar Gate Audit Protocol)

At the end of each phase (`G5`–`G7`), run the 4-pillar protocol so `Claude Opus 5.5` finishes within a single 5h quota window (≤ 6–7 turns, ≤ 120 KB peak context) with full cross-model independence:

1. **Atomic pre-packaging (Orchestrator / `Neon`):** Run `python -B scripts/check_gate.py` on `<base>..HEAD` with the deterministic sample seed, fill [`PHASE_GATE_TEMPLATE.md`](PHASE_GATE_TEMPLATE.md) as `docs/gates/G<n>.md` (Traffic Lights + Audit Dossier listing every Neon-verified `governance` step, 3 sampled steps, and `<= 2` high-risk spotlight modules), and commit **both** `docs/steps/G<n>.yaml` and `docs/gates/G<n>.md` together in one atomic orchestrator commit before marking `G<n>` `ready` (never leave `docs/steps/G<n>.yaml` missing).
2. **Single-command locked machine verification (`scripts/check_gate.py`):** On Turn 1, the auditor runs the SHA-256 locked `scripts/check_gate.py` command from `docs/steps/G<n>.yaml` once to independently verify CI, locked manifest, scope, citations, Stryker per-file scores, deterministic sample, and the `base..head` risk map in `<= 45` lines of raw stdout.
3. **Fixed 6-turn `Claude Opus 5.5` audit playbook (dedicated fresh conversation, never substituted by `Neon`; exempt from Turn-1 rule-doc rereads per `AGENTS.md` §1):**
   - **Turn 1:** Read `docs/steps/G<n>.yaml` and `docs/gates/G<n>.md` in parallel with `scripts/check_gate.py`.
   - **Turn 2:** Issue one parallel `read_file` batch covering pinned Neon-verified `governance` diffs, the 3 sampled steps, and `<= 2` high-risk spotlight modules (no truncated `run_command` file dumps).
   - **Turn 3 _(optional)_:** Targeted follow-up `read_file` on specific suspicious lines or cross-referenced contracts/ADRs.
   - **Turn 4 _(optional)_:** At most one consolidated, self-cleaning adversarial probe script (leaving `git status --porcelain` clean).
   - **Turns 5–6:** Edit **only** `docs/gates/G<n>.md` (§1 Audit row + §4 Audit findings + §5 Questions), run `check_scope.py`, `check_adr_citations.py`, and `format:check`, and commit `docs(G<n>): ...`. The auditor never modifies `docs/ROADMAP.md`, `docs/STATUS.md`, or `docs/steps/G<n>.yaml`.
4. **Pre-planned two-pass valve & `no-go` re-check:** For large gates where the Turn-2 source batch would exceed ~120 KB (e.g., `G6`), the Orchestrator pre-splits the gate into two independent fresh Opus sessions (`G<n>a` + `G<n>b`, each starting at 0 KB context and ≤ 6 turns) rather than switching models mid-session. Any post-`no-go` fix re-check runs in a fresh ≤ 3-turn Opus session.
5. **Human decision:** Reads the one-page gate report (`docs/gates/G<n>.md`), runs the 2–3 hands-on checks, and answers `go` / `no-go` plus any queued questions.

## 9. Kick-off prompts (what the human pastes)

- Continue the project (Orchestrator + isolated subagents): `Act as orchestrator. Follow docs/process/WORKFLOW.md and run the next ready step in docs/ROADMAP.md via isolated invoke_subagent calls.`
- Run a specific step: `Act as orchestrator. Run step S-xxx per docs/process/WORKFLOW.md via isolated invoke_subagent calls.`
- Verify manually in a fresh conversation: `Act as verifier. Verify step S-xxx per docs/steps/S-xxx.yaml and docs/process/VERIFIER_CHECKLIST.md.`
- Phase gate (`Claude Opus 5.5`): `Act as auditor. Run the phase gate audit for phase <n> per docs/process/WORKFLOW.md §8 using the Audit Dossier.`

### End-of-turn handoff reminder
At the end of every step, verification, or gate response, always print a **Next-Step Handoff** block naming the next ready step (`id`, `title`, `kind`, `implementer`, `verifier`), whether the next step continues inside the current **Gemini 4 Neon (High) Orchestrator** session via isolated `invoke_subagent` calls or requires a **fresh conversation + model switch to `Claude Opus 5.5`** (explicitly flagging same-model blind-spot risk when `Neon` verifies `Neon` and any `Neon`-verified `governance` step pinned to `G<n>`), and the exact prompt (or reply) for the human to run next.
