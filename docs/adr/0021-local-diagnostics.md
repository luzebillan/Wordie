# 0021 Local diagnostics

## Context

An updater, database, embedder, or LLM failure can reach the UI as a concise error.
Console output is unavailable after a packaged app restarts, and a single size-only
log file mixes months of sessions and versions together while risking rename lock
failures on Windows.

## Decision

Keep console logging and install a main-process sink before database startup.
Write daily JSONL files (`wordie-YYYY-MM-DD.jsonl`, rolling to `.2.jsonl`, `.3.jsonl`
past 2 MB without in-place renaming) under the profile's logs directory.
Prune files older than 14 days and enforce a 20 MB total cap on startup.
Emit one `App started` session header per launch carrying `sid`, version, platform,
arch, Electron runtime, packaged flag, and PID; subsequent lines record compact
`{ ts, level, sid, scope, event, ...fields }` entries.
Persist only known events and sanitized technical fields (including DB/backup/image
actions, `sqliteCode`, `degraded` reasons, all generation stages, and basename-only
stack frames). Omit raw messages, payloads, credentials, and full paths.
Expose `get-app-info` for Settings → About so version, runtime metadata, and log
folder stats are read directly from the main process without invoking the updater.

## Trade-offs

Synchronous appends for low-volume lifecycle, degraded, and failure events survive
abrupt exits with minimal main-thread overhead. Routine fast corpus lookups and
successful routine IPC stay at `debug` (console-only). Disable a failed sink and
warn once. Basename-only stack frames (`file.js:line:col`) preserve privacy while
keeping crashes traceable across bundled chunks.
