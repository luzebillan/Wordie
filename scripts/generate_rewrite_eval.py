#!/usr/bin/env python3
"""Deterministic generator and validator for Wordie v3 Practice Rewrite eval sets (S-008).

Copies wordie.sqlite from the read-only v2 archive to a temporary directory before opening
(ADR-0005), deterministically samples target cards (seed = 20261029) across the 1,064
eligible cards, and validates eval/rewrite-visible.json and wordie-holdout/rewrite-hidden.json
against eval/case-schema.json and all ADR-0006 invariants without printing hidden holdout text.
"""

from __future__ import annotations

import json
import pathlib
import random
import re
import shutil
import sqlite3
import sys
import tempfile
from collections import Counter

sys.stdout.reconfigure(encoding="utf-8")

SEED = 20261029
EXCLUDED_IDS = {11, 725}
RESERVED_IDS = {154, 198, 483}
REPO_ROOT = pathlib.Path(__file__).resolve().parent.parent
SCHEMA_PATH = REPO_ROOT / "eval" / "case-schema.json"
VISIBLE_PATH = REPO_ROOT / "eval" / "rewrite-visible.json"
HIDDEN_PATH = pathlib.Path(r"C:\Users\luzeb\Documents\wordie-holdout\rewrite-hidden.json")
ARCHIVE_DB = pathlib.Path(r"C:\Users\luzeb\Documents\wordie-archive-2026-10-27\appdata-wordie\wordie.sqlite")

TYPE_TO_KIND = {
    "Useful Expressions": "useful_expression",
    "Daily Words": "daily_word",
    "Glossary": "glossary",
    "Ready Versions": "ready_version",
}
KIND_QUOTAS = {"useful_expression": 12, "daily_word": 8, "glossary": 6, "ready_version": 4}
STOP_WORDS = {
    "a", "an", "and", "are", "as", "at", "be", "by", "for", "from", "have", "in", "into",
    "is", "it", "of", "on", "one", "ones", "oneself", "or", "out", "over", "s", "sb", "so",
    "some", "sth", "that", "the", "their", "this", "through", "to", "under", "up", "very",
    "what", "when", "where", "with", "your", "around", "down", "away", "back", "more",
    "most", "much", "many", "well", "good", "long", "high", "full", "make", "take", "give",
    "keep", "turn", "come", "fall", "onto", "about", "another", "among", "across", "ahead",
}
IRREGULAR_LEMMAS = {
    "grew": "grow", "grown": "grow", "held": "hold", "knives": "knife", "leaves": "leaf",
    "lost": "lose", "men": "man", "mice": "mouse", "paid": "pay", "put": "put",
    "ran": "run", "children": "child", "feet": "foot", "teeth": "tooth", "driven": "drive",
}


def load_cards_from_temp_copy(archive_db: pathlib.Path) -> dict[int, dict]:
    if not archive_db.is_file():
        raise FileNotFoundError(f"Missing archive SQLite database: {archive_db}")
    tmp_dir = pathlib.Path(tempfile.mkdtemp(prefix="wordie_s008_"))
    try:
        db_copy = tmp_dir / "wordie.sqlite"
        shutil.copy2(archive_db, db_copy)
        conn = sqlite3.connect(f"file:{db_copy.as_posix()}?mode=ro", uri=True)
        conn.row_factory = sqlite3.Row
        rows = [dict(r) for r in conn.execute("SELECT id, type, front, back, style, label FROM cards ORDER BY id")]
        conn.close()
    finally:
        shutil.rmtree(tmp_dir, ignore_errors=True)
    return {r["id"]: r for r in rows}


def card_english_expr(card: dict) -> str:
    if card["type"] == "Useful Expressions":
        return str(card["front"])
    if card["type"] == "Glossary":
        return str(card["front"]).splitlines()[1]
    return str(card["back"])


def lemma(word: str) -> str:
    w = word.lower().strip(".,?!:;\"'()")
    if w in IRREGULAR_LEMMAS:
        return IRREGULAR_LEMMAS[w]
    if len(w) > 5 and w.endswith("ies"):
        return w[:-3] + "y"
    if len(w) > 5 and w.endswith("ing"):
        stem = w[:-3]
        return stem[:-1] if len(stem) > 3 and stem[-1] == stem[-2] else stem
    if len(w) > 4 and w.endswith("ed"):
        stem = w[:-2]
        return stem[:-1] if len(stem) > 3 and stem[-1] == stem[-2] else stem
    if len(w) > 4 and w.endswith("es") and not w.endswith(("ses", "xes", "zes")):
        return w[:-1]
    if len(w) > 3 and w.endswith("s") and not w.endswith(("ss", "us", "is")):
        return w[:-1]
    return w


