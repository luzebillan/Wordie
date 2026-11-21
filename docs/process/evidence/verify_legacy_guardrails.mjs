/**
 * Proves v3 guardrails (eslint.config.mjs, strict tsconfig.base.json, .jscpd.json)
 * against a read-only temporary staging copy of ../Wordie-legacy (GUARDRAILS.md §4).
 *
 * Usage: node docs/process/evidence/verify_legacy_guardrails.mjs [path-to-Wordie-legacy]
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';
import baseConfig from '../../../eslint.config.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const legacyRoot = path.resolve(process.argv[2] ?? path.join(repoRoot, '../Wordie-legacy'));
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const jscpdThreshold = readJson(path.join(repoRoot, '.jscpd.json')).threshold;
const v3BaseTs = readJson(path.join(repoRoot, 'tsconfig.base.json'));
const isWin = process.platform === 'win32';
const runBin = (name, args, cwd) =>
  spawnSync(path.join(repoRoot, 'node_modules', '.bin', isWin ? `${name}.cmd` : name), args, {
    cwd,
    encoding: 'utf8',
    shell: isWin,
  });

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wordie-legacy-guardrails-'));
const nmLink = path.join(tmpDir, 'node_modules');

try {
  for (const d of ['electron', 'src', 'test']) {
    fs.cpSync(path.join(legacyRoot, d), path.join(tmpDir, d), { recursive: true });
  }
  fs.symlinkSync(path.join(repoRoot, 'node_modules'), nmLink, isWin ? 'junction' : 'dir');
  const tsconfigPath = path.join(tmpDir, 'tsconfig.json');
  const tsOpts = {
    ...v3BaseTs.compilerOptions,
    jsx: 'react-jsx',
    lib: ['DOM', 'DOM.Iterable', 'ESNext'],
    paths: { '@/*': ['./src/*'] },
  };
  fs.writeFileSync(
    tsconfigPath,
    JSON.stringify({ compilerOptions: tsOpts, include: ['electron/**/*', 'src/**/*', 'test/**/*'] }),
  );

  // Adapt only parserOptions paths to the temp staging copy; keep every v3 rule untouched.
  const adapted = baseConfig.map((entry) =>
    entry.languageOptions?.parserOptions?.projectService
      ? {
          ...entry,
          languageOptions: {
            ...entry.languageOptions,
            parserOptions: {
              ...entry.languageOptions.parserOptions,
              projectService: false,
              project: './tsconfig.json',
              tsconfigRootDir: tmpDir,
            },
          },
        }
      : entry,
  );
  const eslint = new ESLint({ cwd: tmpDir, overrideConfigFile: true, overrideConfig: adapted });
  const results = await eslint.lintFiles(['electron/**/*.{ts,tsx}', 'src/**/*.{ts,tsx}', 'test/**/*.{ts,tsx}']);

  const byFile = new Map();
  const srcFiles = [];
  const testFiles = [];
  let fatalCount = 0;
  let totalErrors = 0;
  for (const r of results) {
    const rel = path.relative(tmpDir, r.filePath).replace(/\\/g, '/');
    byFile.set(rel, r.messages);
    (rel.startsWith('test/') ? testFiles : srcFiles).push(rel);
    for (const m of r.messages) {
      if (m.fatal === true) fatalCount++;
      if (m.severity === 2) totalErrors++;
    }
  }
  if (fatalCount > 0) throw new Error(`ESLint reported ${fatalCount} fatal parse errors`);

  const readLines = (rel) => fs.readFileSync(path.join(tmpDir, rel), 'utf8').split(/\r?\n/);
  const countMsgs = (files, pred) => {
    let count = 0;
    let sample = null;
    for (const f of files) {
      for (const m of byFile.get(f) ?? []) {
        if (pred(m, f)) {
          count++;
          if (sample === null) sample = `${f}:${m.line}`;
        }
      }
    }
    return { count, sample };
  };
  const lineCov = (files, re, pred) => {
    let matched = 0;
    let covered = 0;
    let sample = null;
    for (const f of files) {
      const msgs = byFile.get(f) ?? [];
      readLines(f).forEach((line, idx) => {
        if (!re.test(line)) return;
        matched++;
        if (msgs.some((m) => m.line === idx + 1 && pred(m))) {
          covered++;
          if (sample === null) sample = `${f}:${idx + 1}`;
        }
      });
    }
    return { matched, covered, sample };
  };

  const tscRes = runBin('tsc', ['--noEmit', '-p', tsconfigPath], tmpDir);
  const tscErrs = `${tscRes.stdout}\n${tscRes.stderr}`.split(/\r?\n/).filter((l) => /error TS\d+:/.test(l));
  const jscpdOut = path.join(tmpDir, 'jscpd-report');
  const jscpdArgs = ['--threshold', String(jscpdThreshold), '--reporters', 'json', '--output', jscpdOut, 'electron', 'src'];
  const jscpdRes = runBin('jscpd', jscpdArgs, tmpDir);
  const jscpdRep = readJson(path.join(jscpdOut, 'jscpd-report.json'));
  const dupPct = Number(jscpdRep.statistics.total.percentage.toFixed(2));

  const allFiles = [...srcFiles, ...testFiles];
  const rule = (id) => (m) => m.ruleId === id;
  const syn = (sub) => (m) => m.ruleId === 'no-restricted-syntax' && m.message.includes(sub);
  const anyCov = lineCov(srcFiles, /:\s*any\b|\bas any\b|<any>/, rule('@typescript-eslint/no-explicit-any'));
  const emptyCov = lineCov(srcFiles, /catch\s*(\(\w*\))?\s*\{\s*\}/, (m) => m.ruleId === 'no-empty' || m.message.includes('Empty catch'));
  const silent = countMsgs(srcFiles, syn('Silent fallback'));
  const tryBan = countMsgs(srcFiles, syn('ADR-0008'));
  const conCov = lineCov(srcFiles, /console\.(warn|error)/, rule('no-console'));
  const orCov = lineCov(srcFiles, /\|\| (\[\]|\{\}|'')/, syn('Defensive ||'));
  const typeofRule = countMsgs(srcFiles, rule('wordie/no-redundant-typeof'));
  const isTypeofGuard = (m) =>
    m.ruleId === 'wordie/no-redundant-typeof' ||
    m.ruleId === '@typescript-eslint/no-unnecessary-condition' ||
    m.ruleId === '@typescript-eslint/no-explicit-any' ||
    (m.ruleId?.startsWith('@typescript-eslint/no-unsafe-') ?? false);
  const typeofRe = /typeof \S+ === '(string|number)'/;
  const typeofBase = lineCov(srcFiles, typeofRe, isTypeofGuard);
  const typeofBaseRedund = lineCov(srcFiles, typeofRe, rule('wordie/no-redundant-typeof'));
  const aliasCov = lineCov(srcFiles, /(\w+)\.\w+ \|\| \1\.\w+ \|\| \1\.\w+/, rule('wordie/no-shotgun-alias'));
  const jsonBan = countMsgs(srcFiles, syn('No JSON.parse'));
  const langCov = lineCov(srcFiles, /\/\[a-zA-Z\]\/\.test\(/, syn('Language regex'));
  const over = srcFiles.filter((f) => readLines(f).length > 400);
  const overHit = over.filter((f) => (byFile.get(f) ?? []).some(rule('max-lines')));
  const fetchAll = countMsgs(testFiles, syn('fetch'));
  const fetchRw = countMsgs(['test/practiceRewrite.test.ts'], syn('fetch'));
  const noisy = countMsgs(srcFiles, rule('wordie/no-noisy-comments'));

  const srcP = path.join(tmpDir, 'src/types/card.ts');
  const tstP = path.join(tmpDir, 'test/practiceRewrite.test.ts');
  const probeSpecs = [
    ['redundant-typeof', srcP, "export const f = (s: string) => typeof s === 'string';", 'wordie/no-redundant-typeof', true],
    ['valid-union-typeof', srcP, "export const f = (x: string | number) => typeof x === 'string';", 'wordie/no-redundant-typeof', false],
    ['shotgun-alias-nullish', srcP, "export const f = (c: { a?: string; b?: string; d?: string }) => c.a ?? c.b ?? c.d ?? '';", 'wordie/no-shotgun-alias', true],
    ['cross-obj-nullish', srcP, 'export const f = (a: { x?: string }, b: { x?: string }, c: { x: string }) => a.x ?? b.x ?? c.x;', 'wordie/no-shotgun-alias', false],
    ['pure-bool-disjunction', srcP, 'export const f = (e: { ctrlKey: boolean; metaKey: boolean; altKey: boolean }) => e.ctrlKey || e.metaKey || e.altKey;', 'wordie/no-shotgun-alias', false],
    ['defineProperty-fetch', tstP, "Object.defineProperty(globalThis, 'fetch', { value: () => null });", 'no-restricted-syntax', true],
    ['comment-emoji', srcP, '// \u{1F680} launch\nexport const x = 1;', 'wordie/no-noisy-comments', true],
  ];
  const probes = [];
  for (const [id, filePath, code, rId, want] of probeSpecs) {
    const [res] = await eslint.lintText(code, { filePath });
    probes.push({ id, ok: res.messages.some(rule(rId)) === want });
  }

  const rows = [
    ['any type escapes (180)', countMsgs(allFiles, rule('@typescript-eslint/no-explicit-any')).count, `${anyCov.covered}/${anyCov.matched} lines (${anyCov.sample})`, anyCov.covered === anyCov.matched && anyCov.matched > 0],
    ['catch / empty catches (152 / 29) & silent fallbacks (7)', tryBan.count + emptyCov.covered + silent.count, `empty=${emptyCov.covered}/${emptyCov.matched}, silent=${silent.count}, try=${tryBan.count} (${silent.sample})`, emptyCov.covered === emptyCov.matched && silent.count >= 7],
    ['console.warn/error (67)', countMsgs(allFiles, rule('no-console')).count, `${conCov.covered}/${conCov.matched} lines (${conCov.sample})`, conCov.covered === conCov.matched && conCov.matched > 0],
    ["defensive defaults || [], || '', || {} (153)", countMsgs(srcFiles, syn('Defensive ||')).count, `${orCov.covered}/${orCov.matched} lines (${orCov.sample})`, orCov.covered === orCov.matched && orCov.matched > 0],
    ['runtime typeof in typed code (84)', typeofRule.count, `${typeofRule.count} redundant/impossible across all typeof (${typeofRule.sample}); ${typeofBase.covered}/${typeofBase.matched} baseline === lines flagged by type-safety rules (${typeofBaseRedund.covered} redundant/impossible)`, typeofRule.count >= 10 && typeofBase.covered > 0],
    ['shotgun field-name alias chains (11)', countMsgs(srcFiles, rule('wordie/no-shotgun-alias')).count, `${aliasCov.covered}/${aliasCov.matched} lines (${aliasCov.sample})`, aliasCov.covered === aliasCov.matched && aliasCov.matched > 0],
    ['duplicate LLM helpers (10) & normalize chains (6)', jscpdRep.duplicates.length, `jscpd=${dupPct}% (>${jscpdThreshold}%, exit=${jscpdRes.status}, ${jscpdRep.duplicates.length} clones), JSON.parse=${jsonBan.count} (${jsonBan.sample})`, jscpdRes.status !== 0 && dupPct > jscpdThreshold && jsonBan.count > 0],
    ['language-sniffing regexes /[a-zA-Z]/.test() (10)', countMsgs(srcFiles, syn('Language regex')).count, `${langCov.covered}/${langCov.matched} lines (${langCov.sample})`, langCov.covered === langCov.matched && langCov.matched === 10],
    ['oversized files > 400 lines (15)', countMsgs(srcFiles, rule('max-lines')).count, `${overHit.length}/${over.length} files >400 lines (${overHit[0]})`, overHit.length === over.length && over.length === 15],
    ['tautological Rewrite tests via fetch mocks (54)', fetchAll.count, `${fetchRw.count} in test/practiceRewrite.test.ts (${fetchRw.sample}), ${fetchAll.count} total in test/`, fetchRw.count >= 42 && fetchAll.count >= 84],
    ['W13 noisy comments (3 changelog/plan-ID)', noisy.count, `${noisy.count} changelog/plan-ID comments (${noisy.sample}); comment emoji verified by probe`, noisy.count >= 3],
  ];

  console.log(`SUMMARY files=${results.length} fatal=${fatalCount} eslint_errors=${totalErrors} tsc_exit=${tscRes.status} tsc_errors=${tscErrs.length} jscpd_exit=${jscpdRes.status} jscpd_pct=${dupPct}% threshold=${jscpdThreshold}% clones=${jscpdRep.duplicates.length}`);
  for (const [pat, n, detail, ok] of rows) {
    console.log(`PATTERN caught=${ok ? 'YES' : 'NO'} flagged=${n} | ${pat} | ${detail}`);
  }
  const probeStr = probes.map((p) => `${p.id}=${p.ok ? 'OK' : 'FAIL'}`).join(', ');
  const uncovered = rows.filter((r) => !r[3]).length;
  const failedProbes = probes.filter((p) => !p.ok).length;
  console.log(`PROBES passed=${probes.length - failedProbes}/${probes.length} [${probeStr}]`);
  console.log(`RESULT uncovered_gaps=${uncovered} failed_probes=${failedProbes}`);
  if (uncovered > 0 || failedProbes > 0 || tscRes.status === 0 || jscpdRes.status === 0) process.exitCode = 1;
} finally {
  if (fs.existsSync(nmLink)) fs.unlinkSync(nmLink);
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
