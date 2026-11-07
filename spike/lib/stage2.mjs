import fs from 'node:fs';
import path from 'node:path';
import { CACHE_DIR, MODELS, cardText, contentLemmas, draftQueries, hasOverlap, loadBank, mulberry32, sha256 } from './core.mjs';
import { buildBm25, ensureModelCache, evaluateRankings, rankBm25, rankDense } from '../run.mjs';
import { runConfirm2c } from './stage2c.mjs';

const SPIKE_DIR = path.resolve(import.meta.dirname, '..'), ROOT = path.resolve(SPIKE_DIR, '..');
const VISIBLE_PATH = path.join(ROOT, 'eval', 'rewrite-visible.json'), RESULTS_DIR = path.join(SPIKE_DIR, 'results');
const FINAL_REPORT_PATH = path.join(ROOT, 'docs', 'spike', 'S-102-results.md'), DEFAULT_MODEL = '(反重力)gemini-3.8-flash';

export function loadLlmConfig(fromCache) {
  if (fromCache) return { fromCache: true, url: '', key: '', model: process.env.WORDIE_LLM_MODEL || DEFAULT_MODEL };
  const envPath = path.join(SPIKE_DIR, '.env.local'), fileEnv = {};
  if (!process.env.WORDIE_LLM_KEY && fs.existsSync(envPath)) {
    for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
      const idx = line.indexOf('=');
      if (idx > 0) fileEnv[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
    }
  }
  const key = process.env.WORDIE_LLM_KEY || fileEnv.WORDIE_LLM_KEY;
  if (!key) throw new Error('Missing WORDIE_LLM_KEY (set env var or spike/.env.local)');
  const url = (process.env.WORDIE_LLM_URL || fileEnv.WORDIE_LLM_URL || 'https://bboluo.com/v1').replace(/\/+$/, '');
  return { fromCache: false, url, key, model: process.env.WORDIE_LLM_MODEL || fileEnv.WORDIE_LLM_MODEL || DEFAULT_MODEL };
}

function validateLlmJson(kind, raw, expectedIds) {
  const obj = JSON.parse(raw);
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw new Error('Root must be a JSON object');
  if (kind === 'Q4') {
    if (!Array.isArray(obj.intents)) throw new Error('intents must be an array');
    for (const it of obj.intents) if (!it || typeof it.span !== 'string' || !it.span.trim() || typeof it.plainMeaning !== 'string' || !it.plainMeaning.trim()) throw new Error('Each intent must have non-empty string span and plainMeaning');
  } else if (kind === 'C4') {
    if (!Array.isArray(obj.cards) || obj.cards.length !== expectedIds.length) throw new Error(`Expected ${expectedIds.length} cards`);
    const seen = new Set(), exp = new Set(expectedIds);
    for (const c of obj.cards) {
      if (!c || !Number.isInteger(c.id) || typeof c.meaning !== 'string' || !c.meaning.trim() || !exp.has(c.id) || seen.has(c.id)) throw new Error(`Invalid or duplicate card entry in C4 batch: ${JSON.stringify(c?.id)}`);
      seen.add(c.id);
    }
  } else if (kind === 'R1') {
    if (!Array.isArray(obj.candidates) || obj.candidates.length > 20) throw new Error('candidates must be an array of <= 20 items');
    for (const c of obj.candidates) if (!c || !Number.isInteger(c.id) || typeof c.span !== 'string' || !c.span.trim()) throw new Error('Invalid R1 candidate');
  } else if (kind === 'Q4S') {
    if (!Array.isArray(obj.intents)) throw new Error('intents must be an array');
    for (const it of obj.intents) if (!it || typeof it.span !== 'string' || !it.span.trim() || typeof it.plainMeaning !== 'string' || !it.plainMeaning.trim() || !Array.isArray(it.synonyms) || it.synonyms.length === 0 || it.synonyms.some((s) => typeof s !== 'string' || !s.trim())) throw new Error('Invalid Q4-Syn intent');
  } else if (kind === 'PASSB') {
    if (!Array.isArray(obj.edits)) throw new Error('edits must be an array');
    for (const e of obj.edits) if (!e || typeof e.span !== 'string' || typeof e.replacement !== 'string' || !Number.isInteger(e.cardId) || typeof e.explanation !== 'string') throw new Error('Invalid Pass B edit item');
  }
  return obj;
}

