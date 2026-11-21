# V3 Guardrail Verification Against `Wordie-legacy`

- **Date:** 2026-11-21
- **Legacy worktree:** `../Wordie-legacy` at `v2.3.0-1-gd5f8398` (read-only; verified untouched via `git -C ../Wordie-legacy status --porcelain`)
- **Reproduction:** `node docs/process/evidence/verify_legacy_guardrails.mjs ../Wordie-legacy`
- **Tools executed:** real v3 `eslint.config.mjs` (full type-checked ESLint across 71 files, 0 fatal parse errors, 5,474 errors), strict `tsc --noEmit` inheriting `tsconfig.base.json` (exit 2, 291 errors), and `jscpd` at v3's 3% threshold from `.jscpd.json` (exit 1, 4.53% duplication, 53 clones).

## Summary (`GUARDRAILS.md` §1 Pattern Coverage)

| Pattern (`GUARDRAILS.md` §1) | Legacy baseline (`scan_legacy.py`) | V3 Guardrail Tool & Rule(s) | Flagged Count / Example (`file:line`) | Caught |
| --- | --- | --- | --- | --- |
| `any` type escapes (W1) | 180 hits (175 lines) | ESLint `@typescript-eslint/no-explicit-any` + `no-unsafe-*` | 285 errors; 175/175 baseline lines (`electron/main/ai.ts:235`) | YES |
| `catch` blocks / empty catches & silent fallbacks (W2) | 152 / 29 empty / 7 silent | ESLint `no-empty`, `no-restricted-syntax` (`Empty catch`, `Silent fallback`, `try/catch` boundary ban) | 29/29 empty, 7/7 silent, 148 boundary `try`/`.catch()` (`electron/main/ai.ts:1847`) | YES |
| `console.warn` / `console.error` (W2) | 67 lines | ESLint `no-console` | 82 total; 67/67 baseline lines (`electron/main/ai.ts:552`) | YES |
| Defensive defaults `\|\| []`, `\|\| ''`, `\|\| {}` (W1) | 153 hits (149 lines) | ESLint `no-restricted-syntax` (`Defensive \|\|`), `prefer-nullish-coalescing`, `strict-boolean-expressions` | 153 errors; 149/149 baseline lines (`electron/main/ai.ts:326`) | YES |
| Runtime `typeof` checks in typed code (W1) | 84 hits (81 `===` lines) | ESLint `wordie/no-redundant-typeof`, `no-unnecessary-condition`, `no-explicit-any`, `no-unsafe-*` | 12 redundant/impossible across all `typeof` (`electron/main/ai.ts:1515`); 26/81 baseline `===` lines flagged by type-safety rules (5 redundant/impossible) | YES |
| Shotgun field-name alias chains (W3) | 11 matches (9 lines) | ESLint `wordie/no-shotgun-alias`, `no-unsafe-member-access`, `strict-boolean-expressions` | 9 errors; 9/9 baseline lines (`electron/main/ai.ts:718`) | YES |
| Duplicate LLM repair/parse helpers & normalize chains (W3/W8) | 10 helpers / 6 normalize chains | `jscpd` (threshold 3%), ESLint `no-restricted-syntax` (`No JSON.parse`), `max-lines-per-function`, `complexity` | `jscpd` 4.53% > 3% (exit 1, 53 clones incl. `ai.ts:1419-1436` vs `2190-2210`); 28 `JSON.parse` (`electron/main/ai.ts:372`) | YES |
| Language-sniffing regexes `/[a-zA-Z]/.test()` (W4) | 10 lines | ESLint `no-restricted-syntax` (`Language regex`) | 49 errors; 10/10 baseline lines (`electron/main/ai.ts:1726`) | YES |
| Oversized files > 400 lines (W5) | 15 files (`ai.ts` 2,316) | ESLint `max-lines` (300 / 250 UI) | 20 files flagged; 15/15 files > 400 lines (`electron/main/ai.ts`) | YES |
| Tautological Rewrite tests via `fetch` mocks (W6) | 54 green Rewrite tests | ESLint `no-restricted-syntax` (`No fetch mock (W6)`), `vitest/*` | 84 fetch mocks total; 42 in `test/practiceRewrite.test.ts` (`test/practiceRewrite.test.ts:44`) | YES |
| Noisy comments: changelog/plan-ID & emoji (W13) | 3 `//` plan-ID comments (6 UI string emojis) | ESLint `wordie/no-noisy-comments` | 6 changelog/plan-ID comments (`electron/main/db/init.ts:161`); comment emoji verified by probe | YES |

