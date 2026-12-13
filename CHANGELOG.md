# Changelog

All notable changes to Wordie are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Changed

- Switched repository workflow from rewrite-phase step briefs (`S-xxx`) and locked-file manifests to lightweight maintenance mode (`AGENTS.md`, `CHANGELOG.md`, and streamlined CI).

## [3.0.0] - 2026-12-14

### Added

- Complete v3 desktop rewrite built on Electron, React 19, TypeScript (`strict`), SQLite (`better-sqlite3` + Kysely), and local ONNX embeddings (`paraphrase-multilingual-MiniLM-L12-v2`, `q8`).
- Unified 4-kind vocabulary card bank (`Useful Expressions`, `Daily Words`, `Glossary`, `Ready Versions`) with FTS5 + semantic vector search, custom glossary taxonomy, and self-contained `.wordie-backup.zip` backup/restore.
- Standard 4-button Anki SM-2 spaced-repetition revision (`Forgot`, `Hard`, `Good`, `Easy`), session undo, inline editing (`Ctrl+E`), and bounded LLM cloze prefetch.
- Two-pass Practice Rewrite pipeline with structured LLM validation, two-channel candidate retrieval, Pure Listener, and AI Version companions.
- Automatic v2→v3 database and asset upgrade on startup (retaining local API keys and SRS history).
- Cross-platform `electron-builder` packaging with bundled offline `q8` model and GitHub Releases workflow.
