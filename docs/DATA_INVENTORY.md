# Wordie v2 Data Inventory & Reconciliation (`S-005`)

All counts, distributions, hashes, and row IDs in this document are produced deterministically by `python scripts/profile_v2_data.py <temp-archive-copy>`.

---

## 1. Archive Files & High-Level Summary

### Archive Files (`C:\Users\luzeb\Documents\wordie-archive-2026-10-27\`)

| Path (relative to archive root) | Size (bytes) | SHA-256 | Role / Notes |
|---|---:|---|---|
| `cards_backup.json` | 1135516 | `ebafe1e695c10d2c20919c2f1b1f0637b509eac902398924542f7ffc0be3d909` | UTF-8 JSON array of 1535 card objects (20 keys per object), exported in `createdAt DESC` order before the 2026-10-15 database re-import. |
| `appdata-wordie/wordie.sqlite` | 9748480 | `8086dd194cfa724bf0b3665dbf8763ec386fb1ac5155c62e7e1dba414fc19692` | Live SQLite DB (`PRAGMA user_version = 2`), last updated `2026-10-20 05:49:30` UTC. |
| `appdata-wordie/wordie.sqlite-wal` | 0 | — | Empty WAL journal file (0 bytes). |
| `appdata-wordie/wordie.sqlite-shm` | 32768 | — | WAL shared-memory index file (32768 bytes). |
| `appdata-wordie/cards_backup_pre_v3.db` | 9650176 | `7564d0e51f565089b5b604b46e6421c7f1343621c87daadb0abdf7f21e30b6fb` | Pre-migration backup created automatically by `init.ts` (`PRAGMA user_version = 1`, 1066 cards, 0 `review_logs`, no `card_tags`). |
| `appdata-wordie/wordie.sqlite.backup_v2` | 9650176 | `7564d0e51f565089b5b604b46e6421c7f1343621c87daadb0abdf7f21e30b6fb` | Byte-for-byte identical to `cards_backup_pre_v3.db`. |
| `appdata-wordie/config.json` | 449 | `7387cf0f87af905a70bc2965cb0d16c5cc21e3f6f96eb0d51b96eb8ad50335f5` | JSON settings file (11 string keys) migrated from SQLite `settings` plus 3 UI keys. |
| `appdata-wordie/window-state.json` | 72 | `c7d1bd08e3a44248fe5d08d2d8c89368e904e985f3941fd72d969f3570b47a2a` | Window geometry: `{"bounds":{"x":49,"y":72,"width":1636,"height":975},"isMaximized":false}`. |
| `appdata-wordie/images/` | 0 | — | Directory exists but contains **0 files (0 bytes)**; all 655 referenced local image files are missing. |
| `appdata-wordie/lancedb/` | 1674324 | — | 4 files in `lancedb/cards.lance` storing vector embeddings. |
| `appdata-wordie/ai_models/` | 0 | — | Empty directory (0 files, 0 bytes). |

### SQLite Schema & Table Counts

| Table | Columns | `wordie.sqlite` (`user_version=2`) rows | `cards_backup_pre_v3.db` (`user_version=1`) rows | `sqlite_sequence.seq` (`wordie.sqlite`) |
|---|---:|---:|---:|---:|
| `cards` | 20 | 1066 | 1066 | 1066 |
| `card_tags` | 4 | 598 | 0 (table absent) | 598 |
| `review_logs` | 8 | 3 | 0 | 3 |
| `settings` | 2 | 9 | 9 | — |
| `db_meta` | 2 | 3 | 2 | — |
| `cards_fts` (FTS5 virtual) | 5 | 1066 | 1066 | — |
| `cards_fts_docsize` | — | 1066 | 1066 | — |
| `cards_fts_data` | — | 83 | 80 | — |
| `cards_fts_idx` | — | 81 | 78 | — |
| `cards_fts_config` | — | 1 | 1 | — |

`db_meta` entries in `wordie.sqlite` (3 rows):
- `fts_version` = `'cjk_unigram_v1'`
- `semantic_model_version` = `'multilingual_minilm_v1'`
- `card_tags_version` = `'v2'` (added when upgrading from `user_version = 1` to `user_version = 2`)

---

## 2. Reconciliation: `cards_backup.json` (1535 rows) vs `wordie.sqlite` (1066 rows)

### Root Cause of the 469-Row Gap (Data Loss in `settingsRepo.importCards`)

Reconciling `cards_backup.json` against `wordie.sqlite` and `cards_backup_pre_v3.db` proves that `wordie.sqlite` was populated at `2026-10-15 10:38:07` UTC by running `settingsRepo.importCards()` (`../Wordie-legacy/electron/main/db/settingsRepo.ts`) on `cards_backup.json` into an empty database.