def content_lemmas(text: str) -> set[str]:
    tokens = re.findall(r"[A-Za-z]+", text.lower())
    return {lemma(t) for t in tokens if t not in STOP_WORDS and lemma(t) not in STOP_WORDS and len(t) >= 3}


def trap_words(expr: str) -> list[str]:
    return [w.strip(".,?!()") for w in expr.lower().split() if w.isalpha() and len(w) >= 4 and w not in STOP_WORDS]


def sample_target_plan(cards: dict[int, dict]) -> dict[str, list[int]]:
    eligible = [c for cid, c in sorted(cards.items()) if cid not in EXCLUDED_IDS]
    rng = random.Random(SEED)
    pool = {
        t: [c for c in eligible if c["type"] == t and c["id"] not in RESERVED_IDS and card_english_expr(c)[0].islower()]
        for t in TYPE_TO_KIND
    }
    vis_ue = rng.sample(pool["Useful Expressions"], 11)
    hid_ue = rng.sample([c for c in pool["Useful Expressions"] if c not in vis_ue], 12)
    vis_dw = rng.sample(pool["Daily Words"], 8)
    hid_dw = rng.sample([c for c in pool["Daily Words"] if c not in vis_dw], 8)
    vis_gl = rng.sample(pool["Glossary"], 6)
    hid_gl = rng.sample([c for c in pool["Glossary"] if c not in vis_gl], 6)
    vis_rv = rng.sample(pool["Ready Versions"], 4)
    hid_rv = rng.sample([c for c in pool["Ready Versions"] if c not in vis_rv], 4)
    used = RESERVED_IDS | {c["id"] for grp in (vis_ue, hid_ue, vis_dw, hid_dw, vis_gl, hid_gl, vis_rv, hid_rv) for c in grp}
    trap_pool = [c for c in pool["Useful Expressions"] if c["id"] not in used and len(trap_words(c["front"])) >= 2]
    vis_traps = rng.sample(trap_pool, 9)
    hid_traps = rng.sample([c for c in trap_pool if c not in vis_traps], 10)
    return {
        "vis_pos": [483, 154] + [c["id"] for c in vis_ue + vis_dw + vis_gl + vis_rv],
        "hid_pos": [c["id"] for c in hid_ue + hid_dw + hid_gl + hid_rv],
        "vis_trap": [198] + [c["id"] for c in vis_traps],
        "hid_trap": [c["id"] for c in hid_traps],
    }


def validate_case_schema(cases: list[dict], schema: dict, split_name: str) -> None:
    req_keys = set(schema["items"]["required"])
    id_re = re.compile(schema["items"]["properties"]["id"]["pattern"])
    valid_cats = set(schema["items"]["properties"]["category"]["enum"])
    valid_err_types = {"grammar", "spelling", "punctuation", "fragment"}
    valid_kinds = set(KIND_QUOTAS)
    if not isinstance(cases, list) or len(cases) != 50:
        raise ValueError(f"{split_name}: expected 50 cases, got {len(cases) if isinstance(cases, list) else type(cases)}")
    prefix = "RW-VIS-" if split_name == "visible" else "RW-HID-"
    expected_ids = [f"{prefix}{i:03d}" for i in range(1, 51)]
    if [c.get("id") for c in cases] != expected_ids:
        raise ValueError(f"{split_name}: case IDs do not match {expected_ids[0]}..{expected_ids[-1]}")
    for c in cases:
        if set(c.keys()) != req_keys or not id_re.match(c["id"]) or c["split"] != split_name:
            raise ValueError(f"{c.get('id')}: invalid top-level keys or split")
        if c["category"] not in valid_cats or not c["draft"].strip() or not c["cleanDraft"].strip() or not c["notes"].strip():
            raise ValueError(f"{c['id']}: invalid category or empty text fields")
        validate_subarrays_schema(c, valid_err_types, valid_kinds)


