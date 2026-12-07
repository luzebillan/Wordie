# Wordie v3.0.0 Production Build, Cutover, Rollback & Release Runbook

Status: **Pre-`G7` Cutover Runbook (`S-703`, `2026-12-07`).** All build sizes, native ABI checks, archive SHA-256 digests, and test results below were observed directly during `S-703` verification against the clean `v3` production build (`package.json` version `3.0.0`).

> [!IMPORTANT]
> **Release Tag Gate:** The `v3.0.0` annotated git tag is **NOT** created during `S-703`. Creating `v3.0.0` is strictly gated on Phase Gate `G7` (`Claude Opus 5.5` audit + owner `go` sign-off in `docs/gates/G7.md` §6). See §5.

---

## 1. Production Build & Native ABI Verification Evidence

Verified on Windows (`v3` branch, `wordie@3.0.0`, `main: "dist-electron/main/index.js"`, `vite@7.3.8`) after deleting `dist/` and `dist-electron/` and running `npm run build`.

### 1.1 Production Runtime Bundles

| Artifact | Config / Format | Observed Size | Notes |
| --- | --- | --- | --- |
| `dist/renderer/index.html` | `vite.config.ts` (HTML) | `393` bytes (`0.39 kB`, gzip `0.26 kB`) | Entry shell loaded by `BrowserWindow.loadFile` |
| `dist/renderer/assets/index-BBGRqmnE.js` | `vite.config.ts` (ESM) | `415,160` bytes (`415.16 kB`, gzip `119.52 kB`) | React `19.3.1` production renderer bundle (`107` modules) |
| `dist/renderer/assets/index-DWQliSXy.css` | `vite.config.ts` (CSS) | `7,775` bytes (`7.78 kB`, gzip `2.12 kB`) | Compiled renderer stylesheet |
| `dist-electron/main/index.js` | `vite.main.config.ts` (ESM) | `208,919` bytes (`208.92 kB`, gzip `51.92 kB`) | Externalizes `electron`, `better-sqlite3`, `kysely`, `@huggingface/transformers`, `electron-updater` (`49` modules) |
| `dist-electron/preload/index.cjs` | `vite.preload.config.ts` (CJS) | `1,619` bytes (`1.62 kB`, gzip `0.75 kB`) | Sandboxed preload bridge (`contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`; `3` modules) |

- **Prompt templates (`9/9`):** All nine built-in templates in `prompts/*.txt` (`generate-daily-word.txt`, `generate-expression.txt`, `generate-glossary.txt`, `generate-ready-version.txt`, `generate-revision-cloze.txt`, `practice-ai-version.txt`, `practice-pure-listener.txt`, `rewrite-pass-a.txt`, `rewrite-pass-b.txt`) are SHA-256 locked in `governance/locked-manifest.json` (`103` locked files, `0` errors) and resolved at runtime via `resolvePromptsDir()` (`src/main/index.ts:41-45`). Vite logs a benign build-time notice on the dynamic URL helper for `prompts`, which resolves cleanly at runtime.

### 1.2 Electron Native Module ABI Probe

Executed directly under `./node_modules/electron/dist/electron.exe` with `ELECTRON_RUN_AS_NODE=1`:

| Check | Observed Result |
| --- | --- |
| Electron runtime | `45.4.1` (embedded Node `24.22.3`, ABI `modules = 150`) |
| `better-sqlite3@13.2.0` | Opens `:memory:` SQLite DB and executes `SELECT 1 as ok` -> `1` |
| `onnxruntime-node@1.30.0` (`@huggingface/transformers@4.3.2`) | Loads cleanly; `3` bundled backends reported (`cpu`, `dml`, `webgpu`) |

### 1.3 Automated Verification on Fresh Production Build

