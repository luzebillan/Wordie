# ADR-0010: Explicit 4-Button Standard Anki SM-2 and Bounded Cloze Prefetch

- **Status:** Accepted
- **Date:** 2026-11-23
- **Deciders:** Owner, Neon (`S-308`, pending `G3` Opus audit)
- **Supersedes:** none (amends `ADR-0009` `review_logs` DDL, `SPEC.md` `REV-2`/`REV-4`/`REV-5`/`SET-3`, `ARCHITECTURE.md` §2/§6.3, and `CONTRACTS.md` §2/§4.2–4.4)

## Context

- After more than a month of real-world Wordie v2 usage, response-time auto-grading (`easyThreshold` / `goodThreshold` scaled by `srsReward` / `srsPenalty`) proved unreliable: thinking time conflates recall difficulty with distractions or reading a cloze prompt, distorting ease factors and intervals.
- On-demand Revision cloze generation adds multi-second LLM latency to every `Useful Expressions` card. In v2, Sketch Engine concordance lookups also frequently returned zero matched sentences; v3 uses LLM-only `generate-revision-cloze` (`CONTRACTS.md` §3.2) and needs non-blocking prefetching across the reference bank (`360` `Useful Expressions` in `DATA_INVENTORY.md:67`) without breaking queue shuffles, short-interval requeues, or `ADR-0008` error visibility.

## Decision

### 1. Explicit 4-Button Standard Anki SM-2 (No Response-Time Grading)

1. **Ratings & `SrsState` labels:** Revision must use the closed 4-button union `ReviewRating = 'forgot' | 'hard' | 'good' | 'easy'` (grades 1–4). Elapsed response time must not be used to compute SRS state, intervals, or ease. Canonical `SrsState` stage names are `0: New`, `1: Learning`, `2: Review`, and `3: Relearning` (never `Memorized`, which in v2 referred to daily reviewed count rather than `state === 3`).
2. **Learning / Relearning transitions (`state` in `{0, 1, 3}`):**
   - `forgot`: `state = (state === 3 ? 3 : 1)`, `repetitions = 0`, `nextReviewDate = now + 1m`, `requeueInSession = true`.
   - `hard`: `state = (state === 3 ? 3 : 1)`, `nextReviewDate = now + 5m`, `requeueInSession = true`.
   - `good`: `state = 2`, `intervalDays = 1`, `repetitions += 1`, `nextReviewDate = logicalDayAt3AM(now, 1)`, `requeueInSession = false`.
   - `easy`: `state = 2`, `intervalDays = applyFuzz(4, rng)`, `easeFactor += 0.15`, `repetitions += 1`, `nextReviewDate = logicalDayAt3AM(now, intervalDays)`, `requeueInSession = false`.
3. **Review transitions (`state === 2`):**
   - `forgot`: `state = 3`, `lapses += 1`, `easeFactor = max(1.3, easeFactor - 0.20)`, `intervalDays = 0`, `repetitions = 0`, `nextReviewDate = now + 10m`, `requeueInSession = true`.
   - `hard`: `easeFactor = max(1.3, easeFactor - 0.15)`, `intervalDays = applyFuzz(max(intervalDays + 1, round(intervalDays * 1.2)), rng)`, `repetitions += 1`, `nextReviewDate = logicalDayAt3AM(now, intervalDays)`, `requeueInSession = false`.
   - `good`: `intervalDays = applyFuzz(max(intervalDays + 1, round(intervalDays * easeFactor)), rng)`, `repetitions += 1`, `nextReviewDate = logicalDayAt3AM(now, intervalDays)`, `requeueInSession = false`.
   - `easy`: `easeFactor += 0.15`, `intervalDays = applyFuzz(max(intervalDays + 1, round(intervalDays * easeFactor * 1.3)), rng)`, `repetitions += 1`, `nextReviewDate = logicalDayAt3AM(now, intervalDays)`, `requeueInSession = false`.
4. **Logical day cutoff (`03:00` local time):** `logicalDayAt3AM(now, intervalDays)` treats local hours `< 3` as the previous calendar day before adding `intervalDays`, then sets local time to `03:00:00.000` (stored as UTC ISO-8601 `...Z`).
5. **Standard Anki fuzz:** `applyFuzz(ivl, rng)` must leave `ivl < 2` unchanged; choose from `[2, 3]` for `ivl === 2`; apply `±round(0.25 * ivl)` for `ivl < 7`, `±max(2, round(0.15 * ivl))` for `ivl < 30`, and `±max(4, round(0.05 * ivl))` for `ivl >= 30`, clamped to `>= 1`. Pure `src/domain/srs/` functions must accept an injected `rng: () => number` for deterministic unit and Stryker mutation tests.
6. **Shortcuts:** `Space` (`revision.flip`) flips the card when the front is shown and submits `'good'` when the answer is revealed. When the answer is revealed, `F` (`revision.forget`), `H` (`revision.hard`), and `E` (`revision.easy`) submit their respective ratings. Inline quick-edit (`revision.edit`) moves from `E` to `Ctrl+E`.
7. **Settings & schema:** `easyThreshold`, `goodThreshold`, `srsReward`, and `srsPenalty` must be removed from `AppSettings`. `ADR-0009` `review_logs` DDL checks `rating IN ('forgot', 'hard', 'good', 'easy')` and removes the response-time column entirely so v3 carries zero permanently-NULL legacy columns (`ADR-0005`), intentionally omitting v2's obsolete `elapsedTime` on import (`DATA_INVENTORY.md:186-190`). For 4-button SM-2 writes to `review_logs`, `is_correct = 0` when `rating === 'forgot'` and `1` when `rating` is `'hard' | 'good' | 'easy'`; `is_first_try = 1` on a card's first review attempt in the current session and `0` on subsequent in-session requeue attempts.

