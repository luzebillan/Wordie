# ADR-0006: Practice Rewrite test-set design, metrics, and visible/hidden split

- **Status:** Accepted
- **Date:** 2026-10-29
- **Deciders:** Project owner, Claude (recorded by Argon in S-007)
- **Supersedes:** none

## Context
- In Wordie v2 (`docs/process/GUARDRAILS.md` §1, W6), 54 Rewrite tests mocked `fetch` with hand-written responses and passed while the live feature returned unchanged text or no-op edits (`"China" → "China"`, `docs/SPEC.md` `RW-E1`).
- `docs/SPEC.md` §5 (`RW-1`..`RW-25`, `RW-E1`, `RW-E2`) and `ADR-0002` specify Practice → Rewrite as a two-pass structured-edit pipeline:
  - **Pass A (`RW-10`..`RW-12`):** fixes clear spelling, grammar, punctuation, and broken-fragment errors without stylistic rephrasing.
  - **Pass B (`RW-20`..`RW-25`):** proposes structured vocabulary edits `{span, replacement, cardId, explanation}` on the corrected text, retrieved by meaning rather than shared surface words (`RW-22`), validated deterministically (`RW-21`), and prioritizing precision over edit count (`RW-23`).
- Step S-008 will generate the evaluation dataset from the archived v2 SQLite database (`wordie.sqlite`, `1,066` cards per `docs/DATA_INVENTORY.md`), and Phase 1 (`S-101`/`S-102`) will benchmark candidate retrieval strategies on it. A locked schema, sampling protocol, split policy, and scoring formula are required first.

## Decision

### 1. Case Schema (`eval/case-schema.json`)
- Both evaluation files—`eval/rewrite-visible.json` (in-repo) and `C:\Users\luzeb\Documents\wordie-holdout\rewrite-hidden.json` (holdout outside repo per `WORKFLOW.md` §6 and `ADR-0005`)—**must** validate against `eval/case-schema.json` (root JSON array of case objects).
- Every test case object **must** contain:
  - `id`: `'RW-VIS-001'`..`'RW-VIS-050'` (visible) or `'RW-HID-001'`..`'RW-HID-050'` (hidden).
  - `split`: `'visible' | 'hidden'`.
  - `category`: `'positive_fit' | 'collision_trap' | 'zero_fit' | 'real_regression'`.
  - `draft`: raw user-typed English text passed to Pass A.
  - `cleanDraft`: reference corrected English text. Used as ground truth for Pass A (`RW-10`..`RW-12`) and as direct input when evaluating Phase 1 retrieval (`S-102`) or Pass B (`RW-20`..`RW-25`) in isolation so Pass A variance never confounds retrieval or Pass B metrics.
  - `expectedCorrections`: array of `{span, acceptableReplacements, errorType: 'grammar' | 'spelling' | 'punctuation' | 'fragment'}` (`[]` when `draft == cleanDraft`).
  - `acceptableEdits`: array of `{targetSpan, acceptableCardIds, referenceReplacements, cardKind: 'useful_expression' | 'daily_word' | 'glossary' | 'ready_version'}` (`[]` for `zero_fit` and pure `collision_trap` cases). All card IDs refer to `appdata-wordie/wordie.sqlite` (`1..1066`).
  - `forbiddenCardIds`: array of SQLite card IDs that **must not** be proposed (e.g., `198` `'(China) hand'` on literal `"China"`).
  - `notes`: provenance and linguistic rationale.

### 2. Visible / Hidden Split & Category Quotas
- **Scale:** 100 cases total: **50 visible** in `eval/rewrite-visible.json` (committed and hash-locked in Phase 3) and **50 hidden** in `C:\Users\luzeb\Documents\wordie-holdout\rewrite-hidden.json` (never committed, quoted in briefs, or read by implementers; run only by verifiers/auditors on steps tagged `uses_holdout: true`).
- **Distribution per 50-case split:**