`settingsRepo.importCards()` iterates the input array (which is ordered by `createdAt DESC`, from newest `JSON id = 1630` to oldest `JSON id = 49`) and checks:
```sql
SELECT id FROM cards WHERE front = ? AND type = ?
```
If a row with the same `(front, type)` already exists, `importCards()` increments `skipped` and drops the row. This caused two distinct behaviors:
1. **`Daily Words` (468 rows lost, NOT merged):** In `cards_backup.json`, 469 of the 716 `Daily Words` rows are image-only flashcards whose `front` is the literal placeholder string `"[Image Only]"`, whose `imageUrl` is a distinct local image filename (`img_<13-digit-ts>_<8-hex>.<ext>`), and whose `back` is the target English term (`466` distinct `back` strings across the 468 dropped rows, plus `'a hands-free tap'` on the 1 survivor). When `importCards()` ran:
   - The first `[Image Only]` card in `cards_backup.json` (`JSON id = 1620`, `back = 'a hands-free tap'`, `createdAt = '2026-10-14 10:05:15'`) was inserted as `SQLite id = 11`.
   - All **468 subsequent `[Image Only]` `Daily Words` rows** collided on `front = '[Image Only]' AND type = 'Daily Words'` and were **silently skipped/dropped**. None of their English terms were merged into `SQLite id = 11` (which still has `back = 'a hands-free tap'`) or into any other SQLite card.
2. **`Glossary` (1 exact duplicate deduplicated):** `JSON id = 1228` and `JSON id = 1229` are identical in `type`, `front` (`"堪萨斯大学捷鹰队\nKansas Jayhawks"`), `back`, `label`, and `createdAt` (`'2026-09-21 00:32:28'`). `JSON id = 1228` was imported as `SQLite id = 350`, and `JSON id = 1229` was skipped without data loss.

### Card-Count Reconciliation by Type

| Card Type | JSON Rows | SQLite Rows | Row Diff | Distinct `front` (JSON) | Distinct `front` (SQLite) | Migrated 1-to-1 | Merged | Dropped / Skipped | Coincidental Same Numeric `id` Set Intersection | Actual Paired Cards Keeping Same `id` |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `Useful Expressions` | 360 | 360 | 0 | 360 | 360 | 360 | 0 | 0 | 43 (`317` JSON-only / `317` SQLite-only) | 0 |
| `Daily Words` | 716 | 248 | 468 | 248 | 248 | 248 | 0 | 468 | 135 (`581` JSON-only / `113` SQLite-only) | 0 |
| `Glossary` | 395 | 394 | 1 | 394 | 394 | 394 | 0 | 1 | 64 (`331` JSON-only / `330` SQLite-only) | 0 |
| `Ready Versions` | 64 | 64 | 0 | 64 | 64 | 64 | 0 | 0 | 0 (`64` JSON-only / `64` SQLite-only) | 0 |
| **Total** | **1535** | **1066** | **469** | **1066** | **1066** | **1066** | **0** | **469** | **242** | **0** |

Because `cards_backup.json` is ordered by `createdAt DESC`, `importCards()` reassigned `id` sequentially from `1` to `1066` in reverse chronological order (`JSON id = 1630` → `SQLite id = 1`, ..., `JSON id = 49` → `SQLite id = 1066`), so `0` of the `1066` migrated cards kept their original `id` (`1066` reassigned).

### Complete Accounting of All 716 `Daily Words` Rows in `cards_backup.json`

- **Migrated 1-to-1 with text prompt (`front != '[Image Only]'`):** `247` rows.
- **Migrated 1-to-1 with `front == '[Image Only]'` (first-seen survivor):** `1` row (`JSON id = 1620` → `SQLite id = 11`, `back = 'a hands-free tap'`).
- **Merged into multi-candidate cards:** `0` rows (0 cards in `wordie.sqlite` or `cards_backup.json` use JSON array candidate blobs in `back`; the `21` slash-delimited `Daily Words` cards in `wordie.sqlite` already had identical slash-delimited `back` strings in `cards_backup.json`).
- **Unexplained:** `0` rows.
- **Dropped by `importCards` `(front, type)` collision (`front == '[Image Only]'`):** `468` rows (`466` distinct English `back` terms; `2` English terms appear twice in `cards_backup.json` with different image filenames: `'cooling rack'` in `JSON id = 1100` and `1095`, and `'cuff'` in `JSON id = 862` and `673`).

