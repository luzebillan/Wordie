# Wordie v3: Guardrails for Gemini-Written Code

Status: **Accepted** (2026-10-29). Strictness levels approved by the project owner.
Enforcement timeline: until the Phase 3 tooling steps land, [M] rules are enforced by the verifier by hand. Once tooling exists, they are enforced by CI. See §7 and §8 for locked files and thresholds.

> [!IMPORTANT]
> Ground rule: **a rule that isn't checked by a machine is only a wish.** Every weakness below has a countermeasure, and each countermeasure is marked **[M]** (machine-checked by lint, type check or CI), **[S]** (made impossible by the architecture) or **[R]** (caught only by the verifier's judgment). The goal is to keep [R] items small and explicit.

---

## 1. Evidence: what Gemini Flash actually produced in v2

These numbers come from scanning the legacy code (`Wordie-legacy`, 17,187 lines of source) with [`evidence/scan_legacy.py`](evidence/scan_legacy.py) (`python docs/process/evidence/scan_legacy.py ../Wordie-legacy`).

| Signal | Count | Example |
|---|---|---|
| `any` type escapes | **180** | `practiceRewrite(text: string, settings: any, dbHandlers: any)` |
| `catch` blocks / **empty** catches | 152 / **29** | `catch {}`; `vector_db.ts` logs every error and carries on |
| `console.warn/error` used in place of real error handling | 67 | |
| Defensive defaults `\|\| []`, `\|\| ''`, `\|\| {}` | **153** | `(allCards \|\| []).filter(...)` right after `allCards` was already checked |
| Runtime `typeof` checks inside already-typed code | 84 | |
| Chains guessing which field name the LLM used | 11 | `ai.ts:718`: `c.term \|\| c.expression \|\| c.counterpart \|\| c.word \|\| c.english \|\| c.phrase \|\| c.translation \|\| c.title \|\| c.text` |
| Duplicate LLM-output repair/parse helpers | **10** | `extractJsonObject`, `extractJsonObjects`, `extractJsonArray`, `sanitizeLenientJson`, `escapeUnescapedControlCharsInJson`, … |
| Language guessed with `/[a-zA-Z]/.test()` instead of reading a typed field | 10 | `getCardTargetExpression` |
| Files over 400 lines | 15 | `ai.ts` 2,316; `GlossaryTaxonomyManager.tsx` 991 |
| Rewrite tests | **54, all green** | yet the feature returns the input unchanged (see W6) |

---

## 2. Weakness catalog

I've labeled each item **Observed** (it's in your codebase) or **Reported** (a commonly seen Gemini tendency, based on my judgment rather than a benchmark).

### W1. Defensive overkill (Observed, severe)
**What it looks like:** every value is null-checked, defaulted, `typeof`-checked and wrapped in try/catch, even when its type already guarantees it.
**Why it's harmful:** it hides real bugs (`|| []` turns "the database failed" into "no results"), buries the logic, and makes every code path look reachable.
**Countermeasures:**
- [S] **Validate at the edges, trust inside.** Untrusted data enters only through *boundary modules* (IPC handlers, LLM gateway, DB row mappers, file/network I/O). Each boundary parses input with zod into a strict type. Code inside receives only validated types.
- [M] `@typescript-eslint/no-unnecessary-condition`: fails any check against a value whose type says it can't be null or false. This is the key rule: once boundaries are typed, redundant defensive code **won't pass lint**.
- [M] `strict-boolean-expressions`, `prefer-nullish-coalescing`, `no-unnecessary-type-assertion`.
- [M] TypeScript `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`.

### W2. Swallowing errors and silent fallbacks (Observed, severe)
**What it looks like:** `catch { return [] }`, then a fallback, then a fallback of the fallback. Rewrite Channel C has a three-step fallback chain, and if nothing is found it falls back to "just take any cards".
**Why it's harmful:** the system *degrades silently*. Reports say "it works" while it actually runs on the fallback path. This is the main source of v2's whack-a-mole.
**Countermeasures:**
- [S] **Error model** (to be specified in a decision record): domain errors are a small, typed set. Boundaries convert raw errors into `Result<T, E>` or typed throws. The UI shows them. **Nothing below a boundary catches an error.**
- [S] **Fallbacks need a decision record.** An approved fallback must report itself in the result (`degraded: ['vector_search_unavailable']`) and have a test that triggers it.
- [M] Lint (`no-restricted-syntax`): empty `catch`, or a `catch` that returns `[]`, `null`, `''` or `{}`, is banned outside `**/boundary/**`.
- [M] `no-console` everywhere except the logger module.