## Rule Gaps Discovered & Fixed in S-304 (`eslint.config.mjs`)

1. **Redundant/impossible `typeof` on typed values (W1):** `@typescript-eslint/no-unnecessary-condition` does not evaluate `typeof x === '...'` against the static TypeScript type of `x`, missing all 12 redundant/impossible typed `typeof` checks in `Wordie-legacy` (e.g., `electron/main/ai.ts:1515`, `src/utils/expressionMatcher.ts:225`, `electron/main/db/searchService.ts:214`, `src/components/NewCards/DailyWords.tsx:52`). Added type-aware rule `wordie/no-redundant-typeof` in `eslint.config.mjs` (flags redundant/impossible `typeof` on concrete types while permitting union and `unknown` narrowing).
2. **Typed shotgun alias chains with `??` (W3):** Legacy alias chains (`electron/main/ai.ts:718, 723-725, 2017, 2114`) were caught only because legacy operands were `any` or used `||`; typed optional-property chains using `??` (`c.a ?? c.b ?? c.d`) passed ESLint with 0 errors. Added type-aware `wordie/no-shotgun-alias` in `eslint.config.mjs` (bans 3+ distinct properties read from the same base object in a `||`/`??` chain while allowing cross-object fallback chains like `a.x ?? b.x ?? c.x` and pure `boolean` `||` disjunctions like `e.ctrlKey || e.metaKey || e.altKey`).
3. **`Object.defineProperty` / `Reflect.set` fetch-mock bypass (W6):** Tightened `mockBans` in `eslint.config.mjs` to ban `Object.defineProperty(globalThis|global|window, 'fetch', ...)` and `Reflect.set(globalThis|global|window, 'fetch', ...)` in addition to direct assignment, `vi.spyOn`, and `vi.stubGlobal`.
4. **W13 emoji note:** All 6 legacy emojis counted by `scan_legacy.py` (`DailyWords.tsx:250`, `Revision.tsx:362-364, 686, 699`) are UI JSX/string literals, not comments; `wordie/no-noisy-comments` stays comment-scoped per S-302 and is verified on comment emojis via the `comment-emoji` probe.

## Raw Machine Summary Output

```text
SUMMARY files=71 fatal=0 eslint_errors=5474 tsc_exit=2 tsc_errors=291 jscpd_exit=1 jscpd_pct=4.53% threshold=3% clones=53
PATTERN caught=YES flagged=285 | any type escapes (180) | 175/175 lines (electron/main/ai.ts:235)
PATTERN caught=YES flagged=184 | catch / empty catches (152 / 29) & silent fallbacks (7) | empty=29/29, silent=7, try=148 (electron/main/ai.ts:1847)
PATTERN caught=YES flagged=82 | console.warn/error (67) | 67/67 lines (electron/main/ai.ts:552)
PATTERN caught=YES flagged=153 | defensive defaults || [], || '', || {} (153) | 149/149 lines (electron/main/ai.ts:326)
PATTERN caught=YES flagged=12 | runtime typeof in typed code (84) | 12 redundant/impossible across all typeof (electron/main/ai.ts:1515); 26/81 baseline === lines flagged by type-safety rules (5 redundant/impossible)
PATTERN caught=YES flagged=9 | shotgun field-name alias chains (11) | 9/9 lines (electron/main/ai.ts:718)
PATTERN caught=YES flagged=53 | duplicate LLM helpers (10) & normalize chains (6) | jscpd=4.53% (>3%, exit=1, 53 clones), JSON.parse=28 (electron/main/ai.ts:372)
PATTERN caught=YES flagged=49 | language-sniffing regexes /[a-zA-Z]/.test() (10) | 10/10 lines (electron/main/ai.ts:1726)
PATTERN caught=YES flagged=20 | oversized files > 400 lines (15) | 15/15 files >400 lines (electron/main/ai.ts)
PATTERN caught=YES flagged=84 | tautological Rewrite tests via fetch mocks (54) | 42 in test/practiceRewrite.test.ts (test/practiceRewrite.test.ts:44), 84 total in test/
PATTERN caught=YES flagged=6 | W13 noisy comments (3 changelog/plan-ID) | 6 changelog/plan-ID comments (electron/main/db/init.ts:161); comment emoji verified by probe
PROBES passed=7/7 [redundant-typeof=OK, valid-union-typeof=OK, shotgun-alias-nullish=OK, cross-obj-nullish=OK, pure-bool-disjunction=OK, defineProperty-fetch=OK, comment-emoji=OK]
RESULT uncovered_gaps=0 failed_probes=0
```
