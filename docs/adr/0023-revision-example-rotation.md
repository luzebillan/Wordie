# 0023 Revision example rotation

Amends ADR-0016, ADR-0018 and ADR-0019.

## Context

Taking the first three usable matches and rotating their order sends the same
evidence on every attempt when the excerpt limit is three. Requeuing invalidates
the exercise but does not change this selection.

## Decision

Request a [random sample](https://www.sketchengine.eu/documentation/methods-documentation/)
of up to 30 matches. Prefer unused contexts for the same card, then the
least recently selected ones. Keep local fingerprints of the last 30 selected
excerpts and 10 generated exercises per card. Reject repeated exercises through
the gateway's existing single repair attempt, including in AI-only mode.
A transient model retry keeps the same input. Preserve the maximum of one
to three excerpts per prompt. Invalidate the cached exercise after every grade
so later drills and future sessions in the same process also get fresh prompts.

Add a local cache table on opening a supported v3 database, with a cascading
foreign key to cards. Store normalized SHA-256 digests only. No archive format
change. Deleting a card, clearing data or replacing the library removes history.

Allow any nonnegative safe integer for lookahead, or null to prepare the entire
remaining queue. Keep the separate concurrency limit of 1–10.

## Trade-offs

Sampling may take longer for frequent expressions. Fingerprints survive restarts
but cannot detect paraphrases. Repeated model output may cost one repair request.
Unlimited lookahead may spend quota on exercises that are never opened.