def validate_subarrays_schema(case: dict, valid_err_types: set[str], valid_kinds: set[str]) -> None:
    for corr in case["expectedCorrections"]:
        if set(corr.keys()) != {"span", "acceptableReplacements", "errorType"} or corr["errorType"] not in valid_err_types:
            raise ValueError(f"{case['id']}: invalid expectedCorrections entry")
        if not corr["span"] or not corr["acceptableReplacements"] or not all(corr["acceptableReplacements"]):
            raise ValueError(f"{case['id']}: empty span or replacement in expectedCorrections")
    for edit in case["acceptableEdits"]:
        if set(edit.keys()) != {"targetSpan", "acceptableCardIds", "referenceReplacements", "cardKind"}:
            raise ValueError(f"{case['id']}: invalid acceptableEdits keys")
        cids = edit["acceptableCardIds"]
        if edit["cardKind"] not in valid_kinds or not edit["targetSpan"] or not edit["referenceReplacements"]:
            raise ValueError(f"{case['id']}: invalid acceptableEdits values")
        if not cids or len(set(cids)) != len(cids) or not all(isinstance(x, int) and 1 <= x <= 1066 for x in cids):
            raise ValueError(f"{case['id']}: invalid acceptableCardIds")
    fids = case["forbiddenCardIds"]
    if len(set(fids)) != len(fids) or not all(isinstance(x, int) and 1 <= x <= 1066 for x in fids):
        raise ValueError(f"{case['id']}: invalid forbiddenCardIds")


def validate_linguistic_invariants(cases: list[dict], cards: dict[int, dict], split_name: str) -> Counter:
    kind_counts: Counter = Counter()
    for c in cases:
        reconstructed = c["draft"]
        for corr in c["expectedCorrections"]:
            if corr["span"] not in reconstructed:
                raise ValueError(f"{c['id']}: correction span {corr['span']!r} missing from draft")
            reconstructed = reconstructed.replace(corr["span"], corr["acceptableReplacements"][0])
        if reconstructed != c["cleanDraft"] or (bool(c["expectedCorrections"]) == (c["draft"] == c["cleanDraft"])):
            raise ValueError(f"{c['id']}: Pass A reconstruction mismatch")
        if c["acceptableEdits"]:
            kind_counts[c["acceptableEdits"][0]["cardKind"]] += 1
        for edit in c["acceptableEdits"]:
            check_edit_invariants(c, edit, cards)
        check_category_invariants(c, cards)
    if dict(kind_counts) != KIND_QUOTAS:
        raise ValueError(f"{split_name}: cardKind quota mismatch: {dict(kind_counts)} != {KIND_QUOTAS}")
    return kind_counts


def check_edit_invariants(case: dict, edit: dict, cards: dict[int, dict]) -> None:
    span, repl = edit["targetSpan"], edit["referenceReplacements"][0]
    if span not in case["cleanDraft"] or span == repl:
        raise ValueError(f"{case['id']}: targetSpan missing or no-op replacement (RW-21a/b)")
    span_lemmas, repl_lemmas = content_lemmas(span), content_lemmas(repl)
    for cid in edit["acceptableCardIds"]:
        if cid not in cards or cid in EXCLUDED_IDS:
            raise ValueError(f"{case['id']}: invalid card id {cid}")
        if TYPE_TO_KIND[cards[cid]["type"]] != edit["cardKind"]:
            raise ValueError(f"{case['id']}: card {cid} kind mismatch")
        expr_lemmas = content_lemmas(card_english_expr(cards[cid]))
        if not expr_lemmas or not (expr_lemmas & repl_lemmas):
            raise ValueError(f"{case['id']}: replacement does not contain card #{cid} expression lemma (RW-21c)")
        if expr_lemmas & span_lemmas:
            raise ValueError(f"{case['id']}: targetSpan shares content lemma with card #{cid} (RW-22)")


def check_category_invariants(case: dict, cards: dict[int, dict]) -> None:
    cat, edits, fids = case["category"], case["acceptableEdits"], case["forbiddenCardIds"]
    if cat == "zero_fit" and (edits or fids):
        raise ValueError(f"{case['id']}: zero_fit must have empty edits and forbiddenCardIds")
    if cat == "collision_trap" and (edits or not fids):
        raise ValueError(f"{case['id']}: collision_trap must have empty edits and non-empty forbiddenCardIds")
    if cat == "positive_fit" and (not edits or fids):
        raise ValueError(f"{case['id']}: positive_fit must have non-empty edits and empty forbiddenCardIds")
    draft_lemmas = content_lemmas(case["cleanDraft"])
    for fid in fids:
        if fid not in cards or fid in EXCLUDED_IDS:
            raise ValueError(f"{case['id']}: invalid forbidden card {fid}")
        if not (content_lemmas(card_english_expr(cards[fid])) & draft_lemmas):
            raise ValueError(f"{case['id']}: collision trap missing surface token overlap for card #{fid}")


