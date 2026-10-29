"""Counts known Gemini anti-patterns in the legacy v2 code (evidence for GUARDRAILS.md section 1).

Usage: python docs/process/evidence/scan_legacy.py <path-to-Wordie-legacy>
"""
import re, sys, pathlib
root = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else '../Wordie-legacy').resolve()
src = [p for d in ('electron', 'src') for p in (root / d).rglob('*') if p.suffix in ('.ts', '.tsx')]
tests = list((root / 'test').rglob('*.ts'))
txt = {p: p.read_text(encoding='utf-8', errors='replace') for p in src + tests}

def count(files, pat, flags=0):
    r = re.compile(pat, flags)
    return sum(len(r.findall(txt[p])) for p in files)

def show(files, pat, n=5):
    r = re.compile(pat)
    out = []
    for p in files:
        for i, line in enumerate(txt[p].splitlines(), 1):
            if r.search(line):
                out.append(f"    {p.relative_to(root)}:{i}  {line.strip()[:140]}")
    return out[:n]

print("== size (files > 400 lines)")
sizes = sorted(((len(txt[p].splitlines()), p) for p in src), reverse=True)
for n, p in sizes:
    if n > 400: print(f"  {n:5}  {p.relative_to(root)}")
print("  total src lines:", sum(n for n, _ in sizes))

print("== type escapes")
print("  any:", count(src, r':\s*any\b|\bas any\b|<any>'))
print("  non-null assertion:", count(src, r'\w[!]\.|\w[!]\)'))

print("== error handling")
print("  catch blocks:", count(src, r'\bcatch\b'))
print("  empty catch:", count(src, r'catch\s*(\(\w*\))?\s*\{\s*\}'))
print("  console.warn/error:", count(src, r'console\.(warn|error)'))
print("  catch -> return []/null within 3 lines:", count(src, r'catch[^{]*\{[^}]{0,200}?return (\[\]|null)', re.S))

print("== defensive redundancy")
print("  '|| []' '|| {}' \"|| ''\":", count(src, r"\|\| (\[\]|\{\}|'')"))
print("  Array.isArray(x) ? x : []:", count(src, r'Array\.isArray\((\w+)\) \? \1 : \[\]'))
print("  Promise.resolve( wrapping:", count(src, r'Promise\.resolve\('))
print("  typeof === string/number:", count(src, r"typeof \S+ === '(string|number)'"))

print("== shotgun aliasing (x.a || x.b || x.c)")
pat = r'(\w+)\.\w+ \|\| \1\.\w+ \|\| \1\.\w+'
print("  count:", count(src, pat))
print("\n".join(show(src, pat, 6)))

print("== duplicate implementations")
pat = r'function (extractJson\w*|sanitize\w*Json\w*|escape\w*Json\w*|\w*[Pp]arse\w*(Json|Response)\w*|repair\w*|clean\w*)'
print("  JSON/LLM-output repair & clean helpers:", count(src, pat))
print("\n".join(show(src, pat, 20)))
print("  repeated normalize chain:", count(src, r"replace\(/\\s\+/g, ' '\)\.toLowerCase\(\)\.trim\(\)"))

print("== heuristic content sniffing")
print("  /[a-zA-Z]/.test(:", count(src, r'/\[a-zA-Z\]/\.test\('))

print("== comment noise")
print("  changelog/plan-id comments:", count(src, r'//.*\b(FIX(ED)?|UPDATED|NEW:|CHANGED|CU-\d)'))
print("  emoji in source:", count(src, r'[\u2600-\u27BF\U0001F300-\U0001FAFF]'))

print("== tests")
print("  vi.mock:", count(tests, r'vi\.mock\('), " mockResolved/ReturnValue:", count(tests, r'mock(Resolved|Return)Value'))
print("  .skip/.only/.todo:", count(tests, r'\.(skip|only|todo)\('))
print("  test files touching callAiApi:", sum(1 for p in tests if 'callAiApi' in txt[p]))
print("  test-only branches in src (NODE_ENV/VITEST):", count(src, r"NODE_ENV\s*===\s*'test'|VITEST"))
