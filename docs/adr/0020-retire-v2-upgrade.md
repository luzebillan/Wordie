# ADR-0020 Retire automatic v2 upgrades

Accepted 2026-12-17. Supersedes the v2 import decisions in ADR-0004, ADR-0005 and ADR-0009.

## Context

The active installation already runs v3. Keeping the converter on the startup path adds a second initialization flow and makes ordinary smoke tests depend on legacy formats.

## Decision

Inspect existing databases read-only before opening a writable connection or enabling WAL. Refuse legacy v2 and unsupported versions with an error and exit. Keep v3 schema maintenance and v3 backup restoration. Seed Electron tests directly through v3 repositories in a temporary directory.

## Trade-offs

This release cannot convert an old installation. Preserve original data and use an earlier migration-capable release on a separate copy if conversion is ever needed.