### W3. Lenient parsing of LLM output (Observed, severe)
**What it looks like:** instead of making the LLM follow a schema, the code accepts any field name, any shape, markdown fences and stray quotes (W1 applied to LLM output). There are 10 repair helpers.
**Countermeasures:**
- [S] **One LLM gateway, one path:** `callStructured(promptId, input, zodSchema)`. If the response doesn't match the schema, the gateway makes one repair request that includes the validation error. If that fails too, it returns a typed error. That path is the only repair logic in the whole codebase.
- [S] Each prompt has exactly one response schema. With typed responses, alias chains **won't compile**, because properties like `c.counterpart` don't exist on the type.
- [M] Lint: `JSON.parse` is banned outside the gateway and boundaries.

### W4. Guessing from content instead of reading structure (Observed)
**What it looks like:** working out which field holds the English term with `/[a-zA-Z]/.test()`; splitting `front` on newlines or slashes.
**Countermeasures:**
- [S] The schema stores every meaningful part in its own typed column, with language codes. There is nothing left to guess.
- [M] Lint: regex literals that test for language (`[a-zA-Z]`, CJK ranges) are banned outside `text/lang/**`.

### W5. Patching symptoms where they appear (Observed, severe)
**What it looks like:** each bug report adds a branch, a regex, a prompt rule or a fallback at the spot where the symptom showed up. `ai.ts` grew to 2,316 lines this way. The Rewrite prompt has kept collecting rules.
**Countermeasures:**
- [S] **Bug protocol:** (1) add a failing test or test-set case that reproduces the bug; (2) write a root-cause note: *which contract or assumption was wrong*; (3) fix it at that layer. If the root cause lies in a contract, the step stops and escalates.
- [M] Size limits (`src/**` only, skipping blank lines and comments; `test/**` exempt per `S-808g`): file ≤ 500 lines (UI ≤ 400), function ≤ 80, cyclomatic complexity ≤ 12, nesting depth ≤ 3. **Anti-code-golfing rule:** never destructively compress code, abbreviate names, strip blank lines/comments, or burn repeated turns line-golfing to satisfy a line cap—either split cleanly into a cohesive module or stop immediately and escalate to the owner (special cases may be waived).
- [M] **Ratchet:** total lines and complexity per module are recorded. A step that grows a module beyond what its brief allows fails.
- [M] Prompt files are locked. Changing one requires test-set results attached to the step, and the test-set score can't go down.

### W6. Tests that only confirm what the code already does (Observed, severe)
**What it looks like:** in the legacy Rewrite tests, `globalThis.fetch` is mocked to return a hand-written LLM answer *that already contains the desired rewrite*, and the test then checks that the code parses it. 54 tests passed while the feature was broken. One test, "preserves text when no expressions fit", actually certifies the failure as correct behavior.
**Countermeasures:**
- [S] **Three test levels, each with its own rules:**
  1. *Unit* tests (pure logic): no mocks needed.
  2. *Contract* tests (parsers, gateway): may use hand-written LLM responses, but **must be labeled `parser` tests** and can't claim to test feature behavior.
  3. *Behavior* tests for LLM features: use **recorded real responses** (record/replay, captured from the real endpoint, locked) plus the **live test set** with its hidden part. Hand-written fake responses are banned here.
- [S] **Tests come first, from someone else (selective locking per `WORKFLOW.md` §2):** separate pre-implementation `test-author` + SHA-256 locked `S-xxxt` steps are mandatory for all algorithmic, data-integrity, boundary, and contract code (remaining: `S-505t`, `S-506t`, `S-601t`, `S-602t`, `S-603t`). Phase 6 UI page steps (`S-604`–`S-608`) combine implementation and tests under isolated verifier W6 review plus mandatory closeout SHA-256 test locking (`--lock-test`, machine-enforced by `scripts/check_scope.py` on `chore(orchestrator)` commits).
- [M] Lint: `vi.mock` of internal modules, assignments to `globalThis.fetch` and `vi.spyOn(globalThis, 'fetch')` are banned outside `test/harness/**`. `vitest/expect-expect`, `no-disabled-tests`, `no-focused-tests`.
- [M] **Mutation testing** (Stryker) on domain, retrieval, Rewrite and migration code, with a minimum score (start at 70%, ratchet up). Tests that check nothing score near zero.
- [M] Test-only branches in source (`NODE_ENV === 'test'`, `VITEST`) are banned.

