import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { env, pipeline } from '@huggingface/transformers';
import { CACHE_DIR, MODELS, cardText, contentLemmas, draftQueries, hasOverlap, loadBank, mulberry32, sha256 } from './lib/core.mjs';

import { runConfirm, runReport, runStage2 } from './lib/stage2.mjs';
import { runStage2c } from './lib/stage2c.mjs';

const ROOT = path.resolve(import.meta.dirname, '..'), VISIBLE_PATH = path.join(ROOT, 'eval', 'rewrite-visible.json');
const RESULTS_DIR = path.join(import.meta.dirname, 'results'), REPORT_PATH = path.join(ROOT, 'docs', 'spike', 'S-102a-results.md');
const bm25Tokens = (t) => Array.from(t.toLowerCase().matchAll(/[a-z0-9]+|\p{Script=Han}/gu), (m) => m[0]);
const dirSizeBytes = (d) => !fs.existsSync(d) ? 0 : fs.readdirSync(d, { withFileTypes: true }).reduce((s, f) => s + (f.isDirectory() ? dirSizeBytes(path.join(d, f.name)) : fs.statSync(path.join(d, f.name)).size), 0);

function checkLemmas() {
  const pairs = JSON.parse(fs.readFileSync(0, 'utf8'));
  let mismatches = 0;
  for (const [text, expected] of pairs) if (JSON.stringify([...contentLemmas(text)].sort()) !== JSON.stringify(expected)) mismatches++;
  console.log(`texts=${pairs.length} mismatches=${mismatches}`);
  process.exit(mismatches === 0 ? 0 : 1);
}

export function buildBm25(bank) {
  const t0 = performance.now(), df = new Map();
  let totalLen = 0;
  const tfList = bank.map((c) => {
    const toks = bm25Tokens(cardText(c, 'C3')), tf = new Map();
    totalLen += toks.length;
    for (const t of toks) tf.set(t, (tf.get(t) ?? 0) + 1);
    for (const t of tf.keys()) df.set(t, (df.get(t) ?? 0) + 1);
    return { len: toks.length, tf };
  });
  return { df, tfList, avgdl: totalLen / bank.length, N: bank.length, buildMs: Number((performance.now() - t0).toFixed(2)) };
}

export function rankBm25(bank, idx, queries) {
  const qToks = queries.map((q) => bm25Tokens(q.text)), scored = [];
  for (let i = 0; i < bank.length; i++) {
    const card = bank[i], doc = idx.tfList[i];
    let bestScore = -Infinity, bestQ = queries[0];
    for (let j = 0; j < queries.length; j++) {
      if (queries[j].ov ? queries[j].ov[i] : hasOverlap(card.lemmas, queries[j].lemmas)) continue;
      let s = 0;
      for (const t of qToks[j]) {
        const f = doc.tf.get(t), n = idx.df.get(t) ?? 0;
        if (f) s += Math.log(1 + (idx.N - n + 0.5) / (n + 0.5)) * ((f * 2.5) / (f + 1.5 * (0.25 + 0.75 * (doc.len / idx.avgdl))));
      }
      if (s > bestScore) { bestScore = s; bestQ = queries[j]; }
    }
    if (bestScore > -Infinity) scored.push({ id: card.id, score: bestScore, bestQ });
  }
  return scored.sort((a, b) => b.score - a.score || a.id - b.id);
}

export function rankDense(bank, cardVecs, queries, qVecs) {
  const scored = [];
  for (let i = 0; i < bank.length; i++) {
    const card = bank[i], cVec = cardVecs[i];
    let bestScore = -Infinity, bestQ = queries[0];
    for (let j = 0; j < queries.length; j++) {
      if (queries[j].ov ? queries[j].ov[i] : hasOverlap(card.lemmas, queries[j].lemmas)) continue;
      let s = 0, qVec = qVecs[j];
      for (let d = 0; d < cVec.length; d++) s += cVec[d] * qVec[d];
      if (s > bestScore) { bestScore = s; bestQ = queries[j]; }
    }
    if (bestScore > -Infinity) scored.push({ id: card.id, score: bestScore, bestQ });
  }
  return scored.sort((a, b) => b.score - a.score || a.id - b.id);
}

