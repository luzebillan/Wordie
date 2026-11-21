#!/usr/bin/env python3
"""Scope, diff budget, Conventional Commits, locked-file, and W14 escape guard."""
from __future__ import annotations
import argparse, json, pathlib, re, subprocess, sys
from typing import Any

REPO_ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.dont_write_bytecode = True
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))
from scripts.check_locked_manifest import LOCKED_GLOBS, MANIFEST_REL, match_glob

THRESHOLDS_PATH = REPO_ROOT / "governance" / "thresholds.json"
MANIFEST_PATH = REPO_ROOT / MANIFEST_REL
GENERATED_EXCLUDED = {"package-lock.json", MANIFEST_REL}
ORCHESTRATOR_PATHS = ["docs/ROADMAP.md", "docs/STATUS.md", "docs/steps/*.yaml", "docs/gates/*.md"]
COMMIT_RE = re.compile(r"^(feat|fix|chore|docs|refactor|test|ci|build|perf)\((S-\d{3}[a-z]?|G\d+|orchestrator)\): .{1,85}$")
ESCAPE_RE = re.compile(r"\beslint-disable\b|@(?:ts-ignore|ts-expect-error|ts-nocheck)\b")

def _clean_scalar(raw: str) -> str:
    quote: str | None = None
    for i, ch in enumerate(raw):
        if quote:
            quote = None if ch == quote else quote
        elif ch in ("'", '"'):
            quote = ch
        elif ch == "#" and (i == 0 or raw[i - 1].isspace()):
            raw = raw[:i]
            break
    val = raw.strip()
    return val[1:-1] if len(val) >= 2 and val[0] == val[-1] and val[0] in ("'", '"') else val

def parse_brief(path: pathlib.Path) -> dict[str, Any]:
    lines, data, i = path.read_text(encoding="utf-8").splitlines(), {}, 0
    while i < len(lines):
        line = lines[i]
        if line and not line[0].isspace() and not line.startswith("#") and ":" in line:
            key, rest = (s.strip() for s in line.split(":", 1))
            if key in ("id", "kind"): data[key] = _clean_scalar(rest)
            elif key == "diff_budget": data[key] = int(_clean_scalar(rest))
            elif key == "allowed_paths":
                inline = _clean_scalar(rest)
                if inline.startswith("[") and inline.endswith("]"):
                    inner = inline[1:-1].strip()
                    data[key] = [_clean_scalar(x) for x in inner.split(",") if x.strip()] if inner else []
                else:
                    paths, i = [], i + 1
                    while i < len(lines) and (not lines[i].strip() or lines[i].strip().startswith("#") or lines[i][0].isspace()):
                        s = lines[i].strip()
                        if s.startswith("-"): paths.append(_clean_scalar(s[1:]))
                        i += 1
                    data[key] = paths
                    continue
        i += 1
    return data

def _git(*args: str) -> str:
    return subprocess.run(["git", *args], cwd=REPO_ROOT, capture_output=True, check=True).stdout.decode("utf-8")

def validate_commit_msg(subject: str) -> tuple[bool, str | None]:
    m = COMMIT_RE.match(subject) if len(subject) <= 100 else None
    return (True, m.group(2)) if m else (False, None)

def _collect_diff(rev_spec: str, include_untracked: bool = False) -> tuple[dict[str, int], dict[str, str]]:
    counts: dict[str, int] = {}
    for entry in _git("diff", "--numstat", "--no-renames", "-z", rev_spec).split("\0"):
        if "\t" in entry:
            a, d, rel = entry.split("\t", 2)
            counts[rel.replace("\\", "/")] = 0 if a == "-" or d == "-" else int(a) + int(d)
    toks = [t for t in _git("diff", "--name-status", "--no-renames", "-z", rev_spec).split("\0") if t]
    statuses = {toks[i + 1].replace("\\", "/"): toks[i][0] for i in range(0, len(toks) - 1, 2)}
    if include_untracked:
        for rel in _git("ls-files", "-z", "--others", "--exclude-standard").split("\0"):
            if rel and not rel.endswith(".pyc") and (REPO_ROOT / rel).is_file():
                norm = rel.replace("\\", "/")
                counts[norm], statuses[norm] = len((REPO_ROOT / norm).read_bytes().splitlines()), "A"
    return counts, statuses

def check_changes(brief: dict[str, Any], counts: dict[str, int], statuses: dict[str, str], label: str) -> list[str]:
    manifest = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
    locked_globs = list(dict.fromkeys(LOCKED_GLOBS + list(manifest.get("lockedGlobs", []))))
    locked_tests = {p.replace("\\", "/") for p in manifest.get("lockedTestFiles", [])}
    allowed, budget, kind, errors = list(brief["allowed_paths"]), int(brief["diff_budget"]), str(brief["kind"]), []
    for rel in sorted(counts):
        if not any(match_glob(rel, pat) for pat in allowed):
            errors.append(f"{label}: path outside allowed_paths: {rel}")
        is_locked = rel == MANIFEST_REL or rel in locked_tests or any(match_glob(rel, g) for g in locked_globs)
        if is_locked and kind != "governance":
            if not (kind == "test-author" and statuses.get(rel) == "A" and match_glob(rel, "test/**") and rel not in locked_tests):
                errors.append(f"{label}: locked file modified by kind={kind}: {rel}")
    counted = sum(n for rel, n in counts.items() if rel not in GENERATED_EXCLUDED)
    if counted > budget:
        errors.append(f"{label}: diff budget exceeded ({counted} > {budget})")
    return errors

