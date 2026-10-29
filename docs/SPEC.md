# Wordie v3 Product Specification

Status: **Skeleton.** Sections marked _TBD_ are filled by step S-006 using the feature inventory (S-004) and the data inventory (S-005).
Requirement IDs (`RW-1`, `LIB-3`, …) are stable: tests, decision records and verifier reports cite them. Never renumber; deprecate instead.

## 0. Product summary

Wordie is a personal, offline-first desktop app for building and actively using a foreign-language vocabulary bank. The user collects expressions (idioms, collocations, terms, scenario words), reviews them with spaced repetition, and practices using them in writing.

- **Language pairs:** Chinese ↔ English at launch. The architecture must support other pairs (Chinese ↔ French next) without schema changes (see ADR-0003).
- **Users:** a single local user. No accounts, no sync in v3.0.
- **LLM:** a user-configured, OpenAI-compatible endpoint (currently `https://bboluo.com/v1`, model `gemini-3.8-flash`). The app must work, in degraded but declared form, when the LLM is unreachable.

## 1. Card bank (`BANK`): _TBD (S-006)_

## 2. Library and search (`LIB`, `SRCH`): _TBD (S-006)_

## 3. Revision / spaced repetition (`REV`): _TBD (S-006)_

## 4. New-card creation flows (`NEW`): _TBD (S-006)_

## 5. Practice → Rewrite (`RW`)

**Purpose:** an *active vocabulary polisher*. Given a draft the user typed, propose edits that replace parts of the draft with expressions from the user's own card bank, so the user practices using vocabulary they've collected.

### Input
- **RW-1** Input is text the user typed. The user is responsible for its basic quality. Wordie does not special-case speech-to-text transcripts.
- **RW-2** Input language is the target language of a language pair (English at launch).

### Pass A: essential auto-correct
- **RW-10** Before vocabulary polishing, an auto-correct pass fixes **clear errors only**: spelling, grammar, agreement, missing or duplicated words, broken punctuation. It does not rephrase for style and does not insert vocabulary-bank expressions.
- **RW-11** Each correction is reported as a separate edit (`kind: correction`), shown to the user as distinct from vocabulary edits.
- **RW-12** Pass B works on the corrected text.

### Pass B: vocabulary polishing
- **RW-20** Output is a **list of edits**, each `{span in the corrected text, replacement, cardId, explanation}`. It is never a free-form rewritten text that the app then has to reverse-engineer.
- **RW-21** Every vocabulary edit must, after code validation:
  - (a) refer to a span that exists in the corrected text;
  - (b) change the text (no-op edits are rejected);
  - (c) contain a recognizable form of the card's expression (inflection allowed);
  - (d) preserve the meaning of the span in its context.
- **RW-22** Candidate expressions are found by **meaning** (what the draft is trying to say ↔ what the expression means), not by shared surface words. An expression whose words already appear in the span is not a candidate for that span.
- **RW-23** Precision matters more than the number of edits. Zero edits is a valid result when no card fits. The user is then told why ("no expressions in your bank fit this draft"), and an empty result never looks the same as a failure.
- **RW-24** Failures (LLM unreachable, invalid response after one repair attempt) are shown as errors and never presented as "no changes".
- **RW-25** Edits are displayed inline, highlighted, and linked to their card. _UI details: TBD (S-006)._

### Acceptance examples
- **RW-E1 (regression, from the v2.3 bug report):** the bank contains `(China) hand`, and the draft contains "China". Required: no edit replaces "China" with "China" or any other no-op. `(China) hand` may only be used if the draft actually talks about an expert on China.
- **RW-E2 (real user draft, typed):**
  > Air pollution is not only worrying Beijing recently from the central North to the southeast of China. Everywhere seems to be covered with smoke. Generally speaking, air pollution hit hardest in winter. However, MR. Fog, MR. Smog, the pollution of pm 2 . 5, gets clearer and clearer. Pollution cannot be contained. Therefore, everyone might be at risk. We can no longer neglect the impact to our air quality of the cars, chimneys and the ashes, not having a and air pollution in our place doesn't mean that we are immune from it. The impact of pm 2 . 5 been everywhere and affecting everyone.

  Required:
  - Pass A fixes clear errors (e.g. "hit hardest" → "hits hardest", "been everywhere" → "has been everywhere", "pm 2 . 5" → "PM2.5", and the broken fragment "not having a and air pollution").
  - Pass B makes only edits that satisfy RW-21. Plausible card uses (from a keyword scan, to be confirmed by the search spike): "brush off" (#977) for "neglect"; "mushroom" (#1449) for spreading pollution.
  - Few edits is acceptable. Wrong edits are not.

## 6. Daily Words, Glossary, Ready Versions: _TBD (S-006)_

## 7. Settings (`SET`): _TBD (S-006)_

## 8. Data migration from v2 (`MIG`): _TBD (S-005, S-006)_
- **MIG-1** All v2 cards, taxonomy tags, review history and settings are migrated from the archived v2 data (ADR-0004). Nothing is silently dropped: every source row is either migrated or listed in a migration report with a reason.
