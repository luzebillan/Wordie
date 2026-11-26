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
ORCHESTRATOR_PATHS = ["docs/ROADMAP.md", "docs/STATUS.md", "docs/steps/*.yaml", "docs/gates/*.md", MANIFEST_REL]
COMMIT_RE = re.compile(r"^(feat|fix|chore|docs|refactor|test|ci|build|perf)\((S-\d{3}[a-z]?|G\d+|orchestrator)\): .{1,85}$")
ESCAPE_RE = re.compile(r"\beslint-disable\b|@(?:ts-ignore|ts-expect-error|ts-nocheck)\b")
SHA256_RE = re.compile(r"\A[0-9a-f]{64}\Z")
TEST_SUFFIXES = (".test.ts", ".test.tsx", ".spec.ts", ".spec.tsx")

def _is_ui_pat(pat: str) -> bool:
    norm = pat.replace("\\", "/")
    return norm.startswith("src/renderer/") and not norm.startswith("src/renderer/boundary/") and not match_glob("src/renderer/boundary/index.ts", norm)

def check_orchestrator_test_locks(tracked_tests: list[str], manifest: dict[str, Any]) -> list[str]:
    locked = {p.replace("\\", "/") for p in manifest.get("lockedTestFiles", [])}
    unlocked = sorted(
        norm for raw in tracked_tests
        if (norm := raw.replace("\\", "/")) and norm.endswith(TEST_SUFFIXES) and not match_glob(norm, "test/harness/**") and norm not in locked
    )
    return [f"unlocked test file(s) present after orchestrator commit: {unlocked}"] if unlocked else []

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

def check_monotonic_test_lock(old_manifest: dict[str, Any], new_manifest: dict[str, Any]) -> list[str]:
    errors: list[str] = []
    for key in ("schemaVersion", "lineEndings", "lockedGlobs"):
        if old_manifest.get(key) != new_manifest.get(key):
            errors.append(f"manifest {key} changed")
    if set(new_manifest) != set(old_manifest):
        errors.append("manifest top-level keys changed")
    old_tests_raw, new_tests_raw = old_manifest.get("lockedTestFiles", []), new_manifest.get("lockedTestFiles", [])
    old_files, new_files = old_manifest.get("files", {}), new_manifest.get("files", {})
    if not (isinstance(old_tests_raw, list) and isinstance(new_tests_raw, list) and all(isinstance(p, str) for p in old_tests_raw + new_tests_raw)):
        return errors + ["manifest lockedTestFiles must be a list of strings"]
    if not (isinstance(old_files, dict) and isinstance(new_files, dict)):
        return errors + ["manifest files must be an object"]
    old_tests, new_tests = set(old_tests_raw), set(new_tests_raw)
    if len(new_tests_raw) != len(new_tests):
        errors.append("lockedTestFiles contains duplicate entries")
    if removed := sorted(old_tests - new_tests):
        errors.append(f"lockedTestFiles removed entries: {removed}")
    added = new_tests - old_tests
    if not added:
        errors.append("no new lockedTestFiles added (no-op manifest edit forbidden)")
    for rel in sorted(added):
        if rel == MANIFEST_REL or "\\" in rel or any(s in ("", ".", "..") for s in rel.split("/")) or not match_glob(rel, "test/**"):
            errors.append(f"invalid lockedTestFiles addition outside test/**: {rel}")
    for rel, old_digest in sorted(old_files.items()):
        if rel not in new_files:
            errors.append(f"manifest removed file entry: {rel}")
        elif new_files[rel] != old_digest:
            errors.append(f"manifest modified existing file hash: {rel}")
    added_files = set(new_files) - set(old_files)
    if extra := sorted(added_files - added):
        errors.append(f"manifest added non-lockedTestFiles entries: {extra}")
    if missing := sorted(added - added_files):
        errors.append(f"lockedTestFiles entries missing from files: {missing}")
    for rel in sorted(added & added_files):
        val = new_files[rel]
        if not isinstance(val, str) or not SHA256_RE.fullmatch(val):
            errors.append(f"invalid sha256 digest for {rel}")
    return errors

def _load_manifest_at(ref: str) -> dict[str, Any] | None:
    try:
        data = json.loads(_git("show", f"{ref}:{MANIFEST_REL}"))
    except (subprocess.CalledProcessError, json.JSONDecodeError):
        return None
    return data if isinstance(data, dict) else None

def _load_manifest_pair(old_ref: str, new_ref: str | None) -> tuple[dict[str, Any], dict[str, Any]] | None:
    old_m = _load_manifest_at(old_ref)
    if new_ref is not None:
        new_m = _load_manifest_at(new_ref)
    else:
        try:
            raw = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
            new_m = raw if isinstance(raw, dict) else None
        except (OSError, json.JSONDecodeError):
            new_m = None
    return (old_m, new_m) if old_m is not None and new_m is not None else None

