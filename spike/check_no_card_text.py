#!/usr/bin/env python3
from __future__ import annotations
import pathlib, sys

sys.dont_write_bytecode = True; sys.stdout.reconfigure(encoding="utf-8")
ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
from generate_rewrite_eval import ARCHIVE_DB, card_english_expr, load_cards_from_temp_copy

def card_gloss(c: dict) -> str:
    return str(c["back"]) if c["type"] == "Useful Expressions" else (str(c["back"]).splitlines()[1] if c["type"] == "Glossary" else str(c["front"]))

cards = load_cards_from_temp_copy(ARCHIVE_DB)
forbidden = {s.strip() for c in cards.values() for s in (card_english_expr(c), card_gloss(c)) if len(s.strip()) >= 6}
paths = [p for p in (ROOT / "spike").rglob("*") if p.is_file() and "node_modules" not in p.parts]
for rname in ("S-102a-results.md", "S-102-results.md", "S-102c-results.md"):
    if ( ROOT / "docs" / "spike" / rname ).is_file():
        paths.append(ROOT / "docs" / "spike" / rname)
for aname in ("0007-retrieval-and-embedding-strategy.md", "0008-error-model-and-result-types.md"):
    if (ROOT / "docs" / "adr" / aname).is_file():
        paths.append(ROOT / "docs" / "adr" / aname)
hits = [(str(p.relative_to(ROOT)), s[:20]) for p in paths for txt in [p.read_text(encoding="utf-8", errors="ignore")] for s in forbidden if s in txt]
print(f"checked_files={len(paths)} forbidden_strings={len(forbidden)} hits={len(hits)}")
raise SystemExit(1 if hits else 0)
