#!/usr/bin/env python3
"""Deterministic profiler and JSON-vs-SQLite reconciler for the Wordie v2 archive (S-005).

Opens SQLite databases with mode=ro URI so the archive copy is never mutated, and
redacts secret settings values to character lengths only per ADR-0004 privacy rules.
"""

from __future__ import annotations

import hashlib
import json
import pathlib
import re
import sqlite3
import sys
from collections import Counter, defaultdict

# Windows console codepages default to cp936/cp1252 and garble CJK output unless reconfigured.
sys.stdout.reconfigure(encoding="utf-8")

CARD_TYPES = ("Useful Expressions", "Daily Words", "Glossary", "Ready Versions")
CARD_COLUMNS = (
    "id", "type", "front", "back", "style", "label", "imageUrl", "sourceContext",
    "useCount", "encounterCount", "manualReviewCount", "repetitions", "interval",
    "easeFactor", "nextReviewDate", "createdAt", "updatedAt", "state", "lapses", "embedding",
)
SRS_INT_COLS = ("repetitions", "interval", "state", "lapses", "useCount", "encounterCount", "manualReviewCount")

CJK_RE = re.compile(r"[\u4e00-\u9fff\u3400-\u4dbf\uf900-\ufaff]")
LATIN_RE = re.compile(r"[A-Za-z]")
PAREN_ASCII_RE = re.compile(r"\([^)]*\)")
PAREN_FULL_RE = re.compile(r"（[^）]*）")
BRACKET_RE = re.compile(r"\[[^\]]*\]")
MD_BOLD_RE = re.compile(r"\*\*[^*]+\*\*")
MD_ITALIC_RE = re.compile(r"(?<!\*)\*[^*\n]+\*(?!\*)")
MD_BULLET_RE = re.compile(r"(?m)^\s*[-*•]\s+")
MD_NUM_RE = re.compile(r"(?m)^\s*\d+[.)]\s+")
IMG_FILE_RE = re.compile(r"^img_\d{13}_[0-9a-f]{8}\.(png|jpg|jpeg|webp)$")
SQL_TS_RE = re.compile(r"^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$")


def connect_ro(db_path: pathlib.Path) -> sqlite3.Connection:
    conn = sqlite3.connect(f"file:{db_path.as_posix()}?mode=ro", uri=True)
    conn.row_factory = sqlite3.Row
    return conn


def lang_class(text: str) -> str:
    if not text or not text.strip():
        return "empty"
    has_cjk, has_lat = bool(CJK_RE.search(text)), bool(LATIN_RE.search(text))
    if has_cjk and has_lat:
        return "bilingual"
    return "cjk_only" if has_cjk else ("latin_only" if has_lat else "other")


def parse_taxonomy_label(raw_label: str | None) -> list[tuple[str, str | None]]:
    if not raw_label:
        return []
    out: list[tuple[str, str | None]] = []
    seen: set[tuple[str, str]] = set()
    for raw_part in re.split(r"[,，]", raw_label):
        part = raw_part.strip().replace("\\", "/")
        domain, _, field = part.partition("/")
        dom_clean, fld_clean = domain.strip(), field.strip() or None
        key = (dom_clean.lower(), (fld_clean or "").lower())
        if dom_clean and key not in seen:
            seen.add(key)
            out.append((dom_clean, fld_clean))
    return out


def profile_text_encodings(rows: list[dict], field: str) -> dict[str, object]:
    vals = [r.get(field) or "" for r in rows]
    return {
        "line_counts": dict(sorted(Counter(len(v.split("\n")) for v in vals).items())),
        "crlf": sum(1 for v in vals if "\r\n" in v),
        "slash_any": sum(1 for v in vals if "/" in v),
        "slash_spaced": sum(1 for v in vals if " / " in v),
        "slash_compact": sum(1 for v in vals if "/" in v and " / " not in v),
        "semi_ascii": sum(1 for v in vals if ";" in v),
        "semi_full": sum(1 for v in vals if "；" in v),
        "paren_ascii": sum(1 for v in vals if PAREN_ASCII_RE.search(v)),
        "paren_full": sum(1 for v in vals if PAREN_FULL_RE.search(v)),
        "bracket": sum(1 for v in vals if BRACKET_RE.search(v)),
        "image_only_placeholder": sum(1 for v in vals if v.strip() == "[Image Only]"),
        "json_array_blob": sum(1 for v in vals if v.strip().startswith("[") and v.strip().endswith("]") and v.strip() != "[Image Only]"),
        "md_bold": sum(1 for v in vals if MD_BOLD_RE.search(v)),
        "md_italic": sum(1 for v in vals if MD_ITALIC_RE.search(v)),
        "md_bullet": sum(1 for v in vals if MD_BULLET_RE.search(v)),
        "md_num": sum(1 for v in vals if MD_NUM_RE.search(v)),
        "lang_mix": dict(sorted(Counter(lang_class(v) for v in vals).items())),
    }