def verify_all(write_canonical: bool) -> int:
    cards = load_cards_from_temp_copy(ARCHIVE_DB)
    eligible_count = sum(1 for cid in cards if cid not in EXCLUDED_IDS)
    plan = sample_target_plan(cards)
    schema = json.loads(SCHEMA_PATH.read_text(encoding="utf-8"))
    vis_raw, hid_raw = VISIBLE_PATH.read_text(encoding="utf-8"), HIDDEN_PATH.read_text(encoding="utf-8")
    vis, hid = json.loads(vis_raw), json.loads(hid_raw)
    vis_canon = json.dumps(vis, indent=2, ensure_ascii=False) + "\n"
    hid_canon = json.dumps(hid, indent=2, ensure_ascii=False) + "\n"
    if write_canonical:
        VISIBLE_PATH.write_text(vis_canon, encoding="utf-8")
        HIDDEN_PATH.write_text(hid_canon, encoding="utf-8")
    elif vis_raw != vis_canon or hid_raw != hid_canon:
        raise ValueError("JSON files are not in canonical formatting")
    validate_case_schema(vis, schema, "visible")
    validate_case_schema(hid, schema, "hidden")
    validate_linguistic_invariants(vis, cards, "visible")
    validate_linguistic_invariants(hid, cards, "hidden")
    check_global_invariants(vis, hid, plan, len(cards), eligible_count)
    return 0


def check_global_invariants(vis: list[dict], hid: list[dict], plan: dict[str, list[int]], total: int, eligible: int) -> None:
    vis_pos = [cid for c in vis for e in c["acceptableEdits"] for cid in e["acceptableCardIds"]]
    hid_pos = [cid for c in hid for e in c["acceptableEdits"] for cid in e["acceptableCardIds"]]
    vis_trap = [cid for c in vis for cid in c["forbiddenCardIds"]]
    hid_trap = [cid for c in hid for cid in c["forbiddenCardIds"]]
    if vis_pos != plan["vis_pos"] or hid_pos != plan["hid_pos"] or vis_trap != plan["vis_trap"] or hid_trap != plan["hid_trap"]:
        raise ValueError("Sampled card IDs do not match seed 20261029 target plan")
    if (set(vis_pos) | set(vis_trap)) & (set(hid_pos) | set(hid_trap)):
        raise ValueError("Disjointness violation between visible and hidden card IDs")
    vis_err = sum(1 for c in vis if c["expectedCorrections"])
    hid_err = sum(1 for c in hid if c["expectedCorrections"])
    vis_cats, hid_cats = Counter(c["category"] for c in vis), Counter(c["category"] for c in hid)
    if vis_err != 25 or hid_err != 25 or len({c["cleanDraft"] for c in vis + hid}) != 100:
        raise ValueError(f"Error count ({vis_err}, {hid_err}) or unique draft count mismatch")
    if vis_cats != {"positive_fit": 29, "collision_trap": 9, "zero_fit": 10, "real_regression": 2}:
        raise ValueError(f"Visible category mismatch: {dict(vis_cats)}")
    if hid_cats != {"positive_fit": 30, "collision_trap": 10, "zero_fit": 10}:
        raise ValueError(f"Hidden category mismatch: {dict(hid_cats)}")
    if 198 not in vis[0]["forbiddenCardIds"] or not vis[1]["draft"].startswith("Air pollution is not only worrying Beijing recently"):
        raise ValueError("Mandatory RW-E1 or RW-E2 regression case check failed")
    print(f"SQLite cards={total} eligible={eligible} seed={SEED}")
    print(f"visible={len(vis)} (pos=30 trap=10 zero=10 err={vis_err}) hidden={len(hid)} (pos=30 trap=10 zero=10 err={hid_err})")
    print(f"overlap={len(set(vis_pos) & set(hid_pos))} rw_e1=PASS rw_e2=PASS schema=PASS rw_21_22=PASS status=OK")


if __name__ == "__main__":
    verify_only = "--verify" in sys.argv[1:]
    raise SystemExit(verify_all(write_canonical=not verify_only))
