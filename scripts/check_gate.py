#!/usr/bin/env python3
"""Single-command Phase Gate machine verification and risk map (WORKFLOW.md §8)."""
from __future__ import annotations
import argparse, json, pathlib, random, re, shutil, subprocess, sys

sys.dont_write_bytecode = True
REPO_ROOT = pathlib.Path(__file__).resolve().parent.parent
if str(REPO_ROOT) not in sys.path: sys.path.insert(0, str(REPO_ROOT))
from scripts.check_locked_manifest import LOCKED_GLOBS, MANIFEST_REL, match_glob

ARCHIVE_DB = pathlib.Path(r"C:\Users\luzeb\Documents\wordie-archive-2026-10-27\appdata-wordie\wordie.sqlite")
ANSI_RE = re.compile(r"\x1b\[[0-9;]*m")
PATTERNS = (re.compile(r"\bcatch\b"), re.compile(r"\btry\s*\{"), re.compile(r"\bJSON\.parse\b"), re.compile(r"\bas\s+"))

def _tool(name: str) -> str:
    return shutil.which(f"{name}.cmd") or shutil.which(f"{name}.exe") or shutil.which(name) or name

def _run(cmd: list[str] | str, shell: bool = False) -> tuple[int, str]:
    p = subprocess.run(cmd, cwd=REPO_ROOT, shell=shell, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, encoding="utf-8", errors="replace")
    return p.returncode, ANSI_RE.sub("", p.stdout or "")

def _last(out: str, default: str = "ok") -> str:
    lines = [ln.strip() for ln in out.splitlines() if ln.strip()]
    return lines[-1][:90] if lines else default

def _jscpd_summary() -> str:
    p = REPO_ROOT / "reports" / "jscpd" / "jscpd-report.json"
    if not p.is_file(): return "ok (report missing)"
    t = json.loads(p.read_text(encoding="utf-8"))["statistics"]["total"]
    return f"{t['percentage']:.2f}% ({t['clones']} clones, {t['sources']} files)"

def _vitest_summary(out: str) -> str:
    mf = re.search(r"^\s*Test Files[ \t]+([^\r\n]+)", out, re.M)
    mt = re.search(r"^\s*Tests[ \t]+([^\r\n]+)", out, re.M)
    return f"files={mf.group(1).strip()} | tests={mt.group(1).strip()}" if mf and mt else _last(out)

def _mutation_summary() -> tuple[str, list[str]]:
    p = REPO_ROOT / "reports" / "mutation" / "mutation.json"
    if not p.is_file(): return "ok (report missing)", []
    files = json.loads(p.read_text(encoding="utf-8")).get("files", {})
    all_det = all_surv = all_nocov = 0
    lines: list[str] = []
    for rel in sorted(files):
        muts = files[rel].get("mutants", [])
        det = sum(m.get("status") in ("Killed", "Timeout") for m in muts)
        surv, nocov = sum(m.get("status") == "Survived" for m in muts), sum(m.get("status") == "NoCoverage" for m in muts)
        tot = det + surv + nocov
        all_det, all_surv, all_nocov = all_det + det, all_surv + surv, all_nocov + nocov
        lines.append(f"    {rel.replace(chr(92), '/')}: {(100.0 * det / tot) if tot else 100.0:.2f}% ({det}/{tot}, surv={surv}, nocov={nocov})")
    all_tot = all_det + all_surv + all_nocov
    return f"{(100.0 * all_det / all_tot) if all_tot else 100.0:.2f}% ({all_det}/{all_tot}, surv={all_surv}, nocov={all_nocov})", lines