All **468 unmigrated `Daily Words` JSON row IDs** (in `cards_backup.json` order):
```text
[1618, 1551, 1533, 1531, 1528, 1527, 1518, 1517, 1516, 1515, 1514, 1513, 1511, 1510, 1508, 1504, 1463, 1462, 1461, 1460, 1457, 1456, 1452, 1450, 1448, 1426, 1397, 1394, 1388, 1385, 1374, 1369, 1362, 1357, 1352, 1277, 1262, 1234, 1194, 1193, 1178, 1150, 1135, 1119, 1118, 1117, 1116, 1114, 1113, 1112, 1111, 1110, 1109, 1108, 1107, 1106, 1105, 1104, 1103, 1102, 1101, 1100, 1099, 1098, 1097, 1096, 1095, 1094, 1093, 1092, 1091, 1090, 1089, 1088, 1087, 1086, 1085, 1084, 1083, 1076, 1073, 1066, 1065, 1064, 1063, 1062, 1061, 1060, 1059, 1058, 1057, 1056, 1055, 1054, 1053, 1051, 1050, 1049, 1048, 1047, 1046, 1045, 1044, 1043, 1042, 1041, 1040, 1039, 1038, 1035, 1034, 1033, 1032, 1031, 1030, 1024, 1023, 1022, 1021, 1020, 1019, 1018, 1017, 1016, 1015, 1014, 1013, 1012, 1011, 1010, 1009, 1008, 1007, 1006, 1005, 1004, 1003, 1002, 1001, 1000, 999, 998, 997, 996, 995, 994, 993, 992, 971, 970, 965, 964, 963, 962, 961, 960, 959, 958, 957, 956, 955, 954, 952, 951, 950, 948, 947, 946, 945, 944, 943, 942, 941, 940, 938, 937, 936, 935, 934, 921, 914, 913, 912, 911, 910, 909, 908, 907, 906, 902, 901, 900, 897, 896, 895, 894, 893, 892, 891, 890, 889, 888, 887, 886, 885, 884, 883, 882, 881, 880, 879, 878, 877, 876, 875, 874, 873, 872, 871, 869, 868, 866, 865, 864, 863, 862, 861, 860, 859, 857, 856, 855, 854, 853, 852, 851, 850, 849, 848, 847, 846, 845, 844, 843, 842, 841, 840, 838, 837, 836, 835, 834, 833, 832, 831, 830, 826, 825, 824, 822, 821, 820, 819, 818, 817, 814, 811, 810, 809, 807, 806, 805, 804, 803, 802, 801, 800, 799, 798, 797, 796, 795, 794, 793, 792, 791, 790, 789, 787, 786, 785, 783, 781, 780, 779, 777, 766, 757, 752, 742, 738, 733, 726, 724, 716, 714, 712, 711, 710, 709, 708, 707, 706, 705, 704, 703, 702, 701, 700, 699, 698, 697, 696, 695, 694, 693, 692, 691, 690, 689, 688, 687, 686, 682, 681, 680, 679, 678, 677, 676, 675, 674, 673, 671, 662, 660, 658, 653, 650, 638, 633, 631, 614, 612, 611, 609, 608, 606, 605, 604, 603, 601, 599, 598, 595, 593, 592, 586, 574, 568, 564, 560, 557, 556, 555, 554, 552, 551, 550, 549, 548, 547, 546, 545, 544, 542, 541, 540, 539, 538, 537, 536, 535, 534, 533, 532, 522, 521, 518, 503, 496, 488, 480, 475, 473, 472, 471, 470, 469, 468, 467, 466, 465, 464, 463, 462, 461, 460, 459, 458, 457, 455, 451, 450, 438, 410, 409, 408, 406, 405, 404, 383, 372, 331, 324, 318, 317, 316, 311, 310, 309, 307, 306, 304, 303, 302, 301, 300, 299, 298, 201, 190, 189, 151, 143, 141, 138, 137, 136, 135, 121, 91, 87, 82, 81, 62, 60, 52]
```

### Column-Level Reconciliation Across the 1066 Migrated Card Pairs

