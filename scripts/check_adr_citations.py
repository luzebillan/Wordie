#!/usr/bin/env python3
"""Verify W7 source-cited metrics and JSON path references in docs/adr/*.md."""
from __future__ import annotations
import argparse, json, pathlib, re, sys

REPO_ROOT = pathlib.Path(__file__).resolve().parent.parent
JSON_SEARCH_DIRS = (REPO_ROOT, REPO_ROOT / "spike" / "results", REPO_ROOT / "eval", REPO_ROOT / "reports")
METRIC_RE = re.compile(
    r"(?:(?:R@\d+|Recall@\d+|Trap\w*@\d+|MRR|CompositeScore|Precision|VocabRecall|TrapViolationRate|ZeroFitFPR|p95)\s*=(?!=)"
    r"|\b\d+\.\d+\s*(?:ms|MB)\b|\b\d[\d,.]*\s*(?:total\s+LLM\s+)?tok/draft\b)"
)
TABLE_METRIC_RE = re.compile(
    r"^\|\s*`?(?:R@\d+|Recall@\d+|Trap\w*@\d+|MRR|CompositeScore|(?:Pass B\s+)?Precision|(?:Pass B\s+)?VocabRecall|TrapViolationRate|ZeroFitFPR|Local\s+p95\s+ms)`?\s*\|"
)
SOURCE_CITE_RE = re.compile(
    r"(?:\S+\.json\b|\bG\d+\.md\b|\bDATA_INVENTORY\.md\b|\bFEATURE_INVENTORY\.md\b|\bguardrail-verification\.md\b|\breports/\S+|\bspike/\S+|\bscripts/\S+)"
)
JSON_PATH_RE = re.compile(r"`([^`\s]+\.json)\s*(?:→|->)\s*([^`]+)`")
SEGMENT_RE = re.compile(r"([A-Za-z_][A-Za-z0-9_]*)|\[(\d+)(?:\.\.(\d+))?\]")

def resolve_json_file(filename: str) -> pathlib.Path | None:
    return next((b / filename for b in JSON_SEARCH_DIRS if (b / filename).is_file()), None)

def resolve_json_expr(data: object, expr: str) -> tuple[bool, str]:
    expr, nodes, pos = expr.strip(), [data], 0
    while pos < len(expr):
        if pos > 0 and expr[pos] == ".":
            pos += 1
        m = SEGMENT_RE.match(expr, pos)
        if not m:
            return False, f"invalid path syntax near {expr[pos:]!r}"
        key, idx_s, end_s = m.groups()
        nxt: list[object] = []
        if key is not None:
            for node in nodes:
                if not isinstance(node, dict) or key not in node:
                    return False, f"missing key {key!r}"
                nxt.append(node[key])
        else:
            start, end = int(idx_s), int(end_s) if end_s is not None else int(idx_s)
            for node in nodes:
                if not isinstance(node, list) or start < 0 or end < start or end >= len(node):
                    return False, f"index [{start}{f'..{end}' if end_s else ''}] out of range"
                nxt.extend(node[start : end + 1])
        nodes, pos = nxt, m.end()
    return (True, "") if pos > 0 else (False, "empty path expression")

def check_file(path: pathlib.Path, cache: dict[pathlib.Path, object]) -> list[str]:
    errors, in_fence = [], False
    for lineno, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
        stripped = line.lstrip()
        if stripped.startswith(("```", "~~~")):
            in_fence = not in_fence
            continue
        if in_fence: continue
        is_sep = stripped.startswith("|") and not stripped.replace("|", "").replace("-", "").replace(":", "").strip()
        if (METRIC_RE.search(line) or (not is_sep and TABLE_METRIC_RE.match(stripped))) and not SOURCE_CITE_RE.search(line):
            errors.append(f"{path.as_posix()}:{lineno}: uncited measured metric")
        for filename, expr in JSON_PATH_RE.findall(line):
            resolved = resolve_json_file(filename)
            if resolved is None:
                errors.append(f"{path.as_posix()}:{lineno}: cited JSON file not found: {filename}")
                continue
            if resolved not in cache: cache[resolved] = json.loads(resolved.read_text(encoding="utf-8"))
            ok, reason = resolve_json_expr(cache[resolved], expr)
            if not ok: errors.append(f"{path.as_posix()}:{lineno}: broken JSON path {filename} -> {expr}: {reason}")
    return errors

def main() -> int:
    p = argparse.ArgumentParser(description="Check W7 ADR metric citations and JSON paths.")
    p.add_argument("--files", nargs="+", type=pathlib.Path)
    targets = p.parse_args().files or sorted(f for f in (REPO_ROOT / "docs" / "adr").glob("*.md") if f.name != "0000-template.md")
    cache: dict[pathlib.Path, object] = {}
    errors = [e for path in targets for e in check_file(path, cache)]
    for err in errors: print(f"FAIL: {err}", file=sys.stderr)
    print(f"adr-citations: files={len(targets)} errors={len(errors)}")
    return 1 if errors else 0

if __name__ == "__main__":
    raise SystemExit(main())