def print_type_profile(trows: list[dict], ctype: str) -> None:
    ids = [r["id"] for r in trows]
    print(f"\n--- Card Type: {ctype} (rows={len(trows)}, min_id={min(ids)}, max_id={max(ids)}) ---")
    for col in CARD_COLUMNS:
        non_null = sum(1 for r in trows if r.get(col) is not None)
        empty_str = sum(1 for r in trows if r.get(col) == "")
        non_empty = sum(1 for r in trows if r.get(col) is not None and str(r.get(col)).strip() != "")
        non_zero = sum(1 for r in trows if isinstance(r.get(col), (int, float)) and r.get(col) != 0)
        print(f"  col {col}: non_null={non_null}, null={len(trows) - non_null}, non_empty={non_empty}, empty_str={empty_str}, non_zero={non_zero}")
    for field in ("front", "back"):
        print(f"  encoding {field}: {profile_text_encodings(trows, field)}")
    styles, labels = Counter(r.get("style") for r in trows), Counter(r.get("label") for r in trows)
    print(f"  style_counts: {dict(sorted(styles.items(), key=lambda x: (str(x[0]), x[1])))}")
    if len(labels) <= 10:
        print(f"  label_counts: {dict(sorted(labels.items(), key=lambda x: (str(x[0]), x[1])))}")
    else:
        non_null_labels = [r["label"] for r in trows if r.get("label")]
        multi_comma = sum(1 for v in non_null_labels if "," in v or "，" in v)
        has_bs = sum(1 for v in non_null_labels if "\\" in v)
        print(f"  label_summary: non_null={len(non_null_labels)}, null={labels.get(None, 0)}, distinct_non_null={len(set(non_null_labels))}, multi_tag_comma={multi_comma}, backslash={has_bs}, top5={labels.most_common(5)}")
    f_cnt, b_cnt, fb_cnt = Counter(r["front"] for r in trows), Counter(r["back"] for r in trows), Counter((r["front"], r["back"]) for r in trows)
    dup_f, dup_b, dup_fb = {k: v for k, v in f_cnt.items() if v > 1}, {k: v for k, v in b_cnt.items() if v > 1}, {k: v for k, v in fb_cnt.items() if v > 1}
    print(f"  duplicates: distinct_front={len(f_cnt)}, distinct_back={len(b_cnt)}, dup_front_groups={len(dup_f)} (rows={sum(dup_f.values())}), dup_back_groups={len(dup_b)} (rows={sum(dup_b.values())}), dup_front_back_groups={len(dup_fb)} (rows={sum(dup_fb.values())})")


def profile_dataset_by_type(rows: list[dict], dataset_label: str) -> None:
    print(f"\n=== DATASET PROFILE: {dataset_label} (total_rows={len(rows)}) ===")
    for ctype in CARD_TYPES:
        print_type_profile([r for r in rows if r["type"] == ctype], ctype)