### 2. Option 1+ Bounded Lookahead LLM-Only Cloze Prefetch

See ADR-0016 for corpus assistance and ADR-0018 for the current window and concurrency rules.

1. **LLM-only generation:** Revision cloze generation must use `callStructured('generate-revision-cloze', ...)` (`CONTRACTS.md` §3.2) exclusively without any Sketch Engine concordance dependency, eliminating zero-match concordance misses.
2. **In-memory cache (zero SQLite schema changes):** `revision-service` owns an in-memory cache keyed by `(cardId, epoch)` storing `RevisionClozeEntry` (`pending` | `ready` | `failed`).
3. **Lazy bounded lookahead (`K = 3`, concurrency `<= 2`):** Prefetching starts lazily when entering Revision via `sync-revision-prefetch`. The active `useful_expression` card runs at priority `0`; the background worker prefetches up to the next `K = 3` uncached upcoming `useful_expression` cards with max concurrency `2`, pushing updates over `revision-cloze-event`.
4. **Shuffle-safe:** Cached entries survive queue shuffles (`REV-3`). After a shuffle or queue advance, the renderer invokes `sync-revision-prefetch` with the updated upcoming card order; the worker retains valid cached entries and targets only the next `3` uncached `useful_expression` cards.
5. **Requeue-safe:** When `review-card` returns `requeueInSession = true` for a `useful_expression` card (re-inserted ~4 slots ahead in the session queue), `revision-service` must increment that card's `epoch` and invalidate its cached cloze so a fresh cloze is pre-generated before the user reaches it again.
6. **Non-disruptive error isolation & circuit-breaker (`ADR-0008`):** No silent fallbacks are permitted.
   - A failed card stores its typed `DomainError` (`status: 'failed'`) and the background worker advances immediately to the next card.
   - Each prefetch request uses a bounded timeout plus at most `1` transient retry for timeout or HTTP `5xx`.
   - On `LLM_UNCONFIGURED` or `LLM_UNREACHABLE` with HTTP `401`/`402`/`403`/`429` (post-retry), the circuit-breaker pauses background prefetching immediately, emits `{ type: 'circuit-paused', error }`, and resumes only on explicit user action (`sync-revision-prefetch` with `resumePaused: true`, emitting `{ type: 'circuit-resumed' }`).
   - Reaching a failed card renders its typed `DomainError` with three explicit user actions: **Retry** (`generate-revision-cloze` with `forceRegenerate: true`), **Review without cloze** (user-triggered plain-card reveal), and **Skip**.
7. **New cards & session reloads:** Reloading due cards on app restart or via "Review New Cards" after completing a session feeds `get-due-cards` directly into `sync-revision-prefetch`.

## Consequences

- **Predictable scheduling:** Users control recall grading explicitly using standard Anki SM-2 without timer distortion or hidden tuning knobs.
- **Responsive cloze UX with bounded quota:** Upcoming `Useful Expressions` clozes are ready before arrival without startup stalls, SQLite schema churn, or runaway API calls.
- **Machine-checked compliance:** Hash-locked `src/shared/contracts/{settings,ipc}.ts` enforce the 4-rating contract, 24 `ShortcutId`s, 15 `AppSettings`, and 44 IPC channels; Phase 5 `S-505t`/`S-505a`/`S-505b` enforce deterministic SM-2, fuzz, requeue epoch invalidation, and circuit-breaker behavior with Stryker >= 70%.

## Alternatives considered

- **Retaining response-time auto-grading:** Rejected by the owner after 1+ month of real usage because reading latency and brief interruptions corrupt ease and intervals.
- **Option 2 (Full-queue blocking pre-generation on app startup with separate 2nd queue):** Rejected because pre-generating clozes across up to `360` `Useful Expressions` (`DATA_INVENTORY.md:67`) causes multi-minute startup blocks, wastes API quota when the user is not reviewing, risks head-of-line stalls on failures, and breaks short-interval relearning spacing.