async function postChat(messages, cfg) {
  for (let attempt = 0; attempt < 6; attempt++) {
    const t0 = performance.now();
    try {
      const res = await fetch(`${cfg.url}/chat/completions`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.key}` },
        body: JSON.stringify({ model: cfg.model, temperature: 0, response_format: { type: 'json_object' }, messages }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const j = await res.json(), content = j.choices?.[0]?.message?.content;
      if (typeof content !== 'string') throw new Error('Missing assistant content');
      return { content, tokens: Number(j.usage?.total_tokens ?? 0), ms: Number((performance.now() - t0).toFixed(2)) };
    } catch (e) { if (attempt === 5) throw e; await new Promise((r) => setTimeout(r, 1500 * (attempt + 1))); }
  }
}

export async function callLlmCached(kind, promptFile, input, expectedIds, cfg) {
  const promptText = fs.readFileSync(path.join(SPIKE_DIR, 'prompts', promptFile), 'utf8');
  const key = sha256(cfg.model + sha256(promptText) + input), llmDir = path.join(CACHE_DIR, 'llm'), cacheFile = path.join(llmDir, `${key}.json`);
  if (fs.existsSync(cacheFile)) return JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
  if (cfg.fromCache) throw new Error(`Missing LLM cache entry for ${kind}: ${key}`);
  fs.mkdirSync(llmDir, { recursive: true });
  const userMsg = `${promptText.trim()}\n\n${input}`, r1 = await postChat([{ role: 'user', content: userMsg }], cfg);
  let out;
  try { out = { ok: true, attempts: 1, data: validateLlmJson(kind, r1.content, expectedIds), error: null, tokens: r1.tokens, latencyMs: r1.ms }; }
  catch (err1) {
    const repMsg = `Validation error: ${err1.message}. Return ONLY valid raw JSON starting with { and ending with }, with NO markdown code fences or backticks.`;
    const r2 = await postChat([{ role: 'user', content: userMsg }, { role: 'assistant', content: r1.content }, { role: 'user', content: repMsg }], cfg);
    try { out = { ok: true, attempts: 2, data: validateLlmJson(kind, r2.content, expectedIds), error: null, tokens: r1.tokens + r2.tokens, latencyMs: Number((r1.ms + r2.ms).toFixed(2)) }; }
    catch (err2) { out = { ok: false, attempts: 2, data: null, error: String(err2.message ?? err2), tokens: r1.tokens + r2.tokens, latencyMs: Number((r1.ms + r2.ms).toFixed(2)) }; }
  }
  fs.writeFileSync(cacheFile, JSON.stringify(out)); return out;
}

export async function mapPool(items, limit, fn) {
  const out = new Array(items.length); let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => { while (next < items.length) { const i = next++; out[i] = await fn(items[i], i); } }));
  return out;
}

async function ensureC4(bank, cfg) {
  const batches = [];
  for (let i = 0; i < bank.length; i += 50) batches.push(bank.slice(i, i + 50));
  const resList = await mapPool(batches, 4, (b) => callLlmCached('C4', 'c4-cards.txt', b.map((c) => `${c.id} | ${c.kind} | ${c.expr.replace(/\s+/g, ' ')} | ${c.gloss.replace(/\s+/g, ' ')}`).join('\n'), b.map((c) => c.id), cfg));
  const meanings = new Map(); let failed = 0, repaired = 0, tokens = 0, latencyMs = 0;
  for (const r of resList) {
    tokens += r.tokens; latencyMs += r.latencyMs;
    if (!r.ok) { failed++; continue; }
    if (r.attempts > 1) repaired++;
    for (const c of r.data.cards) meanings.set(c.id, c.meaning.trim());
  }
  if (failed / batches.length > 0.2) throw new Error(`ESCALATION: C4 failed ${failed}/${batches.length} batches`);
  return { meanings, failed, repaired, tokens, latencyMs: Number(latencyMs.toFixed(1)) };
}

export async function ensureQ4(cases, bank, cfg) {
  const resList = await mapPool(cases, 3, (c) => callLlmCached('Q4', 'q4-intents.txt', `DRAFT:\n${c.cleanDraft}`, null, cfg));
  let failed = 0, repaired = 0, droppedSpans = 0, tokens = 0; const lats = [], rawIntents = [];
  const queriesByCase = resList.map((r, ci) => {
    tokens += r.tokens; lats.push(r.latencyMs);
    if (!r.ok) { failed++; rawIntents.push([]); return []; }
    if (r.attempts > 1) repaired++;
    rawIntents.push(r.data.intents);
    const qs = [], draft = cases[ci].cleanDraft;
    for (const it of r.data.intents) {
      const start = draft.indexOf(it.span);
      if (start < 0) { droppedSpans++; continue; }
      const lemmas = contentLemmas(it.span);
      qs.push({ text: it.plainMeaning.trim(), span: it.span, start, end: start + it.span.length, lemmas, ov: bank.map((c) => hasOverlap(c.lemmas, lemmas)) });
    }
    return qs;
  });
  if (failed / cases.length > 0.2) throw new Error(`ESCALATION: Q4 failed ${failed}/${cases.length} calls`);
  lats.sort((a, b) => a - b); const p95Idx = Math.min(lats.length - 1, Math.floor(lats.length * 0.95));
  return { queriesByCase, rawIntents, failed, repaired, droppedSpans, tokens, tokensPerDraft: Number((tokens / cases.length).toFixed(1)), llmMeanMs: Number((lats.reduce((a, b) => a + b, 0) / lats.length).toFixed(2)), llmP95Ms: Number(lats[p95Idx].toFixed(2)) };
}

async function evaluateR1(cases, bank, cfg, cachedLat) {
  const bankLines = bank.map((c) => `${c.id}: ${cardText(c, 'C3').replace(/\s+/g, ' ')}`).join('\n'), byId = new Map(bank.map((c) => [c.id, c]));
  const resList = await mapPool(cases, 3, (c) => callLlmCached('R1', 'r1-whole-bank.txt', `CARD BANK:\n${bankLines}\n\nDRAFT:\n${c.cleanDraft}`, null, cfg));
  let failed = 0, repaired = 0, unknownIds = 0, droppedSpans = 0, rw22Dropped = 0, tokens = 0;
  const lats = [], filterCase = (cands, draft, countDrops) => {
    const scored = [], seen = new Set();
    for (const it of cands) {
      const card = byId.get(it.id), sStart = draft.indexOf(it.span);
      if (!card) { if (countDrops) unknownIds++; continue; }
      if (sStart < 0) { if (countDrops) droppedSpans++; continue; }
      if (hasOverlap(card.lemmas, contentLemmas(it.span))) { if (countDrops) rw22Dropped++; continue; }
      if (!seen.has(it.id)) { seen.add(it.id); scored.push({ id: it.id, score: 20 - scored.length, bestQ: { start: sStart, end: sStart + it.span.length } }); }
    }
    return scored;
  };
  const rankedByCase = resList.map((r, ci) => {
    tokens += r.tokens; lats.push(r.latencyMs);
    if (!r.ok) { failed++; return []; }
    if (r.attempts > 1) repaired++;
    return filterCase(r.data.candidates, cases[ci].cleanDraft, true);
  });
  if (failed / cases.length > 0.2) throw new Error(`ESCALATION: R1 failed ${failed}/${cases.length} calls`);
  lats.sort((a, b) => a - b); let locLat = cachedLat;
  if (!locLat) {
    const s = [];
    for (let r = 0; r < 5; r++) for (let ci = 0; ci < cases.length; ci++) { const t0 = performance.now(); filterCase(resList[ci].ok ? resList[ci].data.candidates : [], cases[ci].cleanDraft, false); s.push(performance.now() - t0); }
    s.sort((a, b) => a - b); locLat = { p50Ms: Number(s[Math.floor(s.length * 0.5)].toFixed(2)), p95Ms: Number(s[Math.floor(s.length * 0.95)].toFixed(2)), indexBuildMs: 0 };
  }
  const p95Idx = Math.min(lats.length - 1, Math.floor(lats.length * 0.95));
  return { arm: 'R1', baseArm: 'n/a', stage2Variant: 'R1', model: 'LLM', repo: cfg.model, dtype: 'n/a', modelMB: 0, cardMode: 'C3', queryMode: 'R1', status: 'ok', ...evaluateRankings(cases, rankedByCase), ...locLat, llmTokensTotal: tokens, llmTokensPerDraft: Number((tokens / cases.length).toFixed(1)), indexLlmTokens: 0, llmMeanMs: Number((lats.reduce((a, b) => a + b, 0) / lats.length).toFixed(2)), llmP95Ms: Number(lats[p95Idx].toFixed(2)), failedResponses: failed, repairedResponses: repaired, droppedSpans, unknownIds, rw22Dropped };
}

async function computeBootstrapAll(arms, s1Arms, cases, bank, withOv) {
  const qByMode = Object.fromEntries(['Q1', 'Q2', 'Q3'].map((qm) => [qm, cases.map((c) => withOv(draftQueries(c.cleanDraft, qm)))]));
  const cByMode = Object.fromEntries(['C1', 'C2', 'C3'].map((cm) => [cm, bank.map((c) => cardText(c, cm))])), s1Outs = {};
  for (const mod of MODELS) {
    const mcMod = await ensureModelCache(mod, new Set(), true);
    const gv = (t) => { const b = Buffer.from(mcMod.entries[`${mod.repo}|${mcMod.dtype}|${sha256(t)}`].b64, 'base64'); return new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4); };
    for (const cm of ['C1', 'C2', 'C3']) {
      const cv = cByMode[cm].map((t) => gv(mod.pPref + t));
      for (const qm of ['Q1', 'Q2', 'Q3']) s1Outs[`${mod.id}/${cm}/${qm}`] = evaluateRankings(cases, cases.map((_, ci) => rankDense(bank, cv, qByMode[qm][ci], qByMode[qm][ci].map((q) => gv(mod.qPref + q.text))))).editOutcomes;
    }
  }
  const bm25Idx = buildBm25(bank); s1Outs.B0 = evaluateRankings(cases, cases.map((_, ci) => rankBm25(bank, bm25Idx, qByMode.Q2[ci]))).editOutcomes;
  const topS2 = [...arms].sort((a, b) => b.R20 - a.R20)[0], bestOut = topS2.R20 > 0.871 ? topS2.editOutcomes : s1Outs['M1/C3/Q3'];
  const rng = mulberry32(20261103), resamples = Array.from({ length: 2000 }, () => Array.from({ length: 30 }, () => Math.floor(rng() * 30)));
  const calcCi = (outs, r20) => {
    const bootR20 = [], bootDiff = [];
    for (const idxList of resamples) {
      let hA = 0, hBest = 0, tot = 0;
      for (const idx of idxList) { for (const v of outs[idx]) { hA += v; tot++; } for (const v of bestOut[idx]) hBest += v; }
      bootR20.push(hA / tot); bootDiff.push((hBest - hA) / tot);
    }
    bootR20.sort((x, y) => x - y); bootDiff.sort((x, y) => x - y);
    const r20Ci95 = [Number(bootR20[50].toFixed(4)), Number(bootR20[1949].toFixed(4))], diffFromBestCi95 = [Number(bootDiff[50].toFixed(4)), Number(bootDiff[1949].toFixed(4))];
    return { r20Ci95, diffFromBestCi95, tiedWithBest: r20 >= 0.75 && diffFromBestCi95[0] <= 0 && diffFromBestCi95[1] >= 0 };
  };
  for (const a of arms) { Object.assign(a, calcCi(a.editOutcomes, a.R20)); delete a.editOutcomes; }
  return Object.fromEntries(s1Arms.map((a) => [a.arm, calcCi(s1Outs[a.arm], a.R20)]));
}

export async function runStage2(fromCache) {
  const cfg = loadLlmConfig(fromCache), bank = loadBank(), cases = JSON.parse(fs.readFileSync(VISIBLE_PATH, 'utf8'));
  const stage1 = JSON.parse(fs.readFileSync(path.join(RESULTS_DIR, 'stage1.json'), 'utf8')), inputs = stage1.stage2Inputs, latPath = path.join(CACHE_DIR, 'stage2-latency.json');
  if (fromCache && !fs.existsSync(latPath)) throw new Error(`Missing Stage 2 latency cache: ${latPath}`);
  const cachedLat = fs.existsSync(latPath) ? JSON.parse(fs.readFileSync(latPath, 'utf8')) : null, latOut = {}, c4 = await ensureC4(bank, cfg), q4 = await ensureQ4(cases, bank, cfg);
  const withOv = (qs) => qs.map((q) => ({ ...q, ov: bank.map((c) => hasOverlap(c.lemmas, q.lemmas)) })), q3ByCase = cases.map((c) => withOv(draftQueries(c.cleanDraft, 'Q3'))), m = MODELS[0];
  const cTexts = { C2: bank.map((c) => cardText(c, 'C2')), C3: bank.map((c) => cardText(c, 'C3')), C4: bank.map((c) => c4.meanings.get(c.id) ?? '') }, needed = new Set();
  for (const cm of ['C2', 'C3', 'C4']) for (const t of cTexts[cm]) needed.add(m.pPref + t);
  for (const qs of [...q3ByCase, ...q4.queriesByCase]) for (const q of qs) needed.add(m.qPref + q.text);
  const mc = await ensureModelCache(m, needed, fromCache), getEntry = (t) => mc.entries[`${m.repo}|${mc.dtype}|${sha256(t)}`], vecCache = new Map();
  const getVec = (t) => { if (!vecCache.has(t)) { const b = Buffer.from(getEntry(t).b64, 'base64'); vecCache.set(t, new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4)); } return vecCache.get(t); };
  const arms = [];
  for (const baseArm of inputs) {
    const [, baseC, baseQ] = baseArm.split('/');
    for (const [variant, cm, qm] of [['Q4', baseC, 'Q4'], ['C4', 'C4', baseQ], ['Q4+C4', 'C4', 'Q4']]) {
      const arm = `${m.id}/${cm}/${qm}`, cVecs = cTexts[cm].map((t) => getVec(m.pPref + t)), qsList = qm === 'Q4' ? q4.queriesByCase : q3ByCase;
      const indexBuildMs = Number(cTexts[cm].reduce((s, t) => s + getEntry(m.pPref + t).ms, 0).toFixed(1)), ev = evaluateRankings(cases, cases.map((_, ci) => rankDense(bank, cVecs, qsList[ci], qsList[ci].map((q) => getVec(m.qPref + q.text)))));
      let lat = cachedLat?.[arm];
      if (!lat) {
        const s = [];
        for (let r = 0; r < 5; r++) for (let ci = 0; ci < cases.length; ci++) {
          const t0 = performance.now(), qs = qm === 'Q4' ? q4.rawIntents[ci].flatMap((it) => { const st = cases[ci].cleanDraft.indexOf(it.span); return st < 0 ? [] : [{ text: it.plainMeaning.trim(), start: st, end: st + it.span.length, lemmas: contentLemmas(it.span) }]; }) : draftQueries(cases[ci].cleanDraft, qm);
          rankDense(bank, cVecs, qs, qs.map((q) => getVec(m.qPref + q.text))); s.push(performance.now() - t0 + qs.reduce((acc, q) => acc + getEntry(m.qPref + q.text).ms, 0));
        }
        s.sort((a, b) => a - b); lat = { p50Ms: Number(s[124].toFixed(2)), p95Ms: Number(s[237].toFixed(2)), indexBuildMs };
      }
      latOut[arm] = lat;
      const row = { arm, baseArm, stage2Variant: variant, model: m.id, repo: m.repo, dtype: mc.dtype, modelMB: Number((mc.modelBytes / 1048576).toFixed(1)), cardMode: cm, queryMode: qm, status: 'ok', ...ev, ...lat, llmTokensTotal: (cm === 'C4' ? c4.tokens : 0) + (qm === 'Q4' ? q4.tokens : 0), llmTokensPerDraft: qm === 'Q4' ? q4.tokensPerDraft : 0, indexLlmTokens: cm === 'C4' ? c4.tokens : 0, llmMeanMs: qm === 'Q4' ? q4.llmMeanMs : 0, llmP95Ms: qm === 'Q4' ? q4.llmP95Ms : 0, failedResponses: (cm === 'C4' ? c4.failed : 0) + (qm === 'Q4' ? q4.failed : 0), repairedResponses: (cm === 'C4' ? c4.repaired : 0) + (qm === 'Q4' ? q4.repaired : 0), droppedSpans: qm === 'Q4' ? q4.droppedSpans : 0, unknownIds: 0, rw22Dropped: 0 };
      arms.push(row);
      console.log(`${row.arm} (base=${baseArm},${variant}) R@5=${row.R5} R@10=${row.R10} R@20=${row.R20} Trap@20=${row.Trap20} p95=${row.p95Ms}ms llmTok/draft=${row.llmTokensPerDraft} llmP95=${row.llmP95Ms}ms failed=${row.failedResponses} repaired=${row.repairedResponses} droppedSpans=${row.droppedSpans}`);
    }
  }
  const r1Row = await evaluateR1(cases, bank, cfg, cachedLat?.R1);
  latOut.R1 = { p50Ms: r1Row.p50Ms, p95Ms: r1Row.p95Ms, indexBuildMs: 0 }; arms.push(r1Row);
  console.log(`R1 R@5=${r1Row.R5} R@10=${r1Row.R10} R@20=${r1Row.R20} Trap@20=${r1Row.Trap20} p95=${r1Row.p95Ms}ms llmTok/draft=${r1Row.llmTokensPerDraft} llmP95=${r1Row.llmP95Ms}ms failed=${r1Row.failedResponses} repaired=${r1Row.repairedResponses} droppedSpans=${r1Row.droppedSpans} unknownIds=${r1Row.unknownIds} rw22Dropped=${r1Row.rw22Dropped}`);
  const s1VsOverall = await computeBootstrapAll(arms, stage1.arms, cases, bank, withOv);
  if (!cachedLat) fs.writeFileSync(latPath, JSON.stringify(latOut, null, 2) + '\n');
  fs.writeFileSync(path.join(RESULTS_DIR, 'stage2.json'), JSON.stringify({ llmModel: cfg.model, stage2Inputs: inputs, c4Summary: { tokens: c4.tokens, latencyMs: c4.latencyMs, failed: c4.failed, repaired: c4.repaired }, q4Summary: { tokens: q4.tokens, tokensPerDraft: q4.tokensPerDraft, llmMeanMs: q4.llmMeanMs, llmP95Ms: q4.llmP95Ms, failed: q4.failed, repaired: q4.repaired, droppedSpans: q4.droppedSpans }, arms, s1VsOverall }, null, 2) + '\n');
}

export async function runReport() {
  const s1 = JSON.parse(fs.readFileSync(path.join(RESULTS_DIR, 'stage1.json'), 'utf8'));
  const s2 = JSON.parse(fs.readFileSync(path.join(RESULTS_DIR, 'stage2.json'), 'utf8'));
  const lat1 = JSON.parse(fs.readFileSync(path.join(RESULTS_DIR, 'stage1-latency.json'), 'utf8'));
  const allRows = [...s1.arms.map((a) => ({ stage: 'Stage 1', baseArm: 'n/a', llmTokensPerDraft: 0, llmP95Ms: 0, failedResponses: 0, repairedResponses: 0, ...a, ...s2.s1VsOverall[a.arm] })), ...s2.arms.map((a) => ({ stage: a.arm === 'R1' ? 'Ref' : 'Stage 2', ...a }))];
  const llmTier = (a) => (a.arm === 'R1' ? 4 : (a.cardMode === 'C4' ? 1 : 0) + (a.queryMode === 'Q4' ? 2 : 0)), qOrd = { Q1: 1, Q2: 2, Q3: 3, Q4: 4, R1: 5 };
  const rule3Cmp = (a, b) => (llmTier(a) - llmTier(b)) || ((a.p95Ms <= 150 ? 0 : 1) - (b.p95Ms <= 150 ? 0 : 1)) || (a.modelMB - b.modelMB) || (qOrd[a.queryMode] - qOrd[b.queryMode]) || (a.Trap20 - b.Trap20) || (b.R20 - a.R20) || a.arm.localeCompare(b.arm);
  const uniq = [...new Map(allRows.filter((a) => a.status === 'ok').map((a) => [a.arm, a])).values()];
  const best = [...uniq].sort((a, b) => (b.R20 - a.R20) || rule3Cmp(a, b))[0];
  const eligible = uniq.filter((a) => a.R20 >= 0.75).sort((a, b) => (b.R20 - a.R20) || rule3Cmp(a, b));
  const tied = eligible.filter((a) => a.tiedWithBest).sort(rule3Cmp), [pick, runnerUp] = tied.length >= 2 ? tied : eligible;
  const cpu = lat1.cpu, fmtRow = (a) => `| ${a.stage} | ${a.arm} | ${a.baseArm} | ${a.dtype} | ${a.modelMB} | ${a.R5} | ${a.R10} | ${a.R20} | [${a.r20Ci95[0]}, ${a.r20Ci95[1]}] | [${a.diffFromBestCi95[0]}, ${a.diffFromBestCi95[1]}] | ${a.tiedWithBest ? 'yes' : 'no'} | ${a.Trap5} | ${a.Trap10} | ${a.Trap20} | ${a.MRR} | ${a.spanLocalizedHitRate} | ${a.aurocPosVsZero} | ${a.rwVis002R20} | ${a.r20ByKind.useful_expression} | ${a.r20ByKind.daily_word} | ${a.r20ByKind.glossary} | ${a.r20ByKind.ready_version} | ${a.indexBuildMs} | ${a.p95Ms} | ${a.llmTokensPerDraft} | ${a.llmP95Ms} | ${a.failedResponses}/${a.repairedResponses} |`;
  const md = [
    '# S-102: Phase 1 Search Spike Results (Stage 1 + Stage 2 + Reference)',
    `- **Runtime:** Node \`${cpu.node}\`, \`@huggingface/transformers@${s1.transformersVersion}\` | **CPU:** ${cpu.model} (${cpu.threads} threads, ${cpu.platform}) | **LLM:** \`${s2.llmModel}\` (temp \`0\`)`,
    `- **Best arm by R@20 (reference):** \`${best.arm}\` (R@20 = \`${best.R20}\`, 95% CI \`[${best.r20Ci95[0]}, ${best.r20Ci95[1]}]\`, local p95 = \`${best.p95Ms} ms\`; 2,000 paired bootstrap resamples, seed \`20261103\`)`,
    `- **Design §6 Rule 1 (Eligible, visible R@20 >= 0.75):** ${eligible.map((a) => `\`${a.arm}\` (\`${a.R20}\`)`).join(', ')}`,
    `- **Design §6 Rule 2 (Tied set, ΔBest 95% CI includes 0):** ${tied.map((a) => `\`${a.arm}\` (R@20 = \`${a.R20}\`, ΔBest CI \`[${a.diffFromBestCi95[0]}, ${a.diffFromBestCi95[1]}]\`)`).join(', ')}`,
    `- **Design §6 Rule 3 Outcome:** **Pick:** \`${pick.arm}\` (R@20 = \`${pick.R20}\`, TrapLeak@20 = \`${pick.Trap20}\`, local p95 = \`${pick.p95Ms} ms\`, LLM tok/draft = \`${pick.llmTokensPerDraft}\`) | **Runner-up:** \`${runnerUp.arm}\` (R@20 = \`${runnerUp.R20}\`, TrapLeak@20 = \`${runnerUp.Trap20}\`, local p95 = \`${runnerUp.p95Ms} ms\`, LLM tok/draft = \`${runnerUp.llmTokensPerDraft}\`)`,
    `- **RW-VIS-002 (RW-E2 real typed draft) R@20:** \`${pick.arm}\` = \`${pick.rwVis002R20}\`, \`${runnerUp.arm}\` = \`${runnerUp.rwVis002R20}\`, \`M1/C3/Q4\` = \`${s2.arms[0].rwVis002R20}\`, \`M1/C4/Q3\` = \`${s2.arms[1].rwVis002R20}\`, \`M1/C4/Q4\` = \`${s2.arms[2].rwVis002R20}\`, \`M1/C2/Q4\` = \`${s2.arms[3].rwVis002R20}\`, \`R1\` = \`${s2.arms[6].rwVis002R20}\``,
    `- **Stage 2 LLM diagnostics:** C4 index (\`1,066\` cards in \`22\` batches): \`${s2.c4Summary.tokens}\` total tokens, \`${s2.c4Summary.latencyMs} ms\`, failed=\`${s2.c4Summary.failed}\`, repaired=\`${s2.c4Summary.repaired}\` | Q4 (\`50\` drafts): \`${s2.q4Summary.tokensPerDraft}\` tok/draft, mean=\`${s2.q4Summary.llmMeanMs} ms\`, p95=\`${s2.q4Summary.llmP95Ms} ms\`, failed=\`${s2.q4Summary.failed}\`, repaired=\`${s2.q4Summary.repaired}\`, droppedSpans=\`${s2.q4Summary.droppedSpans}\` | R1 (\`50\` drafts): \`${s2.arms[6].llmTokensPerDraft}\` tok/draft, mean=\`${s2.arms[6].llmMeanMs} ms\`, p95=\`${s2.arms[6].llmP95Ms} ms\`, failed=\`${s2.arms[6].failedResponses}\`, repaired=\`${s2.arms[6].repairedResponses}\`, droppedSpans=\`${s2.arms[6].droppedSpans}\`, unknownIds=\`${s2.arms[6].unknownIds}\`, rw22Dropped=\`${s2.arms[6].rw22Dropped}\``,
    '| Stage | Arm | Base | dtype | MB | R@5 | R@10 | R@20 | 95% CI (R@20) | ΔBest 95% CI | Tied | Trap@5 | Trap@10 | Trap@20 | MRR | SpanLoc | AUROC | RW-002 | UE | DW | GL | RV | Build ms | Local p95 ms | LLM tok/draft | LLM p95 ms | Fail/Rep |',
    '|---|---|---|---|---:|---:|---:|---:|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|',
    ...allRows.map(fmtRow),
  ].join('\n') + '\n';
  fs.writeFileSync(FINAL_REPORT_PATH, md);
  console.log(`Wrote ${FINAL_REPORT_PATH} (rows=${allRows.length} pick=${pick.arm} runnerUp=${runnerUp.arm})`);
}

