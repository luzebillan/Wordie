# ADR-0011: Limit Rewrite to Useful Expressions and expand the primary pool

- **Status:** Accepted
- **Date:** 2026-12-16
- **Supersedes:** ADR-0007 for Rewrite candidate eligibility and the primary pool limit only

## Context

The owner wants Rewrite to draw exclusively from Useful Expressions and give Pass B a larger selection. The previous primary pool held up to 30 cards across all kinds.

## Decision

Rewrite and single-card probes must select only `useful_expression` cards before ranking. Retrieval counts and per-query matches must reflect that same set. The primary path may send up to 100 distinct candidates to Pass B, retaining the initial 20 dense slots and existing synonym and overflow rules. The Q3 fallback keeps its independent 20-card limit. With no Useful Expressions, keep Pass A corrections and skip retrieval and Pass B.

## Consequences

Pass B can consume more input tokens. Scores from historical mixed-kind evaluations are not directly comparable. Other search features and embedding storage continue to cover all four kinds.