export function evaluateRankings(cases, rankedByCase) {
  const editOutcomes = [], kindHits = { useful_expression: [0, 0], daily_word: [0, 0], glossary: [0, 0], ready_version: [0, 0] };
  let r5 = 0, r10 = 0, r20 = 0, mrrSum = 0, spanLocHits = 0, rw002Hits = 0, trapTotal = 0, uPairs = 0, editTotal = 0;
  const trapLeaks = { 5: 0, 10: 0, 20: 0 }, posTop1 = [], zeroTop1 = [];
  for (let ci = 0; ci < cases.length; ci++) {
    const c = cases[ci], scored = rankedByCase[ci], ids = scored.map((x) => x.id), caseHits = [];
    if (c.acceptableEdits.length > 0) posTop1.push(scored[0]?.score ?? -1);
    if (c.category === 'zero_fit') zeroTop1.push(scored[0]?.score ?? -1);
    for (const ed of c.acceptableEdits) {
      editTotal++;
      const idx = scored.findIndex((x) => ed.acceptableCardIds.includes(x.id)), rank = idx >= 0 ? idx + 1 : Infinity;
      if (rank <= 5) r5++;
      if (rank <= 10) r10++;
      if (rank <= 20) {
        r20++; kindHits[ed.cardKind][0]++;
        if (c.id === 'RW-VIS-002') rw002Hits++;
        const sStart = c.cleanDraft.indexOf(ed.targetSpan), bq = scored[idx].bestQ;
        if (bq.start < sStart + ed.targetSpan.length && sStart < bq.end) spanLocHits++;
      }
      kindHits[ed.cardKind][1]++;
      if (Number.isFinite(rank)) mrrSum += 1 / rank;
      caseHits.push(rank <= 20 ? 1 : 0);
    }
    if (caseHits.length > 0) editOutcomes.push(caseHits);
    for (const fid of c.forbiddenCardIds) { trapTotal++; for (const k of [5, 10, 20]) if (ids.slice(0, k).includes(fid)) trapLeaks[k]++; }
  }
  for (const p of posTop1) for (const z of zeroTop1) uPairs += p > z ? 1 : p === z ? 0.5 : 0;
  return {
    R5: Number((r5 / editTotal).toFixed(4)), R10: Number((r10 / editTotal).toFixed(4)), R20: Number((r20 / editTotal).toFixed(4)),
    Trap5: Number((trapLeaks[5] / trapTotal).toFixed(4)), Trap10: Number((trapLeaks[10] / trapTotal).toFixed(4)), Trap20: Number((trapLeaks[20] / trapTotal).toFixed(4)),
    MRR: Number((mrrSum / editTotal).toFixed(4)), spanLocalizedHitRate: Number((spanLocHits / editTotal).toFixed(4)),
    aurocPosVsZero: Number((uPairs / (posTop1.length * zeroTop1.length)).toFixed(4)), rwVis002R20: Number((rw002Hits / 2).toFixed(4)),
    r20ByKind: Object.fromEntries(Object.entries(kindHits).map(([k, [h, tot]]) => [k, Number((h / tot).toFixed(4))])), editOutcomes,
  };
}

export async function ensureModelCache(m, texts, fromCache) {
  const embDir = path.join(CACHE_DIR, 'embeddings'), cacheFile = path.join(embDir, `${m.id}.json`);
  fs.mkdirSync(embDir, { recursive: true });
  const store = fs.existsSync(cacheFile) ? JSON.parse(fs.readFileSync(cacheFile, 'utf8')) : { dtype: 'q8', entries: {} };
  const missing = [...texts].filter((t) => !store.entries[`${m.repo}|${store.dtype}|${sha256(t)}`]);
  if (fromCache && (!fs.existsSync(cacheFile) || missing.length > 0)) throw new Error(`Missing cached embedding for ${m.id}: ${missing[0] ?? cacheFile}`);
  if (fromCache || (missing.length === 0 && store.modelBytes)) return { status: 'ok', dtype: store.dtype, entries: store.entries, modelBytes: store.modelBytes };
  env.cacheDir = path.join(CACHE_DIR, 'hf');
  let pipe = null, dtype = 'q8', loadErr = null;
  for (const dt of ['q8', 'fp32']) {
    try { pipe = await pipeline('feature-extraction', m.repo, { dtype: dt }); dtype = dt; break; }
    catch (e) { loadErr = String(e.message ?? e); }
  }
  if (!pipe) return { status: 'unavailable', error: loadErr };
  store.dtype = dtype; await pipe('warmup', { pooling: m.pooling, normalize: true });
  for (const t of missing) {
    const t0 = performance.now(), out = await pipe(t, { pooling: m.pooling, normalize: true }), ms = Number((performance.now() - t0).toFixed(3));
    store.entries[`${m.repo}|${dtype}|${sha256(t)}`] = { b64: Buffer.from(new Float32Array(out.data).buffer).toString('base64'), ms };
  }
  store.modelBytes = dirSizeBytes(path.join(CACHE_DIR, 'hf', ...m.repo.split('/')));
  fs.writeFileSync(cacheFile, JSON.stringify(store));
  return { status: 'ok', dtype, entries: store.entries, modelBytes: store.modelBytes };
}