| Functional Slot | `category` tag in Visible (`50`) | `category` tag in Hidden (`50`) | Card-Kind / Scenario Breakdown |
|---|---|---|---|
| **Positive vocabulary fit (`30`)** | `29` `positive_fit` + `1` `real_regression` (`RW-E2`) | `30` `positive_fit` | Stratified across `wordie.sqlite` kinds: `12` `useful_expression`, `8` `daily_word`, `6` `glossary`, `4` `ready_version` per split. |
| **Surface-word collision trap (`10`)** | `9` `collision_trap` + `1` `real_regression` (`RW-E1`) | `10` `collision_trap` | Draft contains literal words overlapping a card's surface tokens where the card's meaning does not fit (`forbiddenCardIds` non-empty, `acceptableEdits = []`). |
| **Zero-fit draft (`10`)** | `10` `zero_fit` | `10` `zero_fit` | Natural drafts whose concepts have no matching expression in the 1,066-card bank (`acceptableEdits = []`), testing `RW-23`. |

### 3. Generation Method & Deterministic Invariants (S-008 / S-009)
- **Usable card pool:** Copy `wordie.sqlite` (`1,066` cards) to a temporary directory (`ADR-0005`). Exclude the 2 anomalous rows documented in `DATA_INVENTORY.md` §3 and `SPEC.md` `MIG-3`—`SQLite id = 11` (`'[Image Only]'`) and `SQLite id = 725` (reversed `'son-in-law'` / `'女婿'`)—leaving **1,064 eligible target cards** (`360` `useful_expression`, `246` `daily_word`, `394` `glossary`, `64` `ready_version`). Candidate retrieval during evaluation still searches the full migrated card bank.
- **Disjoint target-card partitioning:** Using fixed PRNG seed `20261029`, stratified-sample target cards and partition them disjointly between `visible` and `hidden` so **zero `acceptableCardIds` appear in both splits**. This prevents prompt or retrieval tuning on `eval/rewrite-visible.json` from memorizing target cards in `rewrite-hidden.json`.
- **Reverse-paraphrase synthesis (`positive_fit`):**
  1. Sample 1–2 target cards for the case.
  2. Write a coherent 2–4 sentence paragraph (`goldText`) where the card's English expression fits naturally.
  3. Replace the expression with a plain, lower-register paraphrase (`targetSpan`) that preserves contextual meaning (`RW-21`d) while sharing **zero content lemmas** with the card's expression (`RW-22`), yielding `cleanDraft`.
  4. In exactly 25 of the 50 cases per split (~50%), inject 1–3 realistic typing errors (`grammar`, `spelling`, `punctuation`, `fragment`) to form `draft` and populate `expectedCorrections`; in the other 25 cases, set `draft = cleanDraft` and `expectedCorrections = []`.
- **Mandatory `real_regression` cases in `eval/rewrite-visible.json`:**
  - `RW-VIS-001` (`RW-E1`): Draft discussing `"China"` literally; `forbiddenCardIds: [198]` (`'(China) hand'`), `acceptableEdits: []`.
  - `RW-VIS-002` (`RW-E2`): Exact user draft from `SPEC.md` `RW-E2` (`"Air pollution is not only worrying Beijing recently..."`), with `expectedCorrections` for `"hit hardest"`, `"pm 2 . 5"`, `"not having a and air pollution"`, and `"been everywhere"`, plus `acceptableEdits` for `"neglect"` and spreading pollution mapped to their verified `wordie.sqlite` card IDs.
- **Machine-checked S-008 invariants:**
  1. Both JSON files validate against `eval/case-schema.json`.
  2. Every `expectedCorrections[i].span` is an exact substring of `draft`; `expectedCorrections == []` iff `draft == cleanDraft`.
  3. Every `acceptableEdits[i].targetSpan` is an exact substring of `cleanDraft`.
  4. Every card ID in `acceptableCardIds` and `forbiddenCardIds` exists in `wordie.sqlite` (`1..1066`) and is not in `{11, 725}`.
  5. Disjoint splits: `set(visible.acceptableCardIds) ∩ set(hidden.acceptableCardIds) == ∅`.
  6. `RW-22` non-overlap: for every `acceptableEdits[i]`, no target card expression (or content lemma) appears inside `targetSpan`.