- **Vitest (`npm test`):** `41/41` suites passed, `240/240` tests passed (node + `happy-dom` renderer suites).
- **Playwright E2E (`npx playwright test test/e2e --workers=1`):** `2/2` specs passed against the fresh production build:
  - `test/e2e/app-smoke.spec.ts`: live Electron 6-page UI smoke suite (Splash, Settings/Data backup round-trip, New Cards, Library, Search, Revision, Practice, `0` page errors).
  - `test/e2e/v2-rehearsal.spec.ts`: full read-only `1,066 -> 1,064` v2 import rehearsal with real `M1` (`Xenova/paraphrase-multilingual-MiniLM-L12-v2`, `q8`) embeddings and `.wordie-backup.zip` clear/restore round-trip.

---

## 2. Packaging & Distribution Boundary

- **What `v3.0.0` delivers:** Verified production Vite + Electron runtime bundles (`dist/renderer/**`, `dist-electron/main/index.js`, `dist-electron/preload/index.cjs`) launched directly via `npx electron .`.
- **No standalone `.exe` installer in `v3.0.0`:** `package.json` intentionally omits `electron-builder` (zero unapproved dependencies per `GUARDRAILS.md` W11; no NSIS/MSI installer or Windows `.exe` was packaged). `src/main/boundary/updater/index.ts` (`electron-updater@6.8.11`) is contract-tested (`APP-4`) and surfaces typed `UPDATER_ERROR` results cleanly if invoked in an unpackaged run without `app-update.yml`.
- **Checklist if adding a standalone Windows installer later** (requires a dedicated `governance` dependency step):
  1. Add `extraResources: [{ "from": "prompts", "to": "prompts" }]` so packaged builds match `src/main/index.ts:41-45` (`join(process.resourcesPath, 'prompts')` when `app.isPackaged` is `true`).
  2. Configure `asarUnpack` for native addons and ONNX runtime binaries (`**/node_modules/better-sqlite3/**`, `**/node_modules/onnxruntime-node/**`, and native assets under `@huggingface/transformers`).
  3. Include `dist/renderer/**`, `dist-electron/main/**`, `dist-electron/preload/**`, and `package.json` (`"main": "dist-electron/main/index.js"`) in packaged `files`.
  4. Configure Windows Authenticode code-signing credentials and an `electron-updater` `publish` provider (`app-update.yml`) before enabling `APP-4` background updates.

---

## 3. v2 -> v3 User Cutover Procedure (Windows)

> [!CAUTION]
> Never write to, rename, or delete `C:\Users\luzeb\Documents\wordie-archive-2026-10-27\` (`ADR-0005`). Wordie v3's v2 loader (`src/main/boundary/fs-archive/v2-loader.ts`) stages a read-only temporary copy before reading.

### Step 1 — Pre-Cutover Archive Hash & Data Directory Check

Verify the immutable v2 archive hashes in PowerShell before touching anything:

```powershell
Get-FileHash -Algorithm SHA256 `
  "C:\Users\luzeb\Documents\wordie-archive-2026-10-27\appdata-wordie\wordie.sqlite", `
  "C:\Users\luzeb\Documents\wordie-archive-2026-10-27\appdata-wordie\config.json" | Format-List