Comparing each of the `1066` non-skipped rows in `cards_backup.json` against its corresponding row in `wordie.sqlite`:
- **0 differences (`100%` identical across all 1066 rows):** `type` (`0`), `front` (`0`), `back` (`0`), `style` (`0`), `label` (`0`), `sourceContext` (`0`), `useCount` (`0`), `manualReviewCount` (`0`), `createdAt` (`0`).
- **`id` (`1066` differences):** Reassigned `1..1066` in `createdAt DESC` order.
- **`imageUrl` (`5` differences):** `5` `Daily Words` rows had empty string `""` in `cards_backup.json` and were normalized to `NULL` by `card.imageUrl || null` in `importCards`: `(json_id, sqlite_id)` = `(1405, 194)`, `(1158, 411)`, `(439, 727)`, `(173, 949)`, `(88, 1020)`.
- **`state` (`1060` differences — silent SRS data loss):** `settingsRepo.importCards` (`../Wordie-legacy/electron/main/db/settingsRepo.ts`) omitted `state` from its `INSERT INTO cards` statement, resetting all `1066` imported rows to `DEFAULT 0` in `cards_backup_pre_v3.db`. In `cards_backup.json`, the `1066` migrated rows had `state = 0` (`3` rows), `state = 2` (`1059` rows), and `state = 3` (`4` rows). After `3` cards (`SQLite id` `7`, `10`, `11`) were reviewed on `2026-10-20` (setting their `state` to `2`), `1060` rows in `wordie.sqlite` still have `state = 0` instead of their JSON `state = 2` (`1056` rows) or `state = 3` (`4` rows).
- **`lapses` (`439` differences — silent SRS data loss):** `settingsRepo.importCards` omitted `lapses` from `INSERT INTO cards`, resetting all `1066` imported rows to `DEFAULT 0`. In `cards_backup.json`, `439` of the `1066` migrated rows had `lapses > 0` (`215` `Useful Expressions`, `89` `Daily Words`, `125` `Glossary`, `10` `Ready Versions`), and `175` of the `469` skipped rows had `lapses > 0` (`614` total rows in `cards_backup.json` with `lapses > 0`). In `wordie.sqlite`, `0` rows have `lapses > 0`.
- **`updatedAt` (`1066` differences):** Omitted from `INSERT INTO cards`, setting all `1066` rows to `'2026-10-15 10:38:07'` in `cards_backup_pre_v3.db`; `3` rows (`SQLite id` `7`, `10`, `11`) were subsequently updated on `2026-10-20`.
- **`embedding` (`1050` differences):** In `cards_backup.json`, `16` rows (`2` `Useful Expressions`, `1` `Daily Words`, `4` `Glossary`, `9` `Ready Versions`) had a `384`-float JSON array in `embedding` and `1519` rows (`1050` migrated + `469` skipped) had `null`. During import, `384`-float vectors were generated for the `1050` migrated rows, so all `1066` rows in `wordie.sqlite` have a `384`-float JSON array in `embedding`.
- **Post-import review diffs (`encounterCount`: `3`, `repetitions`: `3`, `interval`: `1`, `easeFactor`: `1`, `nextReviewDate`: `3`):** These are the only differences between `cards_backup_pre_v3.db` and `wordie.sqlite`, caused by the `3` reviews on `2026-10-20` recorded in `review_logs`:
  - `SQLite id = 7` (`Glossary`, `JSON id = 1624`): `encounterCount` `1`→`2`, `repetitions` `1`→`2`, `interval` `1`→`1`, `easeFactor` `2.5`→`2.5`, `state` `0`→`2`, `nextReviewDate` `'2026-10-14T19:00:00.000Z'`→`'2026-10-20T19:00:00.000Z'`, `updatedAt` `'2026-10-15 10:38:07'`→`'2026-10-20 05:48:09'`.
  - `SQLite id = 10` (`Daily Words`, `JSON id = 1621`): `encounterCount` `1`→`2`, `repetitions` `1`→`2`, `interval` `1`→`5`, `easeFactor` `2.5`→`2.65`, `state` `0`→`2`, `nextReviewDate` `'2026-10-14T19:00:00.000Z'`→`'2026-10-24T19:00:00.000Z'`, `updatedAt` `'2026-10-15 10:38:07'`→`'2026-10-20 05:49:27'`.
  - `SQLite id = 11` (`Daily Words`, `JSON id = 1620`): `encounterCount` `1`→`2`, `repetitions` `1`→`2`, `interval` `1`→`1`, `easeFactor` `2.5`→`2.5`, `state` `0`→`2`, `nextReviewDate` `'2026-10-14T19:00:00.000Z'`→`'2026-10-20T19:00:00.000Z'`, `updatedAt` `'2026-10-15 10:38:07'`→`'2026-10-20 05:49:30'`.

---

## 3. Per-Card-Type Field Usage, Encodings & Anomalies

### Column Usage by Card Type (`wordie.sqlite` / `cards_backup.json`)

Every row in both datasets has non-null, non-empty values for `id`, `type`, `front`, `back`, `easeFactor`, `nextReviewDate`, `createdAt`, `updatedAt`, and integer values (`>= 0`) for `useCount`, `encounterCount`, `manualReviewCount`, `repetitions`, `interval`, `state`, `lapses`. `sourceContext` is `NULL` (`0` non-null) across all `1066` SQLite rows and all `1535` JSON rows.

| Column / Metric | `Useful Expressions` (`360` SQLite / `360` JSON) | `Daily Words` (`248` SQLite / `716` JSON) | `Glossary` (`394` SQLite / `395` JSON) | `Ready Versions` (`64` SQLite / `64` JSON) |
|---|---|---|---|---|
| `id` range (SQLite / JSON) | `1..1055` / `15..1630` | `4..1056` / `24..1627` | `5..1061` / `32..1626` | `42..1066` / `9..1587` |
| `style` non-null | `360` / `360` | `0` / `0` | `0` / `0` | `0` / `0` |
| `label` non-null (`null`) | `0` (`360`) / `0` (`360`) | `0` (`248`) / `0` (`716`) | `393` (`1`) / `394` (`1`) | `64` (`0`) / `64` (`0`) |
| `imageUrl` non-empty (`empty_str`, `null`) | `0` (`0`, `360`) / `0` (`0`, `360`) | `187` (`0`, `61`) / `655` (`5`, `56`) | `0` (`0`, `394`) / `0` (`0`, `395`) | `0` (`0`, `64`) / `0` (`0`, `64`) |
| `sourceContext` non-null | `0` / `0` | `0` / `0` | `0` / `0` | `0` / `0` |
| `useCount > 0` | `27` / `27` | `0` / `0` | `0` / `0` | `0` / `0` |
| `encounterCount > 0` | `357` / `357` | `248` / `716` | `394` / `395` | `64` / `64` |
| `manualReviewCount > 0` | `41` / `41` | `0` / `2` | `4` / `4` | `0` / `0` |
| `repetitions > 0` | `353` / `353` | `248` / `715` | `394` / `395` | `64` / `64` |
| `interval > 0` | `353` / `353` | `248` / `715` | `394` / `395` | `64` / `64` |
| `state > 0` | `0` / `357` | `2` / `716` | `1` / `395` | `0` / `64` |
| `lapses > 0` | `0` / `215` | `0` / `264` | `0` / `125` | `0` / `10` |
| `embedding` non-null | `360` / `2` | `248` / `1` | `394` / `4` | `64` / `9` |