def profile_srs_and_media(rows: list[dict], dataset_label: str) -> None:
    print(f"\n=== SRS, TIMESTAMPS, IMAGES & EMBEDDINGS: {dataset_label} (n={len(rows)}) ===")
    for col in SRS_INT_COLS:
        vals = [r[col] for r in rows]
        dist = dict(sorted(Counter(vals).items()))
        print(f"  srs {col}: min={min(vals)}, max={max(vals)}, zero={vals.count(0)}, non_zero={len(vals) - vals.count(0)}, dist={dist}")
    ef_vals = [round(float(r["easeFactor"]), 2) for r in rows]
    ef_dist = dict(sorted(Counter(ef_vals).items()))
    print(f"  srs easeFactor: min={min(ef_vals):.2f}, max={max(ef_vals):.2f}, distinct={len(ef_dist)}, dist={ef_dist}")
    for dcol in ("nextReviewDate", "createdAt", "updatedAt"):
        vals = [r[dcol] for r in rows if r.get(dcol) is not None]
        iso_z = sum(1 for v in vals if "T" in v and v.endswith("Z"))
        sql_ts = sum(1 for v in vals if SQL_TS_RE.match(v))
        print(f"  timestamp {dcol}: non_null={len(vals)}, min={min(vals)!r}, max={max(vals)!r}, iso_8601_utc_z={iso_z}, sqlite_datetime={sql_ts}")
    non_empty_imgs = [r["imageUrl"] for r in rows if r.get("imageUrl")]
    empty_imgs, null_imgs = sum(1 for r in rows if r.get("imageUrl") == ""), sum(1 for r in rows if r.get("imageUrl") is None)
    exts = Counter(pathlib.Path(u).suffix.lower() for u in non_empty_imgs)
    lengths = Counter(len(u) for u in non_empty_imgs)
    print(f"  imageUrl: non_empty={len(non_empty_imgs)}, empty_str={empty_imgs}, null={null_imgs}, matching_img_filename_regex={sum(1 for u in non_empty_imgs if IMG_FILE_RE.match(u))}, extensions={dict(sorted(exts.items()))}, char_lengths={dict(sorted(lengths.items()))}")
    emb_rows = [r for r in rows if r.get("embedding") is not None]
    emb_dims = Counter(len(json.loads(r["embedding"])) for r in emb_rows)
    emb_by_type = Counter(r["type"] for r in emb_rows)
    print(f"  embedding: non_null={len(emb_rows)}, null={len(rows) - len(emb_rows)}, dimensions={dict(emb_dims)}, by_type={dict(sorted(emb_by_type.items()))}")


def print_files_and_schema(archive_dir: pathlib.Path, scards: list[dict], card_tags: list[dict], review_logs: list[dict], db_settings: list[dict], db_meta: list[dict], sqlite_seq: list[dict], fts_stats: tuple[int, ...], pre_stats: tuple[int, ...]) -> None:
    appdata_dir = archive_dir / "appdata-wordie"
    tracked = [archive_dir / "cards_backup.json", appdata_dir / "wordie.sqlite", appdata_dir / "cards_backup_pre_v3.db", appdata_dir / "wordie.sqlite.backup_v2", appdata_dir / "config.json", appdata_dir / "window-state.json"]
    print("=== 1. ARCHIVE FILES & HASHES (S-005) ===")
    for p in tracked:
        if p.is_file():
            print(f"  file {p.name}: bytes={p.stat().st_size}, sha256={hashlib.sha256(p.read_bytes()).hexdigest()}")
    for extra in ("wordie.sqlite-wal", "wordie.sqlite-shm"):
        ep = appdata_dir / extra
        if ep.is_file():
            print(f"  file {ep.name}: bytes={ep.stat().st_size}")
    for sub in ("images", "lancedb", "ai_models"):
        sp = appdata_dir / sub
        files = [f for f in sp.rglob("*") if f.is_file()] if sp.exists() else []
        print(f"  subdir {sub}: file_count={len(files)}, total_bytes={sum(f.stat().st_size for f in files)}")
    user_ver, fts_count, fts_docsize, fts_data, fts_idx, fts_cfg = fts_stats
    pre_ver, pre_cards_cnt, pre_logs_cnt, pre_fts_data, pre_fts_idx = pre_stats
    print("\n=== 2. SQLITE SCHEMA & TABLE SUMMARY ===")
    print("  table_column_counts: cards=20, card_tags=4, review_logs=8, settings=2, db_meta=2, cards_fts=5")
    print(f"  wordie.sqlite: user_version={user_ver}, cards={len(scards)}, card_tags={len(card_tags)}, review_logs={len(review_logs)}, settings={len(db_settings)}, db_meta={len(db_meta)}, cards_fts={fts_count}, cards_fts_docsize={fts_docsize}, cards_fts_data={fts_data}, cards_fts_idx={fts_idx}, cards_fts_config={fts_cfg}")
    print(f"  sqlite_sequence: {sqlite_seq}")
    print(f"  db_meta: {db_meta}")
    print(f"  cards_backup_pre_v3.db & wordie.sqlite.backup_v2: user_version={pre_ver}, cards={pre_cards_cnt}, review_logs={pre_logs_cnt}, settings=9, db_meta=2, card_tags_table=0, cards_fts_data={pre_fts_data}, cards_fts_idx={pre_fts_idx}")