```

Expected observed digests (`S-703` baseline):

| File | Size (bytes) | Expected SHA-256 |
| --- | --- | --- |
| `appdata-wordie\wordie.sqlite` | `9,748,480` | `8086DD194CFA724BF0B3665DBF8763EC386FB1AC5155C62E7E1DBA414FC19692` |
| `appdata-wordie\config.json` | `449` | `7387CF0F87AF905A70BC2965CB0D16C5CC21E3F6F96EB0D51B96EB8AD50335F5` |

Confirm `%APPDATA%\wordie` is absent or empty before first v3 launch (`import-v2-archive` requires an empty v3 library). If a prior `%APPDATA%\wordie` directory exists, move it aside to a timestamped folder outside the repo:

```powershell
if (Test-Path "$env:APPDATA\wordie") {
  Move-Item "$env:APPDATA\wordie" "$env:USERPROFILE\Documents\wordie-appdata-pre-v3-$(Get-Date -Format 'yyyyMMdd-HHmm')"
}
```

*(Optional dry run: set `$env:WORDIE_USER_DATA_DIR = "$env:TEMP\wordie-v3-dryrun"` to keep `%APPDATA%\wordie` untouched, per `src/main/index.ts:25-30`. To reuse a pre-downloaded local `M1` Hugging Face cache offline, set `$env:WORDIE_EMBEDDER_CACHE_DIR` and `$env:WORDIE_EMBEDDER_LOCAL_ONLY = '1'`, per `src/main/index.ts:32-39`.)*

### Step 2 — Clean Production Build & Launch v3

```powershell
Set-Location C:\Users\luzeb\Dev\AntigravityProjects\Wordie
Remove-Item -Recurse -Force dist, dist-electron -ErrorAction SilentlyContinue
npm run build
npx electron .
```

Confirm the frameless window opens, the Splash Screen renders (`0` due, `0` reviewed today), and clicking through opens the Dashboard.

### Step 3 — Import the Legacy v2 Archive

1. Press `Ctrl+,` to open **Settings** -> **Data** tab -> **Import Legacy v2 Archive**.
2. Enter **v2 SQLite database path**:
   `C:\Users\luzeb\Documents\wordie-archive-2026-10-27\appdata-wordie\wordie.sqlite`
3. Enter **v2 config.json path (optional)**:
   `C:\Users\luzeb\Documents\wordie-archive-2026-10-27\appdata-wordie\config.json`
4. Click **Import v2 Archive** and **keep the Settings modal open** until the report renders (regeneration of `1,064` `M1` `q8` embeddings runs locally; see `PARITY_AUDIT.md` §4.2 `N9`).
5. Verify the rendered `V2ImportReport` matches `ADR-0009` §5 exactly:
   - **Source cards:** `1,066` -> **Imported cards:** `1,064` (`360` Useful Expressions, `246` Daily Words, `394` Glossary, `64` Ready Versions)
   - **Skipped cards:** `2` — Card `#11` (`image_only_missing_asset`) and Card `#725` (`reversed_language_fields`)
   - **Cleared image refs:** `187` (missing files in empty v2 `images/` directory, including `#11`)
   - **Imported tags:** `598` across `112` distinct `(domain, field)` taxonomy pairs (`10` domains)
   - **Imported review logs:** `2` (log `#3` referencing skipped card `#11` is skipped)
   - **Other audited report entries (`ADR-0009`):** Card `#413` mid-sentence newline normalized; Card `#867` imported as an untagged Glossary card (`0` tags).
6. Re-run `Get-FileHash -Algorithm SHA256` from Step 1 to verify zero mutation of the immutable archive.

### Step 4 — Re-enter Secret API Keys & Validate

Per `ADR-0005` and `ADR-0009`, secret keys (`aiKey`, `sketchEngineKey`) are never migrated from v2 or stored in backups:

1. Open **Settings** -> **API** tab.
2. Under **OpenAI-Compatible AI API**, verify `AI API Base URL` (`https://bboluo.com/v1`) and `AI Model` (`gemini-3.8-flash`), enter your `AI API Key`, click **Validate AI API**, and click **Save API Settings**.
3. Under **Sketch Engine** (if used), enter `Sketch Engine URL` and `Sketch Engine API Key` and click **Validate Sketch Engine** (saves `sketchEngineValidUntil` automatically on success).

### Step 5 — Export Baseline Self-Contained v3 Backup

