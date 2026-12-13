# ADR-0009: SQLite v3 schema, FTS5 indexing, backup archive format, and v2→v3 data mapping

- **Status:** Accepted (amended by `ADR-0010`: `review_logs` 4-rating check; response-time column removed)
- **Date:** 2026-11-11
- **Deciders:** Owner, Claude (`S-203`)
- **Supersedes:** none (completes the schema and FTS5 tokenizer open items in `ADR-0003` and specifies `BANK-1..3`, `SRCH-2`, `DATA-1`, `MIG-1..3`)

## Context

- In Wordie v2 (`docs/DATA_INVENTORY.md` §3), all four card kinds were overloaded into two free-text columns (`front`, `back`), forcing runtime code to split strings on `\n` or `/` and guess language with regexes (`GUARDRAILS.md` W4).
- `ADR-0003` selected SQLite (`better-sqlite3` + Kysely) with numbered SQL schema upgrades tracked by `db_meta.data_version` (starting at `3`, amended in `S-808` to eliminate collision with v2's `PRAGMA user_version`), a `1,536`-byte `Float32` embedding `BLOB` column (`ADR-0007`), and SQLite FTS5 handling CJK unigrams and Latin diacritics.
- `ADR-0005` established that v3 backups (`DATA-1`) bundle all tables plus `images/*` into a self-contained archive, and that v2→v3 data import reads `appdata-wordie/wordie.sqlite` (`1,066` cards, `598` `card_tags`, `3` `review_logs`, `9` `settings` rows; `DATA_INVENTORY.md:29-32`) and `appdata-wordie/config.json` (`11` keys; `DATA_INVENTORY.md:19`) directly without one-off workarounds for v2 backup bugs.

## Decision

### 1. SQLite Schema (`db_meta.data_version = 3`, `PRAGMA foreign_keys = ON`, `PRAGMA journal_mode = WAL`)

Every card's kind-specific payload is stored in a `zod`-validated JSON column `payload_json` alongside shared relational columns and canonical `expression` / `meaning` columns used to build the `C3` embedding string (`${expression} — ${meaning}`, `ADR-0007` §1) and `contentLemmas(expression)` without splitting strings on read:

```sql
CREATE TABLE cards (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  language_pair       TEXT    NOT NULL DEFAULT 'zh-en',
  kind                TEXT    NOT NULL CHECK (kind IN ('useful_expression', 'daily_word', 'glossary', 'ready_version')),
  expression          TEXT    NOT NULL, -- Canonical target-language text (C3 left side & RW-22 lemma source)
  meaning             TEXT    NOT NULL, -- Canonical gloss/prompt text (C3 right side)
  payload_json        TEXT    NOT NULL, -- Strict kind-keyed JSON validated by zod at boundary/db (BANK-3)
  style               TEXT    CHECK (style IS NULL OR style IN ('General', 'Formal', 'Informal', 'Academic', 'Spoken', 'Written')),
  syntactic_category  TEXT    CHECK (syntactic_category IS NULL OR syntactic_category IN ('Noun Phrase', 'Verb Phrase', 'Adjective Phrase', 'Sentence')),
  image_filename      TEXT    CHECK (image_filename IS NULL OR image_filename GLOB 'img_[0-9]*_*.*'),
  encounter_count     INTEGER NOT NULL DEFAULT 0 CHECK (encounter_count >= 0),
  use_count           INTEGER NOT NULL DEFAULT 0 CHECK (use_count >= 0),
  manual_review_count INTEGER NOT NULL DEFAULT 0 CHECK (manual_review_count >= 0),
  state               INTEGER NOT NULL DEFAULT 0 CHECK (state IN (0, 1, 2, 3)), -- 0: New, 1: Learning, 2: Review, 3: Relearning (ADR-0010)
  repetitions         INTEGER NOT NULL DEFAULT 0 CHECK (repetitions >= 0),
  interval_days       INTEGER NOT NULL DEFAULT 0 CHECK (interval_days >= 0),
  ease_factor         REAL    NOT NULL DEFAULT 2.5 CHECK (ease_factor >= 1.3),
  lapses              INTEGER NOT NULL DEFAULT 0 CHECK (lapses >= 0),
  next_review_date    TEXT    NOT NULL, -- UTC ISO-8601 (...Z)
  created_at          TEXT    NOT NULL, -- UTC ISO-8601 (...Z)
  updated_at          TEXT    NOT NULL, -- UTC ISO-8601 (...Z)
  embedding_blob      BLOB    NOT NULL CHECK (length(embedding_blob) = 1536) -- 384 x Float32 (1,536 bytes, ADR-0007)
);

CREATE INDEX idx_cards_kind_state_due ON cards (kind, state, next_review_date);
CREATE INDEX idx_cards_next_review    ON cards (next_review_date);

CREATE TABLE taxonomy_fields (
  domain     TEXT    NOT NULL,
  field      TEXT    NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (domain, field)
);

CREATE TABLE card_tags (
  card_id INTEGER NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
  domain  TEXT    NOT NULL,
  field   TEXT    NOT NULL,
  PRIMARY KEY (card_id, domain, field),
  FOREIGN KEY (domain, field) REFERENCES taxonomy_fields(domain, field) ON UPDATE CASCADE ON DELETE CASCADE
);

CREATE INDEX idx_card_tags_domain_field ON card_tags (domain, field);

CREATE TABLE review_logs (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  card_id             INTEGER NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
  rating              TEXT    NOT NULL CHECK (rating IN ('forgot', 'hard', 'good', 'easy')),
  is_correct          INTEGER NOT NULL CHECK (is_correct IN (0, 1)), -- 0 on 'forgot', 1 on 'hard'|'good'|'easy' (ADR-0010)
  is_first_try        INTEGER NOT NULL CHECK (is_first_try IN (0, 1)), -- 1 on first attempt in session, 0 after requeue (ADR-0010)
  reviewed_at         TEXT    NOT NULL, -- UTC ISO-8601 (...Z)
  previous_state_json TEXT    NOT NULL  -- zod-validated SRS snapshot for REV-3 undo
);

CREATE INDEX idx_review_logs_card_date ON review_logs (card_id, reviewed_at DESC);

CREATE TABLE settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL -- JSON-encoded value per setting key (SET-1..5)
);

CREATE TABLE db_meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL -- Tracks explicit `data_version` (starting at '3'; untouched by clear/import)
);

CREATE VIRTUAL TABLE cards_fts USING fts5 (
  segmented_text,
  tokenize = 'unicode61 remove_diacritics 2'
);
```

### 2. Kind-Specific `payload_json` & Canonical `expression` / `meaning` Mapping (`BANK-3`)

`boundary/db` parses `payload_json` with a discriminated-union `zod` schema on read and serializes it on write—no module ever splits strings on `\n` or `/`:

| `kind` | `payload_json` Shape (`BANK-3`) | Canonical `expression` | Canonical `meaning` |
|---|---|---|---|
| `'useful_expression'` | `{ kind: 'useful_expression', expression: string, definition: string, nuance?: string, examples?: string[], style: Style }` | `payload.expression` | `payload.definition` |
| `'daily_word'` | `{ kind: 'daily_word', promptZh?: string, candidates: [string, ...string[]], imageFilename?: string }` (requires `promptZh` or `imageFilename`) | `payload.candidates.join(' / ')` | `payload.promptZh ?? ''` |
| `'glossary'` | `{ kind: 'glossary', termCn: string, termEn: string, defCn: string, defEn: string }` | `payload.termEn` | `payload.defEn` |
| `'ready_version'` | `{ kind: 'ready_version', sourceZh: string, translationsEn: [string, ...string[]], syntacticCategory: SyntacticCategory }` | `payload.translationsEn.join(' / ')` | `payload.sourceZh` |

### 3. FTS5 Tokenizer & Pre-Segmentation Rule (`SRCH-2`, `ADR-0003`)

- `cards_fts` uses SQLite's built-in `unicode61 remove_diacritics 2` tokenizer (folding Latin diacritics such as `é` $\rightarrow$ `e`) with `rowid = cards.id`.
- Because `unicode61` treats contiguous CJK runs as single tokens, `LanguagePack.ftsTokens` (`src/text/lang/`) pre-segments text before inserting into `cards_fts.segmented_text` or building an `FTS5 MATCH` query: every CJK ideograph (`\p{Script=Han}`) is surrounded by spaces (producing CJK unigrams), joined with all fields of the card (`expression`, `meaning`, `termCn`, `defCn`, and `domain`/`field` tags).
- `cards_fts` is updated inside the same `boundary/db` transaction whenever a card or its tags change.

### 4. Self-Contained v3 Backup Archive Format (`DATA-1`, `ADR-0005`)

- `export-data` writes a `.wordie-backup.zip` (handled in `boundary/fs-archive`) containing:
  1. `manifest.json`: `{ dataVersion: 3, appVersion?: string, exportedAt: string, cardCount: number, tagCount: number, reviewLogCount: number, imageFiles: Array<{ filename: string; sha256: string }> }`.
  2. `data.json`: `{ cards: CardBackupRow[], taxonomyFields: TaxonomyFieldRow[], cardTags: CardTagRow[], reviewLogs: ReviewLogRow[], settings: NonSecretSettings }` (preserving `state`, `lapses`, `repetitions`, `interval_days`, `ease_factor`, and base64-encoded `embedding_blob`; omitting `aiKey` and `sketchEngineKey`).
  3. `images/img_<13-digit-ts>_<8-hex>.<ext>`: every referenced image file verified against its SHA-256 in `manifest.json`.
- `import-data` explicitly checks ZIP format and `manifest.dataVersion` (rejecting non-v3/legacy v2 backup files and incompatible future/unsupported versions with actionable messages) before validating `data.json` and all `images/*` hashes and replacing database tables and images atomically (leaving `db_meta` intact).

### 5. Seamless Startup v2→v3 Auto-Upgrade & Deterministic Data Mapping (`MIG-1..3`, `DATA_INVENTORY.md`)

When Wordie v3 launches against a `userData` directory whose `wordie.sqlite` contains legacy v2 tables without `db_meta.data_version`, main opens the window into `StartupUpgradeScreen` and atomically upgrades `wordie.sqlite` (`1,066` `cards`, `598` `card_tags`, `3` `review_logs`), `config.json`, and `images/` into a temporary v3 database before archiving legacy v2 files to `<userData>/v2-backup-<timestamp>/` and swapping the v3 database into place:

1. **Timestamps:** v2 `createdAt` / `updatedAt` strings (`'YYYY-MM-DD HH:MM:SS'`, `DATA_INVENTORY.md:234-235`) are converted to UTC ISO-8601 (`'YYYY-MM-DDTHH:MM:SS.000Z'`); `nextReviewDate` (`DATA_INVENTORY.md:233`) is already ISO-8601 UTC.
2. **Cards (`1,066` source rows $\rightarrow$ `1,064` imported cards + `2` skipped anomalies in `V2ImportReport`):**
   - **Preserved `id`:** Every imported card keeps its exact `wordie.sqlite` integer `id` (`1..1066` minus `{11, 725}`) so `eval/rewrite-visible.json`, `rewrite-hidden.json`, `card_tags`, and `review_logs` foreign keys stay aligned.
   - **`Useful Expressions` (`360` source $\rightarrow$ `360` imported; `DATA_INVENTORY.md:67,145-148`):** `front` $\rightarrow$ `expression`, `back.replace(/\s*\n\s*/g, ' ').trim()` $\rightarrow$ `definition` (normalizing the mid-sentence newline in `SQLite id = 413` and recording `id = 413` as `'normalized_newline'` in `V2ImportReport`), `style` $\rightarrow$ `style`.
   - **`Daily Words` (`248` source $\rightarrow$ `246` imported + `2` skipped; `DATA_INVENTORY.md:68,151-160,211-215`):**
     - `SQLite id = 11` (bracketed placeholder string in `front` with missing image file in empty `appdata-wordie/images/`) and `SQLite id = 725` (reversed `front`/`back` language) violate `BANK-3` invariants and are skipped with reasons `'image_only_missing_asset'` and `'reversed_language_fields'` in `V2ImportReport` (`ADR-0005`, `ADR-0006` §3).
     - For the `246` valid rows: `front` $\rightarrow$ `promptZh`; `back` is stored as `[back.trim()]` in `candidates` (never split on `'/'`, because v2's slash splitting corrupted phrases like `SQLite id = 10` and `636`; `DATA_INVENTORY.md:155`).
     - For the `186` remaining rows with a non-empty `imageUrl` (i.e. `187` total in `wordie.sqlite` minus skipped `id = 11`; `DATA_INVENTORY.md:116,211-215`) whose file is absent from `appdata-wordie/images/`, `image_filename` is set to `NULL` and all `187` missing-image cards are listed in `V2ImportReport.clearedImageRefs`.
   - **`Glossary` (`394` source $\rightarrow$ `394` imported; `DATA_INVENTORY.md:69,162-168`):** 2-line `front` splits on `\n` into `(termCn, termEn)`; 2-line `back` splits on `\n` into `(defCn, defEn)`. `SQLite id = 867` (`label = NULL`) imports with `0` tags and is recorded in `V2ImportReport.untaggedGlossaryIds = [867]`.
   - **`Ready Versions` (`64` source $\rightarrow$ `64` imported; `DATA_INVENTORY.md:70,170-172`):** `front` $\rightarrow$ `sourceZh`, `[back.trim()]` $\rightarrow$ `translationsEn`, `label` $\rightarrow$ `syntactic_category`.
3. **Taxonomy & Tags (`598` `card_tags` across `112` distinct `(domain, field)` pairs in `10` domains; `DATA_INVENTORY.md:178-184`):** Populate `taxonomy_fields` with all `112` distinct pairs and copy all `598` `card_tags` rows 1-to-1.
4. **Review Logs (`3` source rows $\rightarrow$ `2` imported + `1` skipped; `DATA_INVENTORY.md:186-190`):** `review_logs` rows `id = 1` (`cardId = 7`) and `id = 2` (`cardId = 10`) copy into v3 (mapping any v2 `'again'` rating to `'forgot'`, and intentionally dropping obsolete v2 `elapsedTime` per `ADR-0005` and `ADR-0010`); `id = 3` (`cardId = 11`, referencing skipped placeholder card `11`) is skipped and recorded in `V2ImportReport.skippedReviewLogIds = [3]`.
5. **Settings (`DATA_INVENTORY.md:192-209`):** Merge `wordie.sqlite` `settings` and `config.json` (with `config.json` taking precedence on overlapping keys `sketchEngineValidUntil` and `aiModel`), omitting legacy `semantic_model_version` and legacy timer/multiplier SRS knobs (`easyThreshold`, `goodThreshold`, `srsReward`, `srsPenalty`). Local in-place v2→v3 startup upgrade retains local `aiKey` and `sketchEngineKey` so upgrading users do not need to re-enter credentials, whereas exported `.wordie-backup.zip` archives continue stripping secrets.
6. **Embeddings & FTS5:** Regenerate `embedding_blob` (`1,536` bytes) for all `1,064` imported cards using `M1` on `C3` (`ADR-0007`) and populate `cards_fts`.

## Consequences

- **Zero runtime string splitting (`GUARDRAILS.md` W4):** Every card field is structured in `payload_json`, while `expression` and `meaning` are indexed columns.
- **Complete auditability (`MIG-1`):** `V2ImportReport` accounts for `1,064 + 2 = 1,066` cards, `598` tags, `2 + 1 = 3` review logs, `1` newline normalization (`413`), `1` untagged glossary card (`867`), and `187` missing image references.

## Alternatives considered

- **Separate SQLite table per card kind:** Rejected because cross-kind queries (`LIB-1`, `SRCH-2`, `REV-1`, in-memory vector scan) would require 4-way `UNION ALL` queries and split foreign keys on `review_logs`.
- **Splitting v2 `Daily Words` `back` on `'/'` during v2 import:** Rejected because `DATA_INVENTORY.md:155` proved `/` in v2 cards often scopes a single word inside a multi-word phrase (e.g. `SQLite id = 10`, `636`, `955`).