def _risk_map(base: str, head: str, changed: list[str]) -> list[str]:
    _, rev_out = _run(["git", "rev-list", "--no-merges", "--count", f"{base}..{head}"])
    commits, src_chg, test_chg = rev_out.strip() or "0", sum(f.startswith("src/") for f in changed), sum(f.startswith("test/") for f in changed)
    manifest = json.loads((REPO_ROOT / MANIFEST_REL).read_text(encoding="utf-8"))
    globs = list(dict.fromkeys(LOCKED_GLOBS + list(manifest.get("lockedGlobs", []))))
    locked_tests = {p.replace("\\", "/") for p in manifest.get("lockedTestFiles", [])}
    locked_hit = [f for f in changed if f != MANIFEST_REL and (f in locked_tests or any(match_glob(f, g) for g in globs))]
    non_test = [f for f in locked_hit if f not in locked_tests]
    big: list[tuple[int, str]] = []; bnd, non = [0, 0, 0, 0], [0, 0, 0, 0]
    for p in sorted((REPO_ROOT / "src").rglob("*")):
        if p.is_file() and p.suffix in (".ts", ".tsx"):
            rel, text = p.relative_to(REPO_ROOT).as_posix(), p.read_text(encoding="utf-8", errors="replace")
            if (n := len(text.splitlines())) > 250: big.append((n, rel))
            bucket = bnd if rel.startswith("src/main/boundary/") else non
            for i, rx in enumerate(PATTERNS): bucket[i] += len(rx.findall(text))
    big.sort(key=lambda x: (-x[0], x[1]))
    big_txt = (", ".join(f"{r}({n})" for n, r in big[:6]) + (f" (+{len(big) - 6})" if len(big) > 6 else "")) if big else "none"
    nt_txt = (", ".join(non_test[:6]) + (f" (+{len(non_test) - 6})" if len(non_test) > 6 else "")) if non_test else "none"
    return [
        f"RISK MAP ({base}..{head}): commits={commits} changed_src={src_chg} changed_test={test_chg}",
        f"  locked_touched (non-manifest): non_test={len(non_test)} [{nt_txt}] locked_tests={len(locked_hit) - len(non_test)}",
        f"  src_gt_250 ({len(big)}): {big_txt}",
        f"  patterns src/main/boundary/: catch={bnd[0]} try={bnd[1]} JSON.parse={bnd[2]} as={bnd[3]}",
        f"  patterns non-boundary src/:  catch={non[0]} try={non[1]} JSON.parse={non[2]} as={non[3]}",
    ]