### Text Encodings in `front` and `back`

Across all `1066` SQLite rows and `1535` JSON rows, there are `0` CRLF (`\r\n`) line endings, `0` JSON array blobs (`[...]`), and `0` Markdown bold (`**...**`), italic (`*...*`), bulleted list, or numbered list encodings.

| Card Type & Field (`SQLite` / `JSON`) | Line Counts | Slash `/` (spaced `' / '`, compact `'/'`) | Semicolons (`;` / `；`) | Parentheses (`(...)` / `（...）`) | Brackets `[...]` (`[Image Only]`) | Language Mix (`cjk_only` / `latin_only` / `bilingual`) |
|---|---|---|---|---|---|---|
| `Useful Expressions` `front` (`360` / `360`) | `1`: `360` / `1`: `360` | `0` (`0`, `0`) / `0` (`0`, `0`) | `0` / `0` | `0` / `0` | `0` (`0`) / `0` (`0`) | `0` / `360` / `0` |
| `Useful Expressions` `back` (`360` / `360`) | `1`: `359`, `2`: `1` / same | `0` (`0`, `0`) / `0` (`0`, `0`) | `4` (`;`=`4`, `；`=`0`) | `0` / `0` | `0` (`0`) / `0` (`0`) | `0` / `360` / `0` |
| `Daily Words` `front` (`248` / `716`) | `1`: `248` / `1`: `716` | `14` (`6`, `8`) / `14` (`6`, `8`) | `0` / `0` | `0` / `19` (`(...)`=`0`, `（...）`=`19`) | `1` (`1`) / `469` (`469`) | SQLite: `240` / `2` / `6`; JSON: `240` / `470` / `6` |
| `Daily Words` `back` (`248` / `716`) | `1`: `248` / `1`: `716` | `21` (`14`, `7`) / `71` (`61`, `10`) | `0` / `0` | `4` / `0` (SQLite); `9` / `0` (JSON) | `0` (`0`) / `0` (`0`) | SQLite: `1` / `247` / `0`; JSON: `1` / `715` / `0` |
| `Glossary` `front` (`394` / `395`) | `2`: `394` / `2`: `395` | `31` (`25`, `6`) / `31` (`25`, `6`) | `0` / `0` | `47` / `14` (both) | `0` (`0`) / `0` (`0`) | SQLite: `0` / `1` / `393`; JSON: `0` / `1` / `394` |
| `Glossary` `back` (`394` / `395`) | `2`: `394` / `2`: `395` | `5` (`1`, `4`) / `5` (`1`, `4`) | `6` / `16` (both) | `77` / `109` (SQLite); `77` / `110` (JSON) | `0` (`0`) / `0` (`0`) | SQLite: `0` / `0` / `394`; JSON: `0` / `0` / `395` |
| `Ready Versions` `front` (`64` / `64`) | `1`: `64` / `1`: `64` | `1` (`1`, `0`) / `1` (`1`, `0`) | `0` / `0` | `0` / `0` | `0` (`0`) / `0` (`0`) | `64` / `0` / `0` |
| `Ready Versions` `back` (`64` / `64`) | `1`: `64` / `1`: `64` | `2` (`1`, `1`) / `2` (`1`, `1`) | `0` / `0` | `3` / `0` (both) | `0` (`0`) / `0` (`0`) | `0` / `64` / `0` |

### Card-Type Details, Examples & Anomalies

#### 1. `Useful Expressions` (`360` in SQLite, `360` in JSON)
- **Format:** `front` is a single-line English word or phrase (`latin_only`: `360`); `back` is an English definition (`latin_only`: `360`). `style` is always populated (`General`: `185`, `Informal`: `127`, `Formal`: `48`). `label` and `imageUrl` are always `NULL`.
- **Encodings & Anomalies:**
  - Multi-line `back` (`1` row): `SQLite id = 413` (`JSON id = 1130`, `front = 'triangulate'`) has an accidental newline mid-sentence (`"...arrive at a more reliable or\n complete understanding."`).
  - Semicolon-separated clauses in `back` (`4` rows): `SQLite id` `78`, `129`, `822`, `1055` (`JSON id` `1483`, `1425`, `513`, `21`), e.g. `front = 'erudite'`, `back = 'Having or showing great knowledge or learning; scholarly.'`.
  - Duplicates: `0` duplicate `front` or `back` values (`360` distinct `front`, `360` distinct `back`).

