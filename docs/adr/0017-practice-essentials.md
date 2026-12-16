# ADR-0017 Practice Essentials

Accepted 2026-12-17

## Context

The former listener response described tone and comprehension. Practice now needs a clean corrected draft with explanations limited to three types of errors.

## Decision

Replace the listener channel and prompt with practice-essentials. Ignore the retired override when loading saved settings, including backups. Continue to reject unknown prompt identifiers on save. Keep AI Version's existing wire format.

Return correctedText and a list of categorized issues with English explanations. Each anchor quotes the corrected text exactly, with a one-based occurrence for repeated text. For deletions use surviving context. An ambiguous reference remains unchanged. Compute locations locally, render overlapping ranges once with separate links and retain unlocated explanations without guessing. Copy uses the plain result string.

## Trade-offs

Surface anchors avoid model-generated offsets but may be missing or miscounted. The model decides which objective changes to make. The response schema constrains categories and shape, not linguistic correctness.
