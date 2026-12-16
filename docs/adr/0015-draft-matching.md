# ADR-0015 Duplicate checks during card creation

Accepted 2026-12-17

## Context

The former panel fetched random cards on empty input and embedded every edit. Generating a back side often hid exact matches by adding definition tokens.

## Decision

Derive literal search terms from the active draft. Search the local bank on input. Add local semantic retrieval once on successful generation. Pin exact matches, prefer the active kind and allow cross-kind results. Keep a bounded candidate list. The optional refinement request sends only the text and non-exact candidate expressions and meanings to the configured model. A validated subset of candidate IDs may reorder or remove those candidates. No card is written by matching.

Persist the switch in application settings, off by default. Enabling it refines current matches. Further typing never invokes the model. Ignore stale results and keep local matches visible on failure with a typed degradation notice.

## Trade-offs

The local limit bounds network cost but refinement cannot recover omitted candidates. Only explicit generation or enabling refinement incurs a model request. Empty input and all-exact results incur none.
