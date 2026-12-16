# ADR-0013 Daily review statistics

Accepted 2026-12-16

## Context

Session memory loses first attempts on restart. Counting log rows counts retries, and hydrating the whole bank slows each grade.

## Decision

Use the local 03:00 day boundary and UTC timestamps. Aggregate one row per card with the earliest surviving grade ordered by timestamp and log ID. Only Forgot is incorrect. Count a card as completed when graded today and no longer due or waiting for a retry. Recover today's pending learning and relearning cards in Revision even before their scheduled minute. Compute first-try flags within the write transaction. Undo may restore only the latest entry for that card.

Ensure an additive covering index on review time, card and rating on v3 database open. Data and backup formats stay unchanged.

## Trade-offs

The index costs space and a write per grade. Reading the day's attempts avoids a historical flag rewrite. The dashboard still scans compact card metadata to produce per-kind totals.