def check_directive_escapes(root: pathlib.Path) -> list[str]:
    th = json.loads(THRESHOLDS_PATH.read_text(encoding="utf-8"))
    dom_max, else_max = int(th["directiveEscapesDomainServicesMax"]), int(th["directiveEscapesElsewhereMax"])
    dom_hits: list[str] = []
    else_hits: list[str] = []
    for top in ("src", "test"):
        for p in sorted((root / top).rglob("*")) if (root / top).is_dir() else []:
            if p.is_file() and p.suffix in (".ts", ".tsx"):
                rel = p.relative_to(root).as_posix()
                bucket = dom_hits if (match_glob(rel, "src/domain/**") or match_glob(rel, "src/main/services/**")) else else_hits
                for lineno, line in enumerate(p.read_text(encoding="utf-8").splitlines(), 1):
                    bucket.extend(f"{rel}:{lineno}" for _ in ESCAPE_RE.findall(line))
    errors = ([f"W14 domain/services escapes {len(dom_hits)} > {dom_max}: {dom_hits[:5]}"] if len(dom_hits) > dom_max else [])
    if len(else_hits) > else_max:
        errors.append(f"W14 global escapes {len(else_hits)} > {else_max}: {else_hits[:5]}")
    return errors

def _brief_for_scope(scope: str) -> dict[str, Any]:
    if scope == "orchestrator":
        budget = int(json.loads(THRESHOLDS_PATH.read_text(encoding="utf-8"))["diffBudgetDefault"])
        return {"id": "orchestrator", "kind": "orchestrator", "diff_budget": budget, "allowed_paths": ORCHESTRATOR_PATHS}
    path = REPO_ROOT / "docs" / "steps" / f"{scope}.yaml"
    if not path.is_file():
        raise FileNotFoundError(f"Step brief not found: {path}")
    return parse_brief(path)

def _check_commit_range(base: str, head: str, brief_path: pathlib.Path | None) -> list[str]:
    errors: list[str] = []
    for c in [x for x in _git("rev-list", "--no-merges", "--reverse", f"{base}..{head}").splitlines() if x]:
        subj = _git("log", "-1", "--format=%s", c).strip()
        ok, scope = validate_commit_msg(subj)
        if not ok or scope is None:
            errors.append(f"commit {c[:7]}: invalid Conventional Commit: {subj!r}")
        elif not brief_path:
            try:
                brief = _brief_for_scope(scope)
            except FileNotFoundError as exc:
                errors.append(f"commit {c[:7]}: {exc}")
            else:
                errors.extend(check_changes(brief, *_collect_diff(f"{c}~1..{c}"), f"{c[:7]}({scope})"))
    if brief_path:
        errors.extend(check_changes(parse_brief(brief_path), *_collect_diff(f"{base}..{head}"), f"{base[:7]}..{head[:7]}"))
    return errors

def main() -> int:
    p = argparse.ArgumentParser(description="Wordie v3 scope, commit, locked-file, and W14 escape guard.")
    p.add_argument("--brief", type=pathlib.Path); p.add_argument("--working-tree", action="store_true")
    p.add_argument("--base"); p.add_argument("--head")
    p.add_argument("--check-commit-msg"); p.add_argument("--escapes-root", type=pathlib.Path)
    args = p.parse_args()
    if args.check_commit_msg is not None:
        ok, scope = validate_commit_msg(args.check_commit_msg)
        print(f"commit-msg: {'OK' if ok else 'FAIL'} (scope={scope})")
        return 0 if ok else 1
    if args.escapes_root is not None:
        errs = check_directive_escapes(args.escapes_root.resolve())
        for e in errs: print(f"FAIL: {e}", file=sys.stderr)
        print(f"directive-escapes: errors={len(errs)}")
        return 1 if errs else 0
    if args.working_tree:
        if not args.brief: p.error("--working-tree requires --brief")
        errors = check_changes(parse_brief(args.brief), *_collect_diff("HEAD", True), f"working-tree({args.brief.name})")
    elif args.base and args.head:
        errors = _check_commit_range(args.base, args.head, args.brief)
    else:
        p.error("Specify --working-tree, --base/--head, --check-commit-msg, or --escapes-root")
    errors.extend(check_directive_escapes(REPO_ROOT))
    for e in errors: print(f"FAIL: {e}", file=sys.stderr)
    print(f"check-scope: errors={len(errors)}")
    return 1 if errors else 0

if __name__ == "__main__":
    raise SystemExit(main())