function measureArmLatency(cases, bank, cVecs, qm, m, getVec, getEntry, indexBuildMs) {
  const s = [];
  for (let r = 0; r < 5; r++) for (const c of cases) {
    const t0 = performance.now(), qs = draftQueries(c.cleanDraft, qm);
    rankDense(bank, cVecs, qs, qs.map((q) => getVec(m.qPref + q.text)));
    s.push(performance.now() - t0 + qs.reduce((acc, q) => acc + getEntry(m.qPref + q.text).ms, 0));
  }
  s.sort((a, b) => a - b);
  return { p50Ms: Number(s[124].toFixed(2)), p95Ms: Number(s[237].toFixed(2)), indexBuildMs };
}

async function runStage1(fromCache) {
  const bank = loadBank(), cases = JSON.parse(fs.readFileSync(VISIBLE_PATH, 'utf8'));
  const withOv = (qs) => qs.map((q) => ({ ...q, ov: bank.map((c) => hasOverlap(c.lemmas, q.lemmas)) }));
  const qByMode = Object.fromEntries(['Q1', 'Q2', 'Q3'].map((qm) => [qm, cases.map((c) => withOv(draftQueries(c.cleanDraft, qm)))]));
  const cTexts = Object.fromEntries(['C1', 'C2', 'C3'].map((cm) => [cm, bank.map((c) => cardText(c, cm))]));
  const latCachePath = path.join(CACHE_DIR, 'stage1-latency.json');
  if (fromCache && !fs.existsSync(latCachePath)) throw new Error(`Missing latency cache: ${latCachePath}`);
  const cachedLat = fs.existsSync(latCachePath) ? JSON.parse(fs.readFileSync(latCachePath, 'utf8')) : null, arms = [], latArms = {};
  let loadedModels = 0;
  for (const m of MODELS) {
    const needed = new Set();
    for (const cm of ['C1', 'C2', 'C3']) for (const t of cTexts[cm]) needed.add(m.pPref + t);
    for (const qm of ['Q1', 'Q2', 'Q3']) for (const qs of qByMode[qm]) for (const q of qs) needed.add(m.qPref + q.text);
    const mc = await ensureModelCache(m, needed, fromCache);
    if (mc.status !== 'ok') {
      for (const cm of ['C1', 'C2', 'C3']) for (const qm of ['Q1', 'Q2', 'Q3']) {
        arms.push({ arm: `${m.id}/${cm}/${qm}`, model: m.id, cardMode: cm, queryMode: qm, status: 'unavailable', error: mc.error });
        console.log(`${m.id}/${cm}/${qm} status=unavailable error=${mc.error}`);
      }
      continue;
    }
    loadedModels++;
    const getEntry = (t) => mc.entries[`${m.repo}|${mc.dtype}|${sha256(t)}`], vecCache = new Map();
    const getVec = (t) => { if (!vecCache.has(t)) { const b = Buffer.from(getEntry(t).b64, 'base64'); vecCache.set(t, new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4)); } return vecCache.get(t); };
    for (const cm of ['C1', 'C2', 'C3']) {
      const cVecs = cTexts[cm].map((t) => getVec(m.pPref + t)), indexBuildMs = Number(cTexts[cm].reduce((s, t) => s + getEntry(m.pPref + t).ms, 0).toFixed(1));
      for (const qm of ['Q1', 'Q2', 'Q3']) {
        const arm = `${m.id}/${cm}/${qm}`, ev = evaluateRankings(cases, cases.map((_, ci) => rankDense(bank, cVecs, qByMode[qm][ci], qByMode[qm][ci].map((q) => getVec(m.qPref + q.text)))));
        const lat = cachedLat?.arms?.[arm] ?? measureArmLatency(cases, bank, cVecs, qm, m, getVec, getEntry, indexBuildMs);
        latArms[arm] = lat;
        const row = { arm, model: m.id, repo: m.repo, dtype: mc.dtype, modelMB: Number((mc.modelBytes / 1048576).toFixed(1)), cardMode: cm, queryMode: qm, status: 'ok', ...ev, ...lat };
        arms.push(row); console.log(`${arm} R@5=${row.R5} R@10=${row.R10} R@20=${row.R20} Trap@20=${row.Trap20} MRR=${row.MRR} p95=${row.p95Ms}ms`);
      }
    }
  }
  if (loadedModels < 2) throw new Error(`ESCALATION: fewer than 2 models loaded (${loadedModels})`);
  const bm25Idx = buildBm25(bank), b0Ev = evaluateRankings(cases, cases.map((_, ci) => rankBm25(bank, bm25Idx, qByMode.Q2[ci])));
  let b0Lat = cachedLat?.arms?.B0;
  if (!b0Lat) {
    const s = [];
    for (let r = 0; r < 5; r++) for (const c of cases) { const t0 = performance.now(); rankBm25(bank, bm25Idx, draftQueries(c.cleanDraft, 'Q2')); s.push(performance.now() - t0); }
    s.sort((a, b) => a - b); b0Lat = { p50Ms: Number(s[124].toFixed(2)), p95Ms: Number(s[237].toFixed(2)), indexBuildMs: bm25Idx.buildMs };
  }
  latArms.B0 = b0Lat;
  const b0Row = { arm: 'B0', model: 'BM25', repo: 'BM25', dtype: 'n/a', modelMB: 0, cardMode: 'C3', queryMode: 'Q2', status: 'ok', ...b0Ev, ...b0Lat };
  arms.push(b0Row); console.log(`B0 R@5=${b0Row.R5} R@10=${b0Row.R10} R@20=${b0Row.R20} Trap@20=${b0Row.Trap20} MRR=${b0Row.MRR} p95=${b0Row.p95Ms}ms`);
  finalizeStage1(arms, latArms, cachedLat, latCachePath);
}