1. Open **Settings** -> **Data** tab -> **Export Self-Contained Backup**.
2. Leave **Destination archive path (optional)** blank (writes to `%APPDATA%\wordie\backups\`) or enter a custom `.wordie-backup.zip` path, then click **Export Backup**.
3. Verify the status report displays `Cards exported: 1064` and copy the resulting `.wordie-backup.zip` to a safe off-repo backup folder.

### Step 6 — Post-Cutover Smoke Checks

- **Library:** Confirm `1,064` cards render in both Grid and Table views and filter cleanly by kind, SRS stage (`New`/`Learning`/`Review`/`Relearning`), and Glossary `Domain/Field` badges.
- **Search (`Ctrl+K`):** Verify instant popup results (capped at `15`), plus full Search Results filtering with `type:glossary`, `is:due`, and a CJK query.
- **Revision:** Launch a due session (or single-card drill from Library), flip with `Space`, test a 4-button SM-2 rating (`F`/`H`/`Space`/`E`), and undo with `Ctrl+Z`.
- **Practice:** Submit a short English draft to Rewrite (Pass A + Pass B), click a highlighted vocabulary chip to open `CardPreviewModal`, and clear the workspace with `Ctrl+Q`.

---

## 4. Rollback Procedure (Back to `v2.3.0`)

If any issue arises after cutover, revert cleanly to `v2.3.0` without losing v3 data or modifying the v2 archive:

1. **Close Wordie v3 cleanly** (wait for process exit so SQLite WAL checkpoints and closes per `src/main/index.ts:119-136`).
2. **Preserve the v3 user data directory** (never delete before inspecting):
   ```powershell
   Move-Item "$env:APPDATA\wordie" "$env:USERPROFILE\Documents\wordie-v3-rollback-$(Get-Date -Format 'yyyyMMdd-HHmm')"
   ```
3. **Copy (never move) the immutable v2 archive back to `%APPDATA%\wordie`:**
   ```powershell
   Copy-Item -Recurse "C:\Users\luzeb\Documents\wordie-archive-2026-10-27\appdata-wordie" "$env:APPDATA\wordie"
   ```
4. **Verify restored file integrity** against the Step 1 SHA-256 digests:
   ```powershell
   Get-FileHash -Algorithm SHA256 "$env:APPDATA\wordie\wordie.sqlite", "$env:APPDATA\wordie\config.json" | Format-List
   ```
5. **Launch frozen `v2.3.0`:** Tag `v2.3.0` points to commit `09df22d`, whereas the reference worktree `../Wordie-legacy` is checked out on branch `legacy/v2` (`d5f8398`, one WIP commit ahead). Create a clean detached worktree at `v2.3.0` (or check out tag `v2.3.0` in `../Wordie-legacy`) before launching:
   ```powershell
   git -C C:\Users\luzeb\Dev\AntigravityProjects\Wordie worktree add ..\Wordie-v2.3.0 v2.3.0
   ```
   Then launch from `..\Wordie-v2.3.0` (or run the previously installed v2.3.0 desktop binary). Retain `C:\Users\luzeb\Documents\wordie-archive-2026-10-27\` until v3 is confirmed stable in daily use (`ADR-0005`).

---

## 5. Post-`G7` `v3.0.0` Release Tagging Procedure

Do **not** run these commands until all three preconditions are satisfied:

1. `S-703` passes isolated verification and is committed by the Orchestrator.
2. `Claude Opus 5.5` completes Phase Gate `G7` (`docs/gates/G7.md`), including pinned re-audit of `S-609g` and `S-703`.
3. The project owner records an explicit **`go`** decision in `docs/gates/G7.md` §6 and `G7` closeout is committed on branch `v3`.

Once `G7` is `done` and the working tree is clean on `v3`:

```powershell
Set-Location C:\Users\luzeb\Dev\AntigravityProjects\Wordie
git status --short
git tag -l v3.0.0
git tag -a v3.0.0 -m "Wordie v3.0.0"
git show v3.0.0 --stat
git tag -n1 v3.0.0
```

- `git status --short` must be empty and `git tag -l v3.0.0` must be empty before tagging.
- `git show v3.0.0 --stat` must show the annotated `v3.0.0` tag pointing at the `G7`-approved `v3` HEAD commit.
- Push to a remote only if/when explicitly requested by the owner (`git push origin v3 --follow-tags`).