def main() -> int:
    p = argparse.ArgumentParser(description="Run Phase Gate machine checks and print compact scorecard.")
    p.add_argument("--base", required=True); p.add_argument("--head", default="HEAD")
    p.add_argument("--seed", type=int); p.add_argument("--steps"); p.add_argument("--expected-sample")
    p.add_argument("--legacy", default="../Wordie-legacy"); p.add_argument("--force-legacy", action="store_true")
    p.add_argument("--skip-mutation", action="store_true"); p.add_argument("--holdout-cmd")
    args = p.parse_args()
    if args.seed is not None and (not args.steps or not args.expected_sample): p.error("--seed requires --steps and --expected-sample")
    if args.seed is None and (args.steps or args.expected_sample): p.error("--steps and --expected-sample require --seed")
    for ref in (args.base, args.head):
        rc, out = _run(["git", "rev-parse", "--verify", ref])
        if rc != 0: print(f"GATE_CHECKS: FAIL (invalid ref {ref}: {_last(out)})"); return 1
    npm, node, py = _tool("npm"), _tool("node"), sys.executable
    _, diff_out = _run(["git", "diff", "--name-only", f"{args.base}..{args.head}"])
    changed = sorted({ln.strip().replace("\\", "/") for ln in diff_out.splitlines() if ln.strip()})
    rows: list[tuple[str, str, str]] = []; extra: dict[str, list[str]] = {}; fails: list[tuple[str, list[str]]] = []
    def rec(name: str, rc: int, out: str, ok_summary: str) -> None:
        rows.append((name, "PASS" if rc == 0 else "FAIL", ok_summary if rc == 0 else _last(out, f"exit={rc}")))
        if rc != 0: fails.append((name, out.splitlines()[-25:]))
    for name, cmd, fn in (
        ("typecheck", [npm, "run", "typecheck"], lambda _: "ok"),
        ("lint", [npm, "run", "lint"], lambda _: "0 errors"),
        ("depcruise", [npm, "run", "depcruise"], lambda o: m.group(1) if (m := re.search(r"(\d+ modules, \d+ dependencies)", o)) else "ok"),
        ("knip", [npm, "run", "knip"], lambda _: "0 issues"),
        ("jscpd", [npm, "run", "jscpd"], lambda _: _jscpd_summary()),
        ("vitest", [npm, "test"], _vitest_summary),
        ("build", [npm, "run", "build"], lambda _: "ok"),
        ("format", [npm, "run", "format:check"], lambda _: "ok"),
        ("locked-manifest", [py, "-B", "scripts/check_locked_manifest.py"], lambda o: _last(o).removeprefix("locked-manifest: ")),
    ):
        rc, out = _run(cmd); rec(name, rc, out, fn(out))
    rc1, o1 = _run([py, "-B", "scripts/check_scope.py", "--base", args.base, "--head", args.head])
    rc2, o2 = _run([py, "-B", "scripts/check_scope.py", "--escapes-root", "."])
    rec("scope", 0 if rc1 == 0 and rc2 == 0 else 1, o1 + o2, f"{args.base}..{args.head} errors=0, escapes=0")
    rc, out = _run([py, "-B", "scripts/check_adr_citations.py"])
    rec("adr-citations", rc, out, _last(out).removeprefix("adr-citations: "))
    if ARCHIVE_DB.is_file():
        rc, out = _run([py, "-B", "spike/check_no_card_text.py"]); rec("no-card-text", rc, out, _last(out))
    else: rows.append(("no-card-text", "SKIP", "archive absent"))
    if args.skip_mutation: rows.append(("mutation", "SKIP", "--skip-mutation"))
    else:
        rc, out = _run([npm, "run", "mutation"])
        summary, per_file = _mutation_summary() if rc == 0 else ("", [])
        rec("mutation", rc, out, summary)
        if rc == 0: extra["mutation"] = per_file
    if args.force_legacy or any(match_glob(f, "eslint.config.*") or match_glob(f, "scripts/check_*.py") for f in changed):
        rc, out = _run([node, "docs/process/evidence/verify_legacy_guardrails.mjs", args.legacy]); rec("legacy-guardrails", rc, out, _last(out))
    else: rows.append(("legacy-guardrails", "SKIP", "unchanged"))
    if args.holdout_cmd:
        rc, out = _run(args.holdout_cmd, shell=True); rec("holdout", rc, out, _last(out))
    if args.seed is not None:
        steps = [s.strip() for s in args.steps.split(",") if s.strip()]
        exp = [s.strip() for s in args.expected_sample.split(",") if s.strip()]
        got = random.Random(args.seed).sample(steps, len(exp)) if len(exp) <= len(steps) else []
        rec("sample", 0 if exp and got == exp else 1, f"expected={exp} got={got}", f"seed={args.seed} ({len(exp)}/{len(steps)}): {','.join(got)}")
    print(f"GATE CHECKS ({args.base}..{args.head})")
    for name, st, summary in rows:
        print(f"  {st:<4} {name:<18} {summary}")
        for ln in extra.get(name, []): print(ln)
    for ln in _risk_map(args.base, args.head, changed): print(ln)
    if not fails: print("GATE_CHECKS: PASS"); return 0
    print(f"GATE_CHECKS: FAIL (failed={','.join(n for n, _ in fails)})")
    for name, tail in fails:
        print(f"--- FAIL DETAIL: {name} (last 25 lines) ---")
        for ln in tail: print(ln)
    return 1

if __name__ == "__main__": raise SystemExit(main())
