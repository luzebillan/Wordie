"""Completeness check for docs/FEATURE_INVENTORY.md (step S-004).

Extracts every IPC channel, keyboard shortcut id, page and component from the legacy
v2 code and fails if any of them is not mentioned (in backticks) in the inventory.
This makes "I covered everything" a machine-checked claim instead of an assertion.

Usage: python scripts/check_inventory.py ../Wordie-legacy docs/FEATURE_INVENTORY.md
"""
import re
import sys
import pathlib

legacy = pathlib.Path(sys.argv[1]).resolve()
inventory = pathlib.Path(sys.argv[2]).read_text(encoding="utf-8")
mentioned = set(re.findall(r"`([^`]+)`", inventory))


def read(rel: str) -> str:
    return (legacy / rel).read_text(encoding="utf-8", errors="replace")


expected: dict[str, set[str]] = {
    "ipc channel (main)": set(re.findall(r"ipcMain\.(?:handle|on)\('([^']+)'", read("electron/main/index.ts"))),
    "ipc channel (preload)": set(re.findall(r"ipcRenderer\.(?:invoke|send|on)\('([^']+)'", read("electron/preload/index.ts"))),
    "shortcut id": set(re.findall(r"id: '([^']+)'", read("src/utils/shortcuts.ts"))),
    "page": {p.stem for p in (legacy / "src/pages").glob("*.tsx")},
    "component": {p.stem for p in (legacy / "src/components").rglob("*.tsx")},
}

missing = 0
for kind, names in expected.items():
    absent = sorted(n for n in names if n not in mentioned)
    print(f"{kind}: {len(names) - len(absent)}/{len(names)} covered")
    for n in absent:
        print(f"  MISSING {kind}: {n}")
    missing += len(absent)

rows = re.findall(r"^\|\s*(F-\d{3})\s*\|", inventory, flags=re.M)
dupes = {r for r in rows if rows.count(r) > 1}
print(f"feature rows: {len(rows)}")
if dupes:
    print(f"  DUPLICATE feature ids: {sorted(dupes)}")
    missing += len(dupes)

sys.exit(1 if missing else 0)