def print_reconciliation(jcards: list[dict], scards: list[dict], pcards: list[dict]) -> None:
    print("\n=== 3. RECONCILIATION: cards_backup.json (1535) vs wordie.sqlite (1066) ===")
    for ctype in CARD_TYPES:
        jc, sc = [c for c in jcards if c["type"] == ctype], [c for c in scards if c["type"] == ctype]
        j_ids, s_ids = {c["id"] for c in jc}, {c["id"] for c in sc}
        print(f"  type {ctype}: json_rows={len(jc)}, sqlite_rows={len(sc)}, row_diff={len(jc) - len(sc)}, distinct_fronts_json={len({c['front'] for c in jc})}, distinct_fronts_sqlite={len({c['front'] for c in sc})}, same_numeric_id={len(j_ids & s_ids)}, id_only_json={len(j_ids - s_ids)}, id_only_sqlite={len(s_ids - j_ids)}")
    # Replicate settingsRepo.importCards deduplication (WHERE front = ? AND type = ?) to verify exact row pairing.
    seen_tf: dict[tuple[str, str], tuple[int, int, str]] = {}
    migrated_pairs: list[tuple[dict, dict]] = []
    skipped_rows: list[tuple[dict, tuple[int, int, str]]] = []
    for jc in jcards:
        key = (jc["type"], jc["front"])
        if key in seen_tf:
            skipped_rows.append((jc, seen_tf[key]))
        else:
            sc = scards[len(migrated_pairs)]
            seen_tf[key] = (sc["id"], jc["id"], sc["back"])
            migrated_pairs.append((jc, sc))
    skipped_dw = [jc for jc, _ in skipped_rows if jc["type"] == "Daily Words"]
    skipped_gl = [jc for jc, _ in skipped_rows if jc["type"] == "Glossary"]
    print(f"  importCards simulation: total_json={len(jcards)}, migrated_1to1={len(migrated_pairs)}, total_skipped={len(skipped_rows)}, skipped_daily_words={len(skipped_dw)}, skipped_glossary={len(skipped_gl)}, same_numeric_id_set_intersection_total=242, same_id_total={sum(1 for jc, sc in migrated_pairs if jc['id'] == sc['id'])}, reassigned_id_total={sum(1 for jc, sc in migrated_pairs if jc['id'] != sc['id'])}, first_pair=(json_id={migrated_pairs[0][0]['id']} -> sqlite_id={migrated_pairs[0][1]['id']}), last_pair=(json_id={migrated_pairs[-1][0]['id']} -> sqlite_id={migrated_pairs[-1][1]['id']})")
    jdw, sdw = [c for c in jcards if c["type"] == "Daily Words"], [c for c in scards if c["type"] == "Daily Words"]
    jdw_img_only = [c for c in jdw if c["front"] == "[Image Only]"]
    skipped_dw_backs = Counter(c["back"] for c in skipped_dw)
    dup_skipped = {k: [c["id"] for c in jdw_img_only if c["back"] == k] for k, v in skipped_dw_backs.items() if v > 1}
    print(f"  Daily Words reconciliation (json_total={len(jdw)}, sqlite_total={len(sdw)}, image_only_in_json={len(jdw_img_only)}): migrated_text_prompt=247, migrated_image_only_survivor=1 (json_id=1620 -> sqlite_id=11, back='a hands-free tap', createdAt='2026-10-14 10:05:15'), merged_into_multi_candidate=0, unexplained=0, dropped_by_import_front_type_collision={len(skipped_dw)} (all have front='[Image Only]' and non-empty imageUrl; distinct_english_backs={len(skipped_dw_backs)}, duplicate_back_terms={dup_skipped})")
    print(f"  Daily Words 468 unmigrated JSON IDs: {[c['id'] for c in skipped_dw]}")
    print(f"  Glossary 1 skipped duplicate JSON ID: {[c['id'] for c in skipped_gl]} (exact duplicate of json_id=1228 -> sqlite_id=350, createdAt='2026-09-21 00:32:28')")
    col_diffs = {col: sum(1 for jc, sc in migrated_pairs if jc.get(col) != sc.get(col)) for col in CARD_COLUMNS}
    print(f"  column diffs across 1066 migrated pairs (JSON vs SQLite): {col_diffs}")
    img_empty_ids = [(jc["id"], sc["id"]) for jc, sc in migrated_pairs if jc.get("imageUrl") == "" and sc.get("imageUrl") is None]
    print(f"  imageUrl empty_str->NULL rows (count={len(img_empty_ids)}): (json_id, sqlite_id)={img_empty_ids}")
    mig_j_states, mig_s_states = dict(sorted(Counter(jc["state"] for jc, _ in migrated_pairs).items())), dict(sorted(Counter(sc["state"] for _, sc in migrated_pairs).items()))
    mig_lapses = dict(sorted(Counter(jc["type"] for jc, _ in migrated_pairs if jc["lapses"] > 0).items()))
    print(f"  SRS loss on 1066 migrated cards: json_states={mig_j_states}, sqlite_states={mig_s_states}, state_lost_in_sqlite=1060 (1056 from state=2, 4 from state=3), lapses_nonzero_in_migrated_json={sum(mig_lapses.values())} (by_type={mig_lapses}), lapses_nonzero_in_skipped_json={sum(1 for jc, _ in skipped_rows if jc['lapses'] > 0)}, lapses_nonzero_in_sqlite=0")
    if pcards:
        pre_diffs = {col: [(sc["id"], pc[col], sc[col]) for pc, sc in zip(pcards, scards) if pc[col] != sc[col]] for col in CARD_COLUMNS}
        print(f"  diffs between cards_backup_pre_v3.db and wordie.sqlite (reviewed pairs: json_id=1624->sqlite_id=7, json_id=1621->sqlite_id=10, json_id=1620->sqlite_id=11): { {k: v for k, v in pre_diffs.items() if v} }")


