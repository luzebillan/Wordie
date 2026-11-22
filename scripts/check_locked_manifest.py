#!/usr/bin/env python3
"""Verify or regenerate governance/locked-manifest.json (GUARDRAILS.md §7, W14)."""
from __future__ import annotations
import argparse, hashlib, json, pathlib, re, subprocess, sys

REPO_ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.dont_write_bytecode = True
MANIFEST_REL = "governance/locked-manifest.json"
LOCKED_GLOBS: list[str] = [
    "AGENTS.md", "docs/process/**", "docs/adr/**", "docs/SPEC.md", "governance/**",
    "eslint.config.*", "tsconfig*.json", "stryker.config.*", "vitest.config.*",
    ".dependency-cruiser.*", "knip.*", ".jscpd.json", ".prettierrc*",
    ".github/workflows/**", "scripts/check_*.py", "package.json", "package-lock.json",
    "src/**/contracts/**", "prompts/**", "eval/**",
]
_GLOB_TOKENS = {"**/": "(?:.+/)?", "**": ".*", "*": "[^/]*", "?": "[^/]"}

def glob_to_regex(pattern: str) -> re.Pattern[str]:
    body = re.sub(r"\*\*/|\*\*|\*|\?|.", lambda m: _GLOB_TOKENS.get(m.group(0), re.escape(m.group(0))), pattern.replace("\\", "/"))
    return re.compile(f"^{body}$")

def match_glob(path: str, pattern: str) -> bool:
    return glob_to_regex(pattern).match(path.replace("\\", "/")) is not None

def list_repo_files(root: pathlib.Path = REPO_ROOT) -> list[str]:
    out = subprocess.run(["git", "ls-files", "-z", "--cached", "--others", "--exclude-standard"], cwd=root, capture_output=True, check=True).stdout.decode("utf-8")
    return sorted({p.replace("\\", "/") for p in out.split("\0") if p and (root / p).is_file()})

def hash_file(path: pathlib.Path) -> str:
    raw = path.read_bytes()
    try:
        data = raw.decode("utf-8").replace("\r\n", "\n").encode("utf-8")
    except UnicodeDecodeError:
        data = raw
    return hashlib.sha256(data).hexdigest()

def collect_locked_files(globs: list[str], locked_tests: list[str], root: pathlib.Path = REPO_ROOT) -> list[str]:
    compiled, explicit = [glob_to_regex(g) for g in globs], {p.replace("\\", "/") for p in locked_tests}
    return [r for r in list_repo_files(root) if r != MANIFEST_REL and (r in explicit or any(rx.match(r) for rx in compiled))]

def update_manifest(manifest_path: pathlib.Path) -> int:
    resolved = manifest_path.resolve()
    locked_tests = sorted(json.loads(resolved.read_text(encoding="utf-8")).get("lockedTestFiles", [])) if resolved.is_file() else []
    files = {rel: hash_file(REPO_ROOT / rel) for rel in collect_locked_files(LOCKED_GLOBS, locked_tests)}
    payload = {"schemaVersion": 1, "lineEndings": "lf-normalized-utf8", "lockedGlobs": LOCKED_GLOBS, "lockedTestFiles": locked_tests, "files": files}
    resolved.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
    label = resolved.relative_to(REPO_ROOT).as_posix() if resolved.is_relative_to(REPO_ROOT) else resolved.as_posix()
    print(f"Updated {label} ({len(files)} locked files)")
    return 0