### W7. Declaring work "done" too early, and inflated names (Observed)
**What it looks like:**
- v2's "CU-1 complete" left typed models next to an unchanged database.
- Commit titles promise "multi-channel RAG engine" and "ground-truth tagging".
- A test is called "integrates *verified* candidate", but nothing verifies anything.

**Countermeasures:**
- [S] A step is done when **CI is green and the verifier signs off on evidence**, never when the worker says so.
- [S] Each step's brief lists its acceptance checks as concrete commands with expected results. The verifier reruns them itself.
- [R] Verifier checklist: "Does any name, comment or commit message claim something the code doesn't do?"
- [S] **Source-cited numbers in ADRs and reports:** every measured number in `docs/adr/**`, `docs/spike/**`, or `docs/gates/**` must cite its machine-generated source (e.g., `stage2c.json → arms[1].passB.compositeScore`). Uncited or invented numbers fail verification.
- [M] Commit messages follow Conventional Commits, with a length limit and the step ID required (`feat(S-042): …`).

### W8. Duplicating instead of reusing (Observed)
**What it looks like:** 10 JSON helpers; the same normalization chain copied 6 times.
**Countermeasures:**
- [M] `jscpd` duplicate-code check (threshold ~3%, ratchet).
- [M] `knip`: unused exports, files and dependencies fail CI.
- [S] Each step brief includes a "reuse these" list of existing modules relevant to the task.
- [R] Verifier: "Does a helper with the same purpose already exist?" (the verifier must search, not guess).

### W9. Scope creep and unrelated edits (Reported)
**What it looks like:** "while I'm here" refactors, reformatting, renaming, deleting comments, touching files outside the task.
**Countermeasures:**
- [M] **Scope guard:** every step has a machine-readable brief (`docs/steps/S-xxx.yaml`) with `allowed_paths`. CI fails if the diff touches anything else.
- [M] Change budget per step: ≤ 5000 changed lines by default and for non-boundary Phase 6 UI page `build` steps (≤ 200 for routine contract-locked steps), set in the brief and machine-enforced as strict brief ceilings by `scripts/check_scope.py`.
- [M] Prettier formatting is enforced, so formatting noise can't hide inside diffs.

### W10. Losing instructions in long conversations and reverting decisions (Reported; matches your whack-a-mole experience)
**Countermeasures:**
- [S] Small steps (W9 budgets), one step per conversation, briefs that stand on their own.
- [S] Rules that a machine can check aren't left to memory: if the model forgets a rule, CI still enforces it.
- [M] The decision records' hard requirements are turned into lint or boundary rules wherever possible (e.g. dependency-cruiser bans `ui → db`).

### W11. Invented APIs and version mix-ups (Reported)
**What it looks like:** calling library methods that don't exist, or that belong to another major version (common with fast-moving libraries like transformers.js and Kysely).
**Countermeasures:**
- [M] The type check catches most of these at compile time.
- [M] Dependencies are pinned. `package.json` and the lockfile are locked: adding or upgrading a dependency needs a decision record or a dedicated step.
- [S] Briefs for steps that use a library include the relevant API excerpt for the *pinned* version.

### W12. Over-engineering (the "sledgehammer" case) (Reported; less common in v2, but appears when models are asked for "quality")
**What it looks like:** interfaces with only one implementation, factories, plugin systems, configuration options nobody asked for, generic types where a concrete one would do.
**Countermeasures:**
- [S] The architecture defines which extension points exist (for example, language-pair plugins). **No other abstractions without a decision record.**
- [M] `knip` catches unused exports and options. Exported symbols per module are capped by the brief.
- [R] Verifier: "Is there an abstraction, option or generic parameter the spec doesn't ask for?"

### W13. Noisy comments (Observed, mild)
**What it looks like:** emoji, `// FIXED:` and `// CU-2` changelog comments, comments that just restate the code, comments that are no longer true (e.g. "strictly no full-library blind scan" right above a full-library scan).
**Countermeasures:**
- [M] CI script: bans emoji, changelog/plan-ID markers and `TODO` without a step ID in source.
- [R] Verifier: "Is any comment false or out of date?" Comment policy: explain *why*, never *what*.