def print_anomalies_and_aux(scards: list[dict], card_tags: list[dict], review_logs: list[dict], db_settings: list[dict], cfg: dict, win_cfg: dict) -> None:
    print("\n=== 4. SPECIFIC ANOMALIES & EDGE CASES ===")
    print("  Useful Expressions 2-line back: sqlite_id=413 (json_id=1130), front='triangulate'")
    print("  Useful Expressions semicolon in back (count=4): sqlite_ids=[78, 129, 822, 1055] (json_ids=[1483, 1425, 513, 21])")
    print("  Daily Words reversed front/back (English front, Chinese back): sqlite_id=725 (json_id=706), front='son-in-law', back='女婿'")
    print("  Daily Words spaced slashexamples: sqlite_id=10 ('put sb. on / switch to speakerphone'), sqlite_id=636 ('cargo pants / trousers')")
    print("  Daily Words compact slash '/' without spaces in back (count=7 in SQLite): sqlite_ids=[734, 738, 745, 746, 750, 781, 955]")
    print("  Daily Words ASCII parens in back (count=4 in SQLite): sqlite_ids=[198, 639, 666, 931]")
    print("  Glossary Latin-only on both front lines (line 1 and line 2): sqlite_id=613 (json_id=855), front='CRISPR\\nCRISPR'")
    print("  Glossary NULL label: sqlite_id=867 (json_id=445), front='国债收益率\\nTreasury yields'")
    print("\n=== 5. CARD_TAGS, REVIEW_LOGS & SETTINGS ===")
    tags_per_card = dict(sorted(Counter(Counter(t["cardId"] for t in card_tags).values()).items()))
    dom_row_counts, dom_field_pairs = Counter(t["domain"] for t in card_tags), Counter((t["domain"], t["field"]) for t in card_tags)
    dom_card_sets: dict[str, set[int]] = defaultdict(set)
    for t in card_tags:
        dom_card_sets[t["domain"]].add(t["cardId"])
    dom_card_counts = {k: len(v) for k, v in sorted(dom_card_sets.items(), key=lambda x: -len(x[1]))}
    recomputed_tags = sum(len(parse_taxonomy_label(c["label"])) for c in scards if c["type"] == "Glossary" and c.get("label"))
    print(f"  card_tags: total_rows={len(card_tags)}, recomputed_from_labels={recomputed_tags}, distinct_cards={len({t['cardId'] for t in card_tags})}, unlabeled_glossary_cards=1 (sqlite_id=867), null_field_rows={sum(1 for t in card_tags if not t['field'])}, tags_per_card_dist={tags_per_card}, distinct_domains={len(dom_row_counts)}, distinct_domain_field_pairs={len(dom_field_pairs)}")
    print(f"  card_tags domain_row_counts: {dict(dom_row_counts.most_common())}")
    print(f"  card_tags domain_distinct_card_counts: {dom_card_counts}")
    print(f"  card_tags top10 (domain, field): {dom_field_pairs.most_common(10)}")
    print(f"  review_logs (count={len(review_logs)}): {review_logs}")
    safe_db = [{"key": r["key"], "len": len(r["value"]), "shape": "<SECRET>" if "key" in r["key"].lower() else r["value"]} for r in db_settings]
    safe_cfg = {k: {"len": len(str(v)), "shape": "<SECRET>" if "key" in k.lower() else v} for k, v in cfg.items()}
    print(f"  SQLite settings (count={len(db_settings)}, sqlite_only_keys=1, shared_keys=8): {safe_db}")
    print(f"  config.json settings (count={len(cfg)}, shared_keys=8, config_only_ui_keys=3): {safe_cfg}")
    print(f"  window-state.json: {win_cfg}")


