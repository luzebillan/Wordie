#!/usr/bin/env python3
from __future__ import annotations
import json, pathlib, re, sys

sys.stdout.reconfigure(encoding="utf-8")
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent / "scripts"))
from generate_rewrite_eval import ARCHIVE_DB, VISIBLE_PATH, card_english_expr, content_lemmas, load_cards_from_temp_copy

def q3_queries(draft: str) -> list[str]:
    sents = [s.strip() for s in re.split(r"(?<!\bMR)[.!?]+\s+", draft.strip()) if s.strip()]
    toks = draft.strip().split()
    wins = [" ".join(toks[i : i + w]) for w in (4, 6, 8, 10) for i in range(0, max(0, len(toks) - w + 1), 2)]
    return sents + wins

cards = load_cards_from_temp_copy(ARCHIVE_DB)
vis = json.loads(VISIBLE_PATH.read_text(encoding="utf-8"))
texts = [t for c in vis for t in [c["cleanDraft"], *q3_queries(c["cleanDraft"])]] + [card_english_expr(c) for c in cards.values()]
print(json.dumps([[t, sorted(content_lemmas(t))] for t in texts]))
