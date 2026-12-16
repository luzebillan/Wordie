# ADR-0014 Card authoring and image prompts

Accepted 2026-12-16

## Context

Useful Expressions examples persist in JSON and FTS, while the embedding uses expression and meaning. Generation currently changes user metadata. Daily Words accepts image cards but its generation endpoint accepts only text.

## Decision

On v3 open, remove the examples property and replace affected FTS rows in one transaction. Strip the retired property when reading prior backups. Keep the archive version, external files, other fields, review data and embeddings unchanged. The user owns register style and translation type.

Only an explicit Daily Words generation sends the attached image to the configured model. Accept a managed filename, validate and load it in the main process, and send structured multimodal content with the same image on schema repair. Surface failures without silently dropping the image.

## Trade-offs

The upgrade is irreversible for the active card payload. A v3 upgrade scans Useful Expressions once for each database unless marked complete. Image input requires a vision-capable endpoint and consumes additional tokens.
