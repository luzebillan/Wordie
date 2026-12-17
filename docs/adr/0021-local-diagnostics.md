# 0021 Local diagnostics

## Context

An updater exception can reach the UI as a generic IPC error. Console output is
usually unavailable after a packaged app restarts.

## Decision

Keep console logging and install a main-process sink before database startup.
Write bounded JSON lines under the profile's logs directory. Persist only known
events and selected technical fields. Omit raw messages, payloads and paths.
Allow the renderer to request opening this fixed directory without supplying a path.

## Trade-offs

Synchronous writes for low-volume lifecycle and failure events survive abrupt
exits but can briefly block the main thread. Skip progress ticks and successful
routine IPC. Disable a failed sink and warn once. Retain five 2 MB files locally.
Sanitized exception categories and frame coordinates sacrifice some detail for privacy.