def verify_manifest(manifest_path: pathlib.Path) -> int:
    if not manifest_path.is_file():
        print(f"ERROR: manifest not found: {manifest_path}", file=sys.stderr)
        return 1
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    locked_tests, files_map = list(manifest.get("lockedTestFiles", [])), manifest.get("files", {})
    effective_globs = list(dict.fromkeys(LOCKED_GLOBS + list(manifest.get("lockedGlobs", []))))
    expected, recorded = set(collect_locked_files(effective_globs, locked_tests)), set(files_map)
    errors = ([f"FORBIDDEN self-entry: {MANIFEST_REL}"] if MANIFEST_REL in recorded else [])
    errors += [f"MISSING from manifest: {r}" for r in sorted(expected - recorded)]
    errors += [f"STALE/UNEXPECTED manifest entry: {r}" for r in sorted(recorded - expected)]
    errors += [f"MISSING locked test on disk: {r}" for r in sorted(locked_tests) if not (REPO_ROOT / r).is_file()]
    for rel in sorted(recorded & expected):
        actual = hash_file(REPO_ROOT / rel)
        if actual != files_map[rel]:
            errors.append(f"HASH MISMATCH: {rel} (expected {files_map[rel][:12]}, got {actual[:12]})")
    for err in errors:
        print(f"FAIL: {err}", file=sys.stderr)
    print(f"locked-manifest: checked={len(expected)} errors={len(errors)}")
    return 1 if errors else 0

def _normalize_test_path(raw: str) -> tuple[str | None, str | None]:
    if ".." in raw.replace("\\", "/").split("/"):
        return None, f"path traversal forbidden: {raw}"
    p = pathlib.Path(raw)
    repo_root = REPO_ROOT.resolve()
    test_root = (repo_root / "test").resolve()
    target = p.resolve() if (p.is_absolute() or p.anchor) else (repo_root / p).resolve()
    if not target.is_relative_to(test_root):
        return None, f"test path must resolve inside test/: {raw}"
    if not target.is_file():
        return None, f"test file not found: {raw}"
    rel = target.relative_to(repo_root).as_posix()
    if not match_glob(rel, "test/**"):
        return None, f"test path must match test/**: {raw}"
    return rel, None

def lock_test_files(manifest_path: pathlib.Path, test_paths: list[str]) -> int:
    resolved = manifest_path.resolve()
    if not resolved.is_file():
        print(f"ERROR: manifest not found: {manifest_path}", file=sys.stderr)
        return 1
    manifest = json.loads(resolved.read_text(encoding="utf-8"))
    locked_tests = set(manifest.get("lockedTestFiles", []))
    files_map = dict(manifest.get("files", {}))
    errors: list[str] = []
    added = 0
    for raw in test_paths:
        rel, err = _normalize_test_path(raw)
        if err or rel is None:
            errors.append(err or f"invalid path: {raw}")
            continue
        digest = hash_file(REPO_ROOT / rel)
        if rel in locked_tests or rel in files_map:
            recorded = files_map.get(rel)
            if recorded != digest:
                errors.append(f"REFUSED re-hash of already-locked test: {rel} (recorded {str(recorded)[:12]}, got {digest[:12]})")
                continue
        if rel not in locked_tests:
            added += 1
        locked_tests.add(rel)
        files_map[rel] = digest
    if errors:
        for err in errors:
            print(f"FAIL: {err}", file=sys.stderr)
        return 1
    payload = {
        "schemaVersion": manifest["schemaVersion"],
        "lineEndings": manifest["lineEndings"],
        "lockedGlobs": manifest["lockedGlobs"],
        "lockedTestFiles": sorted(locked_tests),
        "files": {k: files_map[k] for k in sorted(files_map)},
    }
    resolved.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
    label = resolved.relative_to(REPO_ROOT).as_posix() if resolved.is_relative_to(REPO_ROOT) else resolved.as_posix()
    print(f"Locked {added} test file(s) in {label} (total lockedTestFiles={len(locked_tests)})")
    return 0

def main() -> int:
    p = argparse.ArgumentParser(description="Verify or update locked-file SHA-256 manifest.")
    p.add_argument("--manifest", default=str(REPO_ROOT / MANIFEST_REL))
    p.add_argument("--update", action="store_true")
    p.add_argument("--verify", action="store_true")
    p.add_argument("--lock-test", nargs="+", metavar="TEST_PATH")
    args = p.parse_args()
    if sum(bool(x) for x in (args.update, args.verify, args.lock_test)) > 1:
        p.error("--update, --verify, and --lock-test are mutually exclusive")
    if args.lock_test:
        return lock_test_files(pathlib.Path(args.manifest), args.lock_test)
    return update_manifest(pathlib.Path(args.manifest)) if args.update else verify_manifest(pathlib.Path(args.manifest))

if __name__ == "__main__":
    raise SystemExit(main())