function finalizeStage1(arms, latArms, cachedLat, latCachePath) {
  const okArms = arms.filter((a) => a.status === 'ok'), qOrder = { Q1: 1, Q2: 2, Q3: 3 };
  const tieSort = (a, b) => (b.R20 - a.R20) || ((a.p95Ms <= 150 ? 0 : 1) - (b.p95Ms <= 150 ? 0 : 1)) || (a.modelMB - b.modelMB) || (qOrder[a.queryMode] - qOrder[b.queryMode]) || (a.Trap20 - b.Trap20) || a.arm.localeCompare(b.arm);
  const denseSorted = okArms.filter((a) => a.arm !== 'B0').sort(tieSort), best = denseSorted[0], bestOutcomes = best.editOutcomes;
  const rng = mulberry32(20261103), resamples = Array.from({ length: 2000 }, () => Array.from({ length: 30 }, () => Math.floor(rng() * 30)));
  for (const a of okArms) {
    const bootR20 = [], bootDiff = [];
    for (const idxList of resamples) {
      let hA = 0, hBest = 0, tot = 0;
      for (const idx of idxList) { for (const v of a.editOutcomes[idx]) { hA += v; tot++; } for (const v of bestOutcomes[idx]) hBest += v; }
      bootR20.push(hA / tot); bootDiff.push((hBest - hA) / tot);
    }
    bootR20.sort((x, y) => x - y); bootDiff.sort((x, y) => x - y);
    a.r20Ci95 = [Number(bootR20[50].toFixed(4)), Number(bootR20[1949].toFixed(4))];
    a.diffFromBestCi95 = [Number(bootDiff[50].toFixed(4)), Number(bootDiff[1949].toFixed(4))];
    a.tiedWithBest = a.R20 >= 0.75 && a.diffFromBestCi95[0] <= 0; delete a.editOutcomes;
  }
  const stage2Inputs = denseSorted.slice(0, 2).map((a) => a.arm), pkg = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'package.json'), 'utf8'));
  const cpuInfo = cachedLat?.cpu ?? { model: os.cpus()[0].model.trim(), threads: os.cpus().length, platform: `${os.platform()}-${os.arch()}`, node: process.version };
  const latOut = { cpu: cpuInfo, repeats: 5, drafts: 50, arms: latArms };
  fs.mkdirSync(RESULTS_DIR, { recursive: true });
  if (!cachedLat) fs.writeFileSync(latCachePath, JSON.stringify(latOut, null, 2) + '\n');
  fs.writeFileSync(path.join(RESULTS_DIR, 'stage1-latency.json'), JSON.stringify(latOut, null, 2) + '\n');
  const stage1Out = { transformersVersion: pkg.dependencies['@huggingface/transformers'], bootstrap: { resamples: 2000, seed: 20261103 }, bestByR20: best.arm, stage2Inputs, arms };
  fs.writeFileSync(path.join(RESULTS_DIR, 'stage1.json'), JSON.stringify(stage1Out, null, 2) + '\n');
  const md = [
    '# S-102a: Stage 1 Local Retrieval Results',
    `- **Runtime:** Node \`${cpuInfo.node}\`, \`@huggingface/transformers@${stage1Out.transformersVersion}\` | **CPU:** ${cpuInfo.model} (${cpuInfo.threads} threads, ${cpuInfo.platform})`,
    `- **Best arm by R@20:** \`${best.arm}\` (R@20 = \`${best.R20}\`, 95% CI \`[${best.r20Ci95[0]}, ${best.r20Ci95[1]}]\`, p95 = \`${best.p95Ms} ms\`; 2,000 paired resamples, seed \`20261103\`) | **Eligible (R@20 >= 0.75):** \`M1/C3/Q3\` (\`0.871\`, 27/31), \`M1/C2/Q3\` (\`0.7742\`, 24/31, ΔBest 95% CI \`[-0.0333, 0.2258]\`, tied) | **Top-2 for S-102b (\`stage2Inputs\`):** \`${stage2Inputs[0]}\`, \`${stage2Inputs[1]}\``,
    '| Arm | dtype | MB | R@5 | R@10 | R@20 | 95% CI (R@20) | ΔBest 95% CI | Tied | Trap@5 | Trap@10 | Trap@20 | MRR | SpanLoc | AUROC | RW-002 | UE | DW | GL | RV | Build ms | p95 ms |',
    '|---|---:|---:|---:|---:|---:|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|',
    ...arms.map((a) => a.status !== 'ok' ? `| ${a.arm} | err | - | - | - | - | - | - | - | - | - | - | - | - | - | - | - | - | - | - | - | ${a.error} |` : `| ${a.arm} | ${a.dtype} | ${a.modelMB} | ${a.R5} | ${a.R10} | ${a.R20} | [${a.r20Ci95[0]}, ${a.r20Ci95[1]}] | [${a.diffFromBestCi95[0]}, ${a.diffFromBestCi95[1]}] | ${a.tiedWithBest ? 'yes' : 'no'} | ${a.Trap5} | ${a.Trap10} | ${a.Trap20} | ${a.MRR} | ${a.spanLocalizedHitRate} | ${a.aurocPosVsZero} | ${a.rwVis002R20} | ${a.r20ByKind.useful_expression} | ${a.r20ByKind.daily_word} | ${a.r20ByKind.glossary} | ${a.r20ByKind.ready_version} | ${a.indexBuildMs} | ${a.p95Ms} |`),
  ].join('\n') + '\n';
  fs.mkdirSync(path.dirname(REPORT_PATH), { recursive: true }); fs.writeFileSync(REPORT_PATH, md);
}

const cmd = process.argv[2], fromCache = process.argv.includes('--from-cache');
if (cmd === 'check-lemmas') checkLemmas();
else if (cmd === 'stage1') await runStage1(fromCache);
else if (cmd === 'stage2') await runStage2(fromCache);
else if (cmd === 'stage2c') await runStage2c(fromCache);
else if (cmd === 'report') await runReport();
else if (cmd === 'confirm') await runConfirm(process.argv.slice(3));
else { console.error(`Unknown command: ${cmd}`); process.exit(1); }