export async function runConfirm(args) {
  const ci = args.indexOf('--cases'), ai = args.indexOf('--arms'), fromCache = args.includes('--from-cache');
  if (ci < 0 || ai < 0 || !args[ci + 1] || !args[ai + 1]) throw new Error('Usage: confirm --cases <path> --arms <a1>,<a2>');
  const cases = JSON.parse(fs.readFileSync(args[ci + 1], 'utf8')), bank = loadBank(), armList = args[ai + 1].split(',').map((s) => s.trim()).filter(Boolean);
  for (const arm of armList) {
    if (arm === 'M1/C3/Q4-Syn' || /^P[1-4]$/.test(arm)) { await runConfirm2c(arm, cases, bank, fromCache); continue; }
    if (arm === 'B0') {
      const idx = buildBm25(bank), ev = evaluateRankings(cases, cases.map((c) => rankBm25(bank, idx, draftQueries(c.cleanDraft, 'Q2'))));
      console.log(`${arm} R@20=${ev.R20} TrapLeak@20=${ev.Trap20}`); continue;
    }
    if (arm === 'R1') {
      const r1 = await evaluateR1(cases, bank, loadLlmConfig(fromCache), { p50Ms: 0, p95Ms: 0, indexBuildMs: 0 });
      console.log(`${arm} R@20=${r1.R20} TrapLeak@20=${r1.Trap20}`); continue;
    }
    const [mId, cm, qm] = arm.split('/'), m = MODELS.find((x) => x.id === mId);
    if (!m) throw new Error(`Unknown arm: ${arm}`);
    const cTexts = cm === 'C4' ? (await ensureC4(bank, loadLlmConfig(fromCache))).meanings : null;
    const cardsStr = bank.map((c) => (cm === 'C4' ? (cTexts.get(c.id) ?? '') : cardText(c, cm)));
    const qsByCase = qm === 'Q4' ? (await ensureQ4(cases, bank, loadLlmConfig(fromCache))).queriesByCase : cases.map((c) => draftQueries(c.cleanDraft, qm));
    const needed = new Set(cardsStr.map((t) => m.pPref + t));
    for (const qs of qsByCase) for (const q of qs) needed.add(m.qPref + q.text);
    const mc = await ensureModelCache(m, needed, fromCache), getVec = (t) => { const b = Buffer.from(mc.entries[`${m.repo}|${mc.dtype}|${sha256(t)}`].b64, 'base64'); return new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4); };
    const cVecs = cardsStr.map((t) => getVec(m.pPref + t)), ev = evaluateRankings(cases, cases.map((_, i) => rankDense(bank, cVecs, qsByCase[i], qsByCase[i].map((q) => getVec(m.qPref + q.text)))));
    console.log(`${arm} R@20=${ev.R20} TrapLeak@20=${ev.Trap20}`);
  }
}