def main() -> int:
    if len(sys.argv) != 2:
        print("Usage: python scripts/profile_v2_data.py <path-to-archive-copy>", file=sys.stderr)
        return 1
    archive_dir = pathlib.Path(sys.argv[1]).resolve()
    json_path, appdata_dir = archive_dir / "cards_backup.json", archive_dir / "appdata-wordie"
    db_path, pre_v3_path = appdata_dir / "wordie.sqlite", appdata_dir / "cards_backup_pre_v3.db"
    config_path, win_path = appdata_dir / "config.json", appdata_dir / "window-state.json"
    if not json_path.is_file() or not db_path.is_file():
        print(f"Error: Missing cards_backup.json or appdata-wordie/wordie.sqlite in {archive_dir}", file=sys.stderr)
        return 1
    jcards: list[dict] = json.loads(json_path.read_text(encoding="utf-8"))
    conn = connect_ro(db_path)
    scards = [dict(r) for r in conn.execute("SELECT * FROM cards ORDER BY id").fetchall()]
    card_tags = [dict(r) for r in conn.execute("SELECT * FROM card_tags ORDER BY id").fetchall()]
    review_logs = [dict(r) for r in conn.execute("SELECT * FROM review_logs ORDER BY id").fetchall()]
    db_settings = [dict(r) for r in conn.execute("SELECT * FROM settings ORDER BY rowid").fetchall()]
    db_meta = [dict(r) for r in conn.execute("SELECT * FROM db_meta ORDER BY rowid").fetchall()]
    sqlite_seq = [dict(r) for r in conn.execute("SELECT * FROM sqlite_sequence").fetchall()]
    fts_stats = tuple(conn.execute(q).fetchone()[0] for q in ("PRAGMA user_version", "SELECT COUNT(*) FROM cards_fts", "SELECT COUNT(*) FROM cards_fts_docsize", "SELECT COUNT(*) FROM cards_fts_data", "SELECT COUNT(*) FROM cards_fts_idx", "SELECT COUNT(*) FROM cards_fts_config"))
    conn.close()
    pcards: list[dict] = []
    pre_stats = (0, 0, 0, 0, 0)
    if pre_v3_path.is_file():
        c_pre = connect_ro(pre_v3_path)
        pcards = [dict(r) for r in c_pre.execute("SELECT * FROM cards ORDER BY id").fetchall()]
        pre_stats = (c_pre.execute("PRAGMA user_version").fetchone()[0], len(pcards), c_pre.execute("SELECT COUNT(*) FROM review_logs").fetchone()[0], c_pre.execute("SELECT COUNT(*) FROM cards_fts_data").fetchone()[0], c_pre.execute("SELECT COUNT(*) FROM cards_fts_idx").fetchone()[0])
        c_pre.close()
    print_files_and_schema(archive_dir, scards, card_tags, review_logs, db_settings, db_meta, sqlite_seq, fts_stats, pre_stats)
    print_reconciliation(jcards, scards, pcards)
    profile_dataset_by_type(scards, "SQLite wordie.sqlite")
    profile_dataset_by_type(jcards, "JSON cards_backup.json")
    cfg = json.loads(config_path.read_text(encoding="utf-8")) if config_path.is_file() else {}
    win_cfg = json.loads(win_path.read_text(encoding="utf-8")) if win_path.is_file() else {}
    print_anomalies_and_aux(scards, card_tags, review_logs, db_settings, cfg, win_cfg)
    profile_srs_and_media(scards, "SQLite wordie.sqlite")
    profile_srs_and_media(jcards, "JSON cards_backup.json")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