def check_changes(
    brief: dict[str, Any],
    counts: dict[str, int],
    statuses: dict[str, str],
    label: str,
    manifest_pair: tuple[dict[str, Any], dict[str, Any]] | None = None,
    base_manifest: dict[str, Any] | None = None,
) -> list[str]:
    manifest = base_manifest if base_manifest is not None else (manifest_pair[0] if manifest_pair is not None else json.loads(MANIFEST_PATH.read_text(encoding="utf-8")))
    locked_globs = list(dict.fromkeys(LOCKED_GLOBS + list(manifest.get("lockedGlobs", []))))
    locked_tests = {p.replace("\\", "/") for p in manifest.get("lockedTestFiles", [])}
    allowed, budget, kind, errors = list(brief["allowed_paths"]), int(brief["diff_budget"]), str(brief["kind"]), []
    th = json.loads(THRESHOLDS_PATH.read_text(encoding="utf-8"))
    is_ui = kind == "build" and any(_is_ui_pat(p) for p in allowed) and all(_is_ui_pat(p) or p.replace("\\", "/").startswith("test/") for p in allowed)
    ceiling = int(th["diffBudgetUi"]) if is_ui else int(th["diffBudgetDefault"])
    if budget <= 0 or budget > ceiling:
        errors.append(f"{label}: diff_budget {budget} violates ceiling (1..{ceiling})")
    for rel in sorted(counts):
        if not any(match_glob(rel, pat) for pat in allowed):
            errors.append(f"{label}: path outside allowed_paths: {rel}")
        is_locked = rel == MANIFEST_REL or rel in locked_tests or any(match_glob(rel, g) for g in locked_globs)
        if is_locked and kind != "governance":
            if kind == "orchestrator" and rel == MANIFEST_REL:
                if statuses.get(rel) != "M" or manifest_pair is None:
                    errors.append(f"{label}: cannot verify monotonic test lock without manifest diff")
                else:
                    errors.extend(f"{label}: {e}" for e in check_monotonic_test_lock(manifest_pair[0], manifest_pair[1]))
            elif not (kind == "test-author" and statuses.get(rel) == "A" and match_glob(rel, "test/**") and rel not in locked_tests):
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

def _check_orchestrator_ref(ref: str, label: str) -> list[str]:
    manifest = _load_manifest_at(ref)
    if manifest is None:
        return [f"{label}: cannot load manifest at {ref} for test-lock check"]
    tracked = [p for p in _git("ls-tree", "-r", "--name-only", "-z", ref, "test").split("\0") if p]
    return [f"{label}: {e}" for e in check_orchestrator_test_locks(tracked, manifest)]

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
                counts, statuses = _collect_diff(f"{c}~1..{c}")
                base_m = _load_manifest_at(f"{c}~1")
                pair = _load_manifest_pair(f"{c}~1", c) if brief["kind"] == "orchestrator" and MANIFEST_REL in counts else None
                errors.extend(check_changes(brief, counts, statuses, f"{c[:7]}({scope})", pair, base_m))
                if brief["kind"] == "orchestrator":
                    errors.extend(_check_orchestrator_ref(c, f"{c[:7]}({scope})"))
    if brief_path:
        brief = parse_brief(brief_path)
        counts, statuses = _collect_diff(f"{base}..{head}")
        base_m = _load_manifest_at(base)
        pair = _load_manifest_pair(base, head) if brief["kind"] == "orchestrator" and MANIFEST_REL in counts else None
        errors.extend(check_changes(brief, counts, statuses, f"{base[:7]}..{head[:7]}", pair, base_m))
        if brief["kind"] == "orchestrator":
            errors.extend(_check_orchestrator_ref(head, f"{base[:7]}..{head[:7]}"))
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
        brief = parse_brief(args.brief)
        counts, statuses = _collect_diff("HEAD", True)
        base_m = _load_manifest_at("HEAD")
        pair = _load_manifest_pair("HEAD", None) if brief["kind"] == "orchestrator" and MANIFEST_REL in counts else None
        errors = check_changes(brief, counts, statuses, f"working-tree({args.brief.name})", pair, base_m)
        if brief["kind"] == "orchestrator":
            cur_m = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
            tracked = [p for p in _git("ls-files", "-z", "--cached", "--others", "--exclude-standard", "test").split("\0") if p and (REPO_ROOT / p).is_file()]
            errors.extend(f"working-tree({args.brief.name}): {e}" for e in check_orchestrator_test_locks(tracked, cur_m))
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