#### 2. `Daily Words` (`248` in SQLite, `716` in JSON)
- **Format:** `front` is a 1-line Chinese/bilingual concept prompt (`247` rows in SQLite / `247` in JSON) or the literal placeholder `"[Image Only]"` (`1` row in SQLite `id = 11` / `469` rows in JSON). `back` is a 1-line English word/phrase or slash-separated synonym list. `style` and `label` are always `NULL`.
- **Encodings & Illustrative Examples:**
  - Multi-candidate slash lists in `back` (`21` rows in SQLite / `71` in JSON):
    - Spaced `' / '` (`14` in SQLite / `61` in JSON): e.g. `SQLite id = 10` (`front = '开免提说话'`, `back = 'put sb. on / switch to speakerphone'`). Note that `rawRecordToCardEntity()` in legacy `src/types/card.ts` splits on `'/'`, which mis-splits phrases where `'/'` only scopes one word (such as `'put sb. on / switch to speakerphone'` or `SQLite id = 636` `'cargo pants / trousers'`).
    - Compact `'/'` without spaces (`7` in SQLite / `10` in JSON): `SQLite id` `734` (`'tailbone/sacrum'`), `738` (`'phalanx/phalanges'`), `745` (`'breastbone/sternum'`), `746` (`'collarbone/clavicle'`), `750` (`'kneecap/patella'`), `781` (`'premolars/bicuspids'`), `955` (`'have perfect/relative pitch'`).
  - Parentheses in `front` (`19` full-width `（...）` in SQLite/JSON, e.g. `SQLite id = 198` `'十分了解（中国）的人'`) and in `back` (`4` ASCII `(...)` in SQLite / `9` in JSON): `SQLite id = 198` (`'(China) hand'`), `639` (`'synthetic (fibre)'`), `666` (`'side part(ing)'`), `931` (`'OTP (One True Pairing)'`).
  - **Anomalies:**
    - Reversed `front`/`back` (`1` row): `SQLite id = 725` (`JSON id = 706`) has English in `front` (`'son-in-law'`) and Chinese in `back` (`'女婿'`).
    - Duplicate `back` terms in JSON (`2` groups, `4` rows among dropped `[Image Only]` cards): `'cooling rack'` (`JSON id` `1100` and `1095`) and `'cuff'` (`JSON id` `862` and `673`), each pair having two distinct image filenames.

