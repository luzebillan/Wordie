# Verifier Checklist

Answer **every** item with `file:line` evidence, or `n/a: <reason>`. An answer without evidence counts as "not checked" and invalidates the verdict.
Your inputs are the brief, the diff and CI output. **Don't read the implementer's narrative before finishing this list.**

## A. Mechanics (rerun, don't trust)
1. Every `acceptance` command rerun by you, with output pasted. Do any differ from the brief's `expect`?
2. Does the diff touch any path outside `allowed_paths`? Is it within `diff_budget`?
3. Were any locked files, configs, thresholds, tests or prompts modified? (Allowed only if `kind: governance`.)
4. Any `eslint-disable`, `@ts-ignore`, `@ts-expect-error`, `.skip`, `.only`, deleted or weakened assertions?

## B. Gemini failure patterns (see GUARDRAILS.md W1–W14)
5. **W1 Defensive overkill:** null/typeof checks or defaults on values whose type already guarantees them?
6. **W2 Silent failure:** any `catch`, fallback or default path that hides an error instead of returning a typed error?
7. **W3/W4 Lenient parsing / guessing from content:** LLM output parsed outside the gateway? Field-name alias chains? Regex used to guess structure that the schema should provide?
8. **W5 Symptom patch:** for bug fixes, is there a root-cause note naming the wrong assumption, and is the fix at that layer?
9. **W6 Tests that prove nothing:** does any test assert on values the test itself injected (a mock returning the expected answer)? Would the test still pass if the feature's core logic were deleted?
10. **W7 Overclaiming / uncited numbers:** does any name, comment, test title or commit message claim something the code doesn't do? Does any ADR, spike report or gate doc state a measured number without citing its machine-generated source (e.g. JSON path)?
11. **W8 Duplication:** search the codebase. Does a helper with the same purpose already exist?
12. **W12 Over-engineering:** is there an interface, option, generic parameter or extension point that SPEC/decision records don't require?
13. **W13 Comments:** any false, outdated or "what"-style comment?

## C. Spec conformance
14. Does the behavior match `docs/SPEC.md` and the relevant decision records? Cite the requirement IDs.
15. Did the step do anything listed under `out_of_scope`?

## Verdict
```
VERDICT: approve | reject
DEFECTS:
  1. <checklist item #> <file:line> <what is wrong> <what the spec/guardrail requires>
```