### W14. Gaming the guardrails themselves (Expected once the rules exist)
**What it looks like:** `eslint-disable`, `@ts-ignore`, editing thresholds, editing locked tests, moving code into an allowed folder to escape a rule.
**Countermeasures:**
- [M] `eslint-disable`, `@ts-ignore`, `@ts-expect-error` are allowed **zero** times in domain and service code. Elsewhere each needs a reason that cites a decision record, and the total is capped.
- [M] **Locked-file manifest:** lint, TypeScript and Stryker configs, CI workflows, thresholds, prompts, test-set data, locked tests and the manifest itself are recorded with SHA-256 hashes. Only steps marked `kind: governance` (Claude-approved) may change them.
- [M] The boundary folder allowlist is itself locked, so a worker can't escape a rule by declaring a new boundary.

---

## 3. CI gate order (each gate must pass before the next runs)

```mermaid
flowchart LR
    A["Scope guard<br/>allowed_paths, diff budget"] --> B["Locked-file manifest<br/>hash check"]
    B --> C["Type check<br/>strict"]
    C --> D["Lint<br/>typescript-eslint strict-type-checked<br/>+ custom bans"]
    D --> E["Architecture<br/>dependency-cruiser, knip, jscpd"]
    E --> F["Unit + contract tests"]
    F --> G["Mutation score<br/>core modules"]
    G --> H["Behavior tests<br/>record/replay"]
    H --> I["Test set<br/>visible + hidden<br/>(verifier only)"]
```

---

## 4. Proving the guardrails work before anything is built

You told me you can't judge these countermeasures yourself, so the rule set gets tested against **known-bad code**:

1. Build the lint and CI configuration first.
2. Run it against `Wordie-legacy`.
3. **Pass condition:** it must flag every pattern in §1: the 180 `any`, the 29 empty catches, the alias chains, the duplicate helpers, the oversized files, the tautological Rewrite tests (via the fetch-mock ban), and the language-sniffing regexes.
4. Any known pattern that isn't flagged is a gap in the rule set, and it gets fixed before v3 work starts.

The result is a single table, *pattern → caught yes/no*. You can check it without reading any code.

---

## 5. What this means for model assignment

| | Gemini 4 Neon (High) | Claude Opus 5.5 |
|---|---|---|
| May implement | All non-audit steps: routine contract-locked steps (`diff_budget` ≤ 200; `Hydrogen` optional manual backup), `test-author`, complex `build`/migration/retrieval (`diff_budget` ≤ 5000), Phase 6 UI pages (`diff_budget` ≤ 5000, strict UI ceiling), and `governance` / `ops` steps under brief constraints | Non-negotiable Phase Gate audits (`G3`–`G7`) and 3rd-rejection / contract escalations |
| Verifies | Every step in an isolated `invoke_subagent` (`TypeName: "self"`, `Model: "inherit"`, zero file edits verified by `git status --porcelain`). **`owner-waived` skipping is prohibited.** Any `governance` step verified by `Neon` is pinned into the next Phase Gate's mandatory `Opus` inspection list | Phase Gate audits (using Orchestrator's pre-packaged **Audit Dossier** to fit within one 5h quota window), mandatory re-audit of Neon-verified `governance` steps, random spot checks, and optional `governance` verification |

> [!WARNING]
> When `Neon` verifies `Neon`'s work, they share same-model blind spots. Strict `invoke_subagent` context isolation (no implementer narrative passed to the verifier), zero `owner-waived` bypasses, locked tests, mutation scores, the hidden test set, machine gates, and non-negotiable `Claude Opus 5.5` Phase Gates exist to catch what same-model review misses. The rules accept that **[R] items will sometimes slip through**; the [M] and [S] layers are designed so that such misses stay small and local.

---

## 6. Tradeoffs and limits

- **Speed:** these rules may cause CI retries early on, which is a deliberate trade: each failed loop costs Hydrogen quota, while a defect that gets through costs a v2-style release cycle.
- **Over-correction:** banning catches can push a model to crash on errors it could have recovered from. The error-model decision record defines what *should* be recovered and how; these rules only ban recovery that's *silent*.
- **What machines can't check:** whether a design is good, whether names are honest, whether comments are true. Those stay with the verifier and the Claude audits, and this document names each one explicitly.