- **Human spot-check (`S-009`):** Before Phase Gate `G0`, the owner inspects 20 sampled cases (10 visible, 10 hidden) and rejects any unnatural paraphrase or dubious card fit.

### 4. Metrics, Thresholds & Composite Gate Score
- **Candidate Retrieval (`S-101`/`S-102` spike, run on `cleanDraft`):**
  - `Recall@K` ($K \in \{5, 10, 20\}$): fraction of `acceptableEdits` across positive cases where at least one `acceptableCardIds` entry is in top-$K$ candidates. Target: `Recall@20 >= 0.75`.
  - `TrapLeakRate@K` ($K \in \{5, 10, 20\}$): fraction of `forbiddenCardIds` appearing in top-$K$ candidates after `RW-22` surface-overlap filtering.
  - `Retrieval p95 latency`: `<= 150 ms` per draft on local CPU.
- **Pass A (`RW-10`..`RW-12`, run on `draft`):**
  - `CorrectionRecall`: fraction of `expectedCorrections` spans fixed with an acceptable replacement (`>= 0.85`).
  - `FalseCorrectionRate`: fraction of clean sentences in `draft == cleanDraft` cases modified by Pass A (`<= 0.05`).
- **Pass B (`RW-20`..`RW-25`, run on `cleanDraft` and end-to-end):**
  - `DeterministicValidationRate`: `100%` hard gate (`RW-21`a–c span existence, non-no-op, inflected card form; `RW-22` no surface-word overlap).
  - `Precision` (primary metric, `RW-23`): fraction of surfaced `kind: vocabulary` edits across the 50-case split that match an `acceptableEdits` span and `acceptableCardIds` while preserving meaning (`RW-21`d). **Hard threshold: `Precision >= 0.80` (80%).**
  - `VocabularyRecall`: fraction of ground-truth `acceptableEdits` that receive a valid matching edit. **Threshold: `>= 0.50` (50%).**
  - `TrapViolationRate`: fraction of `collision_trap` / `RW-E1` cases surfacing any `forbiddenCardIds` or no-op edit. **Hard gate: `0%`.**
  - `ZeroFitFalsePositiveRate`: fraction of `zero_fit` cases surfacing $\ge 1$ vocabulary edit (`RW-23`). **Threshold: `<= 0.15` (15%).**
- **Composite Gate Score (`0–100`, `PHASE_GATE_TEMPLATE.md`):**
  $$\text{Score} = 100 \times \bigl(0.50 \cdot \text{Precision} + 0.20 \cdot \text{VocabularyRecall} + 0.15 \cdot (1 - \text{ZeroFitFalsePositiveRate}) + 0.15 \cdot \text{CorrectionRecall}\bigr)$$
  forced to `0` if `TrapViolationRate > 0` or `DeterministicValidationRate < 1.0`. Both splits must achieve `Score >= 75.0`, and per `PHASE_GATE_TEMPLATE.md`, the hidden score must be within **10 points** of the visible score.

## Consequences
- S-008 can generate and self-verify both splits deterministically without ambiguity.
- Phase 1 (`S-102`) measures `Recall@K` on `cleanDraft` independently of LLM generation, while Phase 5/6 grades Pass A and Pass B against hard `Precision` and `TrapViolationRate` gates.

## Alternatives considered
- **Single visible dataset without holdout:** rejected (`WORKFLOW.md` §6); prompts and retrieval thresholds could overfit the visible cases.
- **Evaluating free-form rewritten paragraphs with BLEU/ROUGE:** rejected (`ADR-0002`); overlap metrics reward unchanged text and cannot verify card-level `RW-21` compliance.