#### 3. `Glossary` (`394` in SQLite, `395` in JSON)
- **Format:** Strict 2-line `front` (`termCn\ntermEn`, `2` lines in `394/394` SQLite and `395/395` JSON rows) and 2-line `back` (`defCn\ndefEn`, `2` lines in `394/394` SQLite and `395/395` JSON rows).
- **Encodings & Anomalies:**
  - `front` language mix: `393` (`394` in JSON) are `bilingual` (`CJK` on line 1, `Latin` on line 2); `1` row (`SQLite id = 613`, `JSON id = 855`) is `latin_only` because line 1 and line 2 are both `'CRISPR'` (`front = 'CRISPR\nCRISPR'`).
  - Alternate terms/abbreviations in `front` (`31` rows with `/`: `25` spaced `' / '`, `6` compact `'/'`; `47` with ASCII `(...)`; `14` with full-width `（...）`).
  - `label` taxonomy encoding: `393` non-null in SQLite (`394` in JSON) across `222` distinct label strings (`0` contain backslashes `\`; `166` contain multiple comma-separated `Domain/Field` tags). Top 5 labels in SQLite/JSON: `'Entertainment/TV & Films'` (`16`), `'Finance & Economics/Investment'` (`12`), `'Engineering/AI'` (`11`), `'Finance & Economics/Macroeconomics'` (`11`), `'Entertainment/Cultures'` (`10`).
  - Missing `label` (`1` row): `SQLite id = 867` (`JSON id = 445`, `front = '国债收益率\nTreasury yields'`) has `label = NULL`.

#### 4. `Ready Versions` (`64` in SQLite, `64` in JSON)
- **Format:** `front` is a 1-line Chinese phrase/sentence (`cjk_only`: `64`); `back` is a 1-line English translation (`latin_only`: `64`). Although v2's type adapter splits `back` on `\n` into `translations: string[]`, all `64` rows have only `1` line in `back`.
- **`label` distribution (`64/64` non-null):** `'Noun Phrase'`: `40`, `'Verb Phrase'`: `14`, `'Sentence'`: `7`, `'Adjective Phrase'`: `3`.

---

## 4. Relational & Auxiliary Data (`card_tags`, `review_logs`, `settings`, `images`)

### `card_tags` (`598` rows in `wordie.sqlite`, absent in `cards_backup.json`)
- Synchronized 100% deterministically from `Glossary` `cards.label` (`recomputed_from_labels = 598` across `393` distinct `Glossary` cards; `1` `Glossary` card `SQLite id = 867` has `label = NULL`).
- Every row has both `domain` and `field` populated (`null_field_rows = 0`).
- **Tags per card distribution (`393` cards):** `1` tag: `227` cards, `2` tags: `129` cards, `3` tags: `35` cards, `4` tags: `2` cards.
- **All `10` domains (by `card_tags` row count / distinct `cardId` count):**
  `Politics`: `148` rows (`78` cards), `Finance & Economics`: `109` (`84`), `Engineering`: `82` (`66`), `Life Science`: `71` (`60`), `Entertainment`: `64` (`57`), `Basic Science`: `48` (`39`), `Earth Science`: `42` (`33`), `Liberal Arts`: `18` (`17`), `Law`: `12` (`11`), `Psychology`: `4` (`4`).
- **Distinct `(domain, field)` pairs:** `112`. Top 10 pairs: `('Finance & Economics', 'Investment')`: `25`, `('Entertainment', 'TV & Films')`: `18`, `('Finance & Economics', 'Macroeconomics')`: `17`, `('Politics', 'Parties&Groups')`: `16`, `('Politics', 'Geopolitics')`: `15`, `('Politics', 'Middle East')`: `15`, `('Engineering', 'AI')`: `14`, `('Life Science', 'Neuroscience')`: `14`, `('Finance & Economics', 'Corporate Finance')`: `13`, `('Politics', 'UK')`: `13`.

### `review_logs` (`3` rows in `wordie.sqlite`)
All `3` rows were recorded on `2026-10-20` with `isCorrect = 1` and `isFirstTry = 1`:
1. `id = 1`: `cardId = 7`, `rating = 'good'`, `elapsedTime = 2.093`, `reviewDate = '2026-10-20T05:48:09.630Z'`, `previousState = '{"repetitions":1,"interval":1,"easeFactor":2.5,"state":0,"lapses":0,"nextReviewDate":"2026-10-14T19:00:00.000Z","encounterCount":1}'`.
2. `id = 2`: `cardId = 10`, `rating = 'easy'`, `elapsedTime = 1.173`, `reviewDate = '2026-10-20T05:49:27.232Z'`, `previousState` identical to `id = 1`.
3. `id = 3`: `cardId = 11`, `rating = 'good'`, `elapsedTime = 2.297`, `reviewDate = '2026-10-20T05:49:30.478Z'`, `previousState` identical to `id = 1`.

### Settings (`wordie.sqlite` `settings` Table vs `appdata-wordie/config.json`)
Every key is accounted for in `../Wordie-legacy` (`electron/main/config.ts`, `src/components/SettingsModal.tsx`, `src/components/Sidebar.tsx`, `src/pages/Practice.tsx`):

| Key | In SQLite `settings` (`9` rows) | In `config.json` (`11` keys) | Value Length | Value Shape (Secrets Redacted) |
|---|---|---|---|---|
| `semantic_model_version` | Yes (`1` SQLite-only key) | No (filtered by `config.ts`) | 9 | `'minilm_v1'` (superseded by `db_meta` `'multilingual_minilm_v1'`) |
| `theme` | Yes | Yes | 5 | `'light'` |
| `semanticMatchDistance` | Yes | Yes | 3 | `'1.4'` |
| `sketchEngineKey` | Yes | Yes | 32 | `<SECRET>` (32-char API key string) |
| `sketchEngineUrl` | Yes | Yes | 42 | `'https://api.sketchengine.eu/bonito/run.cgi'` |
| `sketchEngineValidUntil` | Yes | Yes | 10 | `'2026-09-18'` (SQLite) / `'2026-09-20'` (`config.json`) |
| `aiUrl` | Yes | Yes | 21 | `'https://bboluo.com/v1'` |
| `aiModel` | Yes | Yes | 19 | `'[L]gemini-3.5-flash'` (SQLite) / `'[L]gemini-3.8-flash'` (`config.json`) |
| `aiKey` | Yes | Yes | 51 | `<SECRET>` (51-char API key string) |
| `skipSplashScreen` | No | Yes | 4 | `'true'` |
| `themeColor` | No | Yes | 10 | `'monochrome'` |
| `practiceUsageCount` | No | Yes | 1 | `'4'` |

### Images & Vector Embeddings
- **`imageUrl` filenames (`187` in SQLite, `655` non-empty + `5` empty string `""` in JSON):**
  - `100%` of non-empty values (`187/187` in SQLite, `655/655` in JSON) belong to `Daily Words` and match `^img_\d{13}_[0-9a-f]{8}\.(png|jpg|jpeg|webp)$` (character lengths `30`: `78` in SQLite / `360` in JSON; `31`: `109` in SQLite / `295` in JSON).
  - Extensions in SQLite (`187`): `.webp`: `109`, `.png`: `56`, `.jpg`: `22`.
  - Extensions in JSON (`655`): `.webp`: `295`, `.png`: `269`, `.jpg`: `91`.
  - **Missing image files:** `appdata-wordie/images/` has `0` files (`0` bytes). All `655` referenced image files are missing from the archive.
- **Embeddings (`cards.embedding` & `lancedb/`):**
  - Every non-null `cards.embedding` (`1066/1066` in SQLite, `16/1535` in JSON) is a JSON-serialized array of `384` floats (`Xenova/paraphrase-multilingual-MiniLM-L12-v2`).

---

## 5. Spaced Repetition (SRS) & Timestamp Distributions

| Field | `wordie.sqlite` (`1066` rows) | `cards_backup.json` (`1535` rows) |
|---|---|---|
| `repetitions` | min=`0`, max=`9`, zero=`7`, non_zero=`1059`; `{0: 7, 1: 84, 2: 115, 3: 211, 4: 281, 5: 284, 6: 69, 7: 13, 8: 1, 9: 1}` | min=`0`, max=`9`, zero=`8`, non_zero=`1527`; `{0: 8, 1: 100, 2: 153, 3: 332, 4: 442, 5: 409, 6: 75, 7: 14, 8: 1, 9: 1}` |
| `interval` (days) | min=`0`, max=`168`, zero=`7`, non_zero=`1059` (top: `1`: `50`, `3`: `46`, `5`: `37`, `2`: `24`, `4`: `24`, `13`: `24`) | min=`0`, max=`175`, zero=`8`, non_zero=`1527` (top: `1`: `52`, `3`: `51`, `5`: `49`, `33`: `36`, `30`: `34`, `12`: `31`) |
| `easeFactor` | min=`1.30`, max=`3.10` (`34` distinct values; top: `2.5`: `238`, `2.65`: `167`, `2.8`: `134`, `2.3`: `100`, `2.95`: `61`, `2.45`: `49`, `2.1`: `46`, `2.75`: `42`, `2.6`: `33`, `2.35`: `24`, `2.15`: `22`, `1.9`: `18`, `2.4`: `13`, `2.9`: `13`, `2.2`: `12`, `1.3`: `11`, `1.95`: `11`) | min=`1.30`, max=`3.10` (`35` distinct values; top: `2.5`: `298`, `2.65`: `259`, `2.8`: `229`, `2.3`: `114`, `2.95`: `107`, `2.45`: `88`, `2.75`: `76`, `2.6`: `70`, `2.1`: `48`, `2.35`: `29`, `2.9`: `27`, `2.15`: `22`, `2.4`: `22`, `1.9`: `18`, `2.55`: `13`, `2.2`: `12`, `2.7`: `12`, `1.3`: `11`, `1.95`: `11`, `2.25`: `10`) |
| `state` | min=`0`, max=`2`, zero=`1063`, non_zero=`3`; `{0: 1063, 2: 3}` (corrupted by `importCards`) | min=`0`, max=`3`, zero=`3`, non_zero=`1532`; `{0: 3, 2: 1527, 3: 5}` |
| `lapses` | min=`0`, max=`0`, zero=`1066`, non_zero=`0`; `{0: 1066}` (corrupted by `importCards`) | min=`0`, max=`9`, zero=`921`, non_zero=`614`; `{0: 921, 1: 398, 2: 122, 3: 53, 4: 19, 5: 10, 6: 7, 7: 3, 8: 1, 9: 1}` |
| `useCount` | min=`0`, max=`3`, zero=`1039`, non_zero=`27`; `{0: 1039, 1: 18, 2: 7, 3: 2}` | min=`0`, max=`3`, zero=`1508`, non_zero=`27`; `{0: 1508, 1: 18, 2: 7, 3: 2}` |
| `encounterCount` | min=`0`, max=`33`, zero=`3`, non_zero=`1063` (top: `4`: `189`, `5`: `185`, `3`: `107`, `6`: `93`, `7`: `74`, `8`: `68`, `2`: `63`) | min=`0`, max=`37`, zero=`3`, non_zero=`1532` (top: `4`: `294`, `5`: `291`, `3`: `162`, `6`: `146`, `7`: `112`, `8`: `108`, `2`: `66`) |
| `manualReviewCount` | min=`0`, max=`3`, zero=`1021`, non_zero=`45`; `{0: 1021, 1: 39, 2: 3, 3: 3}` | min=`0`, max=`3`, zero=`1488`, non_zero=`47`; `{0: 1488, 1: 41, 2: 3, 3: 3}` |
| `nextReviewDate` | `1066/1066` ISO-8601 UTC (`...Z`), `'2026-10-14T19:00:00.000Z'` .. `'2027-03-28T19:00:00.000Z'` | `1535/1535` ISO-8601 UTC (`...Z`), `'2026-10-14T19:00:00.000Z'` .. `'2027-04-05T19:00:00.000Z'` |
| `createdAt` | `1066/1066` SQLite datetime (`YYYY-MM-DD HH:MM:SS`), `'2026-08-11 13:14:56'` .. `'2026-10-15 00:36:18'` | `1535/1535` SQLite datetime, `'2026-08-11 13:14:56'` .. `'2026-10-15 00:36:18'` |
| `updatedAt` | `1066/1066` SQLite datetime, `'2026-10-15 10:38:07'` .. `'2026-10-20 05:49:30'` | `1535/1535` SQLite datetime, `'2026-08-31 03:51:40'` .. `'2026-10-15 06:56:00'` |