---

## 7. Locked files

Only steps with `kind: governance` may modify these. From Phase 3 on, `governance/locked-manifest.json` stores a SHA-256 hash for each entry, and CI fails on any mismatch.

| Path (glob) | Why locked |
|---|---|
| `AGENTS.md`, `docs/process/**`, `docs/adr/**`, `docs/SPEC.md` | Rules and decisions |
| `governance/**` (manifest, thresholds, boundary allowlist) | Prevents loosening the guardrails (W14) |
| `eslint.config.*`, `tsconfig*.json`, `stryker.config.*`, `vitest.config.*`, `.dependency-cruiser.*`, `knip.*`, `.jscpd.json`, `.prettierrc*` | Tool configs |
| `.github/workflows/**` | CI itself |
| `scripts/check_*.py`, `docs/process/evidence/**` | Acceptance checkers; a worker must not edit the checker that grades it |
| `package.json` (`dependencies`, `devDependencies`, `scripts`), `package-lock.json` | W11: dependency control |
| `src/**/contracts/**` | Module and IPC contracts |
| `prompts/**` | W5: prompt changes need test-set evidence |
| `eval/**` (visible test set, recorded LLM fixtures) | W6 |
| Test files listed as locked by a `test-author` step | W6: tests first, written by someone else |

## 8. Initial thresholds

These values go into `governance/thresholds.json` in Phase 3. They can only be tightened, never loosened, except by a governance step with a written reason.

| Metric | Value |
|---|---|
| File length (`src/**`, skipping blanks/comments; `test/**` exempt) | ≤ 500 lines (UI components ≤ 400) |
| Function length (`src/**`, skipping blanks/comments; `test/**` exempt) | ≤ 80 lines |
| Cyclomatic complexity | ≤ 12 |
| Nesting depth | ≤ 3 |
| Diff budget per step | ≤ 5000 changed lines by default and for non-boundary Phase 6 UI page `build` steps (`≤ 200` for routine contract-locked steps), strict brief ceilings machine-enforced by `scripts/check_scope.py` |
| `eslint-disable` / `@ts-ignore` / `@ts-expect-error` | 0 in `domain/`, `services/`; elsewhere ≤ 5 total, each citing a decision record |
| Duplication (jscpd) | ≤ 3% |
| Mutation score (Stryker), core modules | ≥ 70% initially, ratcheting |
| Unused exports/files/dependencies (knip) | 0 |

> [!NOTE]
> **Threshold revision rationale (`S-507`):** `diffBudgetDefault` was raised from `400` to `800` and `diffBudgetUi` was added at `1200` (machine-enforced as strict brief ceilings by `scripts/check_scope.py`) to prevent artificial `a`/`b`/`c` step splits and orchestrator overhead on cohesive services and UI pages, while keeping `fileLinesMax ≤ 300`, `uiComponentLinesMax ≤ 250`, `functionLinesMax ≤ 60`, `cyclomaticComplexityMax ≤ 12`, `nestingDepthMax ≤ 3`, and monotonic test-file locking intact.
>
> **Threshold revision rationale (`S-608g`):** Per explicit owner directive, `diffBudgetDefault` and `diffBudgetUi` were raised to `5000` (machine-enforced by `scripts/check_scope.py`) to stop total-diff budget compression from degrading code readability or causing unproductive rewrite loops, while preserving structural guardrails and monotonic test-file locking.

> **Threshold revision rationale (`S-808g`):** Per explicit owner directive (Option A), `fileLinesMax` was raised from `300` to `500`, `uiComponentLinesMax` from `250` to `400`, and `functionLinesMax` from `60` to `80` (with `skipBlankLines: true, skipComments: true`), and `test/**` was exempted from `max-lines` / `max-lines-per-function`, while keeping `cyclomaticComplexityMax ≤ 12`, `nestingDepthMax ≤ 3`, `depcruise`, `knip`, `jscpd ≤ 3%`, and monotonic test-file locking intact. Agents must **never** destructively compress code or burn multiple turns line-golfing to fit a line cap; if a file genuinely exceeds the cap, either split it cleanly or stop and ask the owner for a waiver.
