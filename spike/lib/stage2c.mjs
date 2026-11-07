import fs from 'node:fs';
import path from 'node:path';
import { CACHE_DIR, MODELS, cardText, contentLemmas, draftQueries, hasOverlap, loadBank, sha256 } from './core.mjs';
import { buildBm25, ensureModelCache, evaluateRankings, rankBm25, rankDense } from '../run.mjs';
import { callLlmCached, ensureQ4, loadLlmConfig, mapPool } from './stage2.mjs';

const SPIKE_DIR = path.resolve(import.meta.dirname, '..'), ROOT = path.resolve(SPIKE_DIR, '..');
const VISIBLE_PATH = path.join(ROOT, 'eval', 'rewrite-visible.json'), RESULTS_DIR = path.join(SPIKE_DIR, 'results');
const REPORT_2C_PATH = path.join(ROOT, 'docs', 'spike', 'S-102c-results.md');

export async function ensureQ4Syn(cases, bank, cfg) {
  const resList = await mapPool(cases, 3, (c) => callLlmCached('Q4S', 'q4-syn.txt', `DRAFT:\n${c.cleanDraft}`, null, cfg));
  let failed = 0, repaired = 0, droppedSpans = 0, tokens = 0; const lats = [], rawIntents = [];
  const spansByCase = resList.map((r, ci) => {
    tokens += r.tokens; lats.push(r.latencyMs);
    if (!r.ok) { failed++; rawIntents.push([]); return []; }
    if (r.attempts > 1) repaired++;
    rawIntents.push(r.data.intents);
    const items = [], draft = cases[ci].cleanDraft;
    for (const it of r.data.intents) {
      const start = draft.indexOf(it.span);
      if (start < 0) { droppedSpans++; continue; }
      const lemmas = contentLemmas(it.span), synText = it.synonyms.map((s) => s.trim()).join('; '), pm = it.plainMeaning.trim();
      items.push({ span: it.span, start, end: start + it.span.length, lemmas, ov: bank.map((c) => hasOverlap(c.lemmas, lemmas)), denseTexts: [pm, synText, `${synText} — ${pm}`], bm25Text: `${it.synonyms.join(' ')} ${pm}`, synLemmas: contentLemmas(it.synonyms.join(' ')) });
    }
    return items;
  });
  if (failed / cases.length > 0.2) throw new Error(`ESCALATION: Q4-Syn failed ${failed}/${cases.length} calls`);
  lats.sort((a, b) => a - b); const p95Idx = Math.min(lats.length - 1, Math.floor(lats.length * 0.95));
  return { spansByCase, rawIntents, failed, repaired, droppedSpans, tokens, tokensPerDraft: Number((tokens / cases.length).toFixed(1)), llmMeanMs: Number((lats.reduce((a, b) => a + b, 0) / lats.length).toFixed(2)), llmP95Ms: Number(lats[p95Idx].toFixed(2)) };
}

export function rankQ4SynHybrid(bank, cVecs, bm25Idx, spanItems, getVec) {
  const denseQs = [], bm25Qs = [];
  for (const it of spanItems) {
    for (const dt of it.denseTexts) denseQs.push({ text: dt, start: it.start, end: it.end, lemmas: it.lemmas, ov: it.ov, synLemmas: it.synLemmas });
    bm25Qs.push({ text: it.bm25Text, start: it.start, end: it.end, lemmas: it.lemmas, ov: it.ov, synLemmas: it.synLemmas });
  }
  const dRanked = rankDense(bank, cVecs, denseQs, denseQs.map((q) => getVec(q.text))), bRanked = rankBm25(bank, bm25Idx, bm25Qs);
  const dRank = new Map(dRanked.map((x, i) => [x.id, { r: i + 1, s: x.score, q: x.bestQ }]));
  const bRank = new Map(bRanked.map((x, i) => [x.id, { r: i + 1, s: x.score, q: x.bestQ }]));
  const scored = [];
  for (const card of bank) {
    const d = dRank.get(card.id), b = bRank.get(card.id);
    if (!d && !b) continue;
    let synBonus = 0;
    for (const it of spanItems) if (!hasOverlap(card.lemmas, it.lemmas) && hasOverlap(card.lemmas, it.synLemmas)) { synBonus = 0.08; break; }
    const rrf = (d ? 1 / (20 + d.r) : 0) + (b && b.s > 0 ? 0.7 / (20 + b.r) : 0);
    const score = (d ? d.s : 0) + rrf * 4 + synBonus;
    scored.push({ id: card.id, score, bestQ: d?.q ?? b?.q });
  }
  return scored.sort((a, b) => b.score - a.score || a.id - b.id);
}

export function validateAndScorePassB(cases, bank, rawEditsByCase) {
  const byId = new Map(bank.map((c) => [c.id, c])), rejCounts = { rw21a: 0, rw21b: 0, rw21c: 0, rw22: 0, overlap: 0 };
  let rawTotal = 0, validTotal = 0, tp = 0, fp = 0, trapCasesViolated = 0, zeroFitCasesFp = 0, rw002Tp = 0, rw002Surfaced = 0;
  const hitSlots = new Set(), perCase = [];
  for (let ci = 0; ci < cases.length; ci++) {
    const c = cases[ci], rawList = rawEditsByCase[ci], valid = [], usedRanges = [];
    for (const ed of rawList) {
      rawTotal++;
      const sStart = ed.span.trim() ? c.cleanDraft.indexOf(ed.span) : -1;
      if (sStart < 0) { rejCounts.rw21a++; continue; }
      const sEnd = sStart + ed.span.length;
      if (!ed.replacement.trim() || ed.replacement.trim().toLowerCase() === ed.span.trim().toLowerCase()) { rejCounts.rw21b++; continue; }
      const card = byId.get(ed.cardId);
      if (!card || !hasOverlap(contentLemmas(ed.replacement), card.lemmas)) { rejCounts.rw21c++; continue; }
      if (hasOverlap(contentLemmas(ed.span), card.lemmas)) { rejCounts.rw22++; continue; }
      if (usedRanges.some(([a, b]) => sStart < b && a < sEnd)) { rejCounts.overlap++; continue; }
      usedRanges.push([sStart, sEnd]); validTotal++;
      valid.push({ ...ed, start: sStart, end: sEnd });
    }
    let caseTrapViol = false;
    for (const ed of valid) {
      if (c.forbiddenCardIds.includes(ed.cardId)) caseTrapViol = true;
      let matchedSlot = -1;
      for (let si = 0; si < c.acceptableEdits.length; si++) {
        const ae = c.acceptableEdits[si], tStart = c.cleanDraft.indexOf(ae.targetSpan), tEnd = tStart + ae.targetSpan.length;
        if (ae.acceptableCardIds.includes(ed.cardId) && ed.start < tEnd && tStart < ed.end) { matchedSlot = si; break; }
      }
      if (matchedSlot >= 0) { tp++; hitSlots.add(`${c.id}#${matchedSlot}`); if (c.id === 'RW-VIS-002') rw002Tp++; }
      else fp++;
      if (c.id === 'RW-VIS-002') rw002Surfaced++;
    }
    if ((c.category === 'collision_trap' || c.id === 'RW-VIS-001') && caseTrapViol) trapCasesViolated++;
    if (c.category === 'zero_fit' && valid.length > 0) zeroFitCasesFp++;
    perCase.push({ id: c.id, category: c.category, validEdits: valid.map((e) => ({ cardId: e.cardId, start: e.start, end: e.end })) });
  }
  const totalSlots = cases.reduce((s, c) => s + c.acceptableEdits.length, 0);
  const trapTotalCases = cases.filter((c) => c.category === 'collision_trap' || c.id === 'RW-VIS-001').length || 1;
  const zeroTotalCases = cases.filter((c) => c.category === 'zero_fit').length || 1;
  const precision = validTotal > 0 ? Number((tp / validTotal).toFixed(4)) : 1;
  const vocabRecall = Number((hitSlots.size / totalSlots).toFixed(4));
  const trapViolationRate = Number((trapCasesViolated / trapTotalCases).toFixed(4));
  const zeroFitFpr = Number((zeroFitCasesFp / zeroTotalCases).toFixed(4));
  const detValRate = 1, rawPassRate = rawTotal > 0 ? Number((validTotal / rawTotal).toFixed(4)) : 1;
  const compositeScore = trapViolationRate > 0 ? 0 : Number((100 * (0.5 * precision + 0.2 * vocabRecall + 0.15 * (1 - zeroFitFpr) + 0.15 * 1.0)).toFixed(2));
  return { rawTotal, validTotal, rawPassRate, rejected: rejCounts, tp, fp, matchedSlots: hitSlots.size, totalSlots, precision, vocabRecall, trapViolationRate, zeroFitFpr, detValRate, compositeScore, rwVis002Recall: Number((rw002Tp / 2).toFixed(4)), rwVis002Precision: rw002Surfaced > 0 ? Number((rw002Tp / rw002Surfaced).toFixed(4)) : 1, perCase };
}

function evalR30(cases, rankedByCase) {
  let r30 = 0, tot = 0;
  for (let ci = 0; ci < cases.length; ci++) for (const ed of cases[ci].acceptableEdits) {
    tot++;
    const idx = rankedByCase[ci].findIndex((x) => ed.acceptableCardIds.includes(x.id));
    if (idx >= 0 && idx < 30) r30++;
  }
  return Number((r30 / tot).toFixed(4));
}

async function runPassBArm(armId, desc, cases, bank, rankedByCase, topK, preLlm, localP95Ms, cfg) {
  const byId = new Map(bank.map((c) => [c.id, c])), bankLines = armId === 'P4' ? bank.map((c) => `${c.id}: ${cardText(c, 'C3').replace(/\s+/g, ' ')}`).join('\n') : '';
  const resList = await mapPool(cases, 3, (c, ci) => {
    if (armId === 'P4') return callLlmCached('PASSB', 'p4-whole-bank.txt', `CARD BANK:\n${bankLines}\n\nDRAFT:\n${c.cleanDraft}`, null, cfg);
    const cands = rankedByCase[ci].slice(0, topK).map((x) => byId.get(x.id)).map((cd) => `${cd.id} | ${cd.kind} | ${cd.expr.replace(/\s+/g, ' ')} | ${cd.gloss.replace(/\s+/g, ' ')}`).join('\n');
    return callLlmCached('PASSB', 'pass-b.txt', `CANDIDATE CARDS:\n${cands}\n\nDRAFT:\n${c.cleanDraft}`, null, cfg);
  });
  let failed = 0, repaired = 0, tokens = 0; const lats = [];
  const rawEdits = resList.map((r) => {
    tokens += r.tokens; lats.push(r.latencyMs);
    if (!r.ok) { failed++; return []; }
    if (r.attempts > 1) repaired++;
    return r.data.edits;
  });
  if (failed / cases.length > 0.2) throw new Error(`ESCALATION: ${armId} failed ${failed}/${cases.length} calls`);
  lats.sort((a, b) => a - b); const p95Idx = Math.min(lats.length - 1, Math.floor(lats.length * 0.95));
  const retEv = rankedByCase ? { ...evaluateRankings(cases, rankedByCase), R30: evalR30(cases, rankedByCase) } : { R5: null, R10: null, R20: null, R30: null, Trap20: null, MRR: null };
  delete retEv.editOutcomes;
  const pb = validateAndScorePassB(cases, bank, rawEdits);
  const totTokPerDraft = Number(((preLlm.tokens + tokens) / cases.length).toFixed(1));
  const totLlmP95 = Number((preLlm.llmP95Ms + lats[p95Idx]).toFixed(2));
  const row = { arm: armId, description: desc, topK: armId === 'P4' ? bank.length : topK, retrieval: retEv, passB: pb, localP95Ms, preLlmTokensPerDraft: preLlm.tokensPerDraft, passBLlmTokensPerDraft: Number((tokens / cases.length).toFixed(1)), totalLlmTokensPerDraft: totTokPerDraft, passBLlmP95Ms: Number(lats[p95Idx].toFixed(2)), totalLlmP95Ms: totLlmP95, failedResponses: preLlm.failed + failed, repairedResponses: preLlm.repaired + repaired };
  console.log(`${armId} (${desc}) Ret[R@20=${retEv.R20 ?? 'all'} R@30=${retEv.R30 ?? 'all'}] PassB[Prec=${pb.precision} (${pb.tp}/${pb.validTotal}) VocabRec=${pb.vocabRecall} (${pb.matchedSlots}/${pb.totalSlots}) TrapViol=${pb.trapViolationRate} ZeroFPR=${pb.zeroFitFpr} DetVal=${pb.detValRate} Score=${pb.compositeScore}] RW002[Rec=${pb.rwVis002Recall} Prec=${pb.rwVis002Precision}] tok/draft=${totTokPerDraft} llmP95=${totLlmP95}ms locP95=${localP95Ms}ms`);
  return row;
}

export async function runStage2c(fromCache) {
  const cfg = loadLlmConfig(fromCache), bank = loadBank(), cases = JSON.parse(fs.readFileSync(VISIBLE_PATH, 'utf8'));
  const s1 = JSON.parse(fs.readFileSync(path.join(RESULTS_DIR, 'stage1.json'), 'utf8')), s2 = JSON.parse(fs.readFileSync(path.join(RESULTS_DIR, 'stage2.json'), 'utf8'));
  const latPath = path.join(CACHE_DIR, 'stage2c-latency.json');
  if (fromCache && !fs.existsSync(latPath)) throw new Error(`Missing Stage 2c latency cache: ${latPath}`);
  const cachedLat = fs.existsSync(latPath) ? JSON.parse(fs.readFileSync(latPath, 'utf8')) : null;
  const q4 = await ensureQ4(cases, bank, cfg), q4Syn = await ensureQ4Syn(cases, bank, cfg);
  const withOv = (qs) => qs.map((q) => ({ ...q, ov: bank.map((c) => hasOverlap(c.lemmas, q.lemmas)) }));
  const q3ByCase = cases.map((c) => withOv(draftQueries(c.cleanDraft, 'Q3'))), m = MODELS[0], c3Texts = bank.map((c) => cardText(c, 'C3'));
  const needed = new Set(c3Texts.map((t) => m.pPref + t));
  for (const qs of [...q3ByCase, ...q4.queriesByCase]) for (const q of qs) needed.add(m.qPref + q.text);
  for (const spList of q4Syn.spansByCase) for (const sp of spList) for (const dt of sp.denseTexts) needed.add(m.qPref + dt);
  const mc = await ensureModelCache(m, needed, fromCache), getEntry = (t) => mc.entries[`${m.repo}|${mc.dtype}|${sha256(t)}`], vecCache = new Map();
  const getVec = (t) => { if (!vecCache.has(t)) { const b = Buffer.from(getEntry(t).b64, 'base64'); vecCache.set(t, new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4)); } return vecCache.get(t); };
  const cVecs = c3Texts.map((t) => getVec(m.pPref + t)), bm25Idx = buildBm25(bank);
  const rP1 = cases.map((_, ci) => rankDense(bank, cVecs, q3ByCase[ci], q3ByCase[ci].map((q) => getVec(q.text))));
  const rP2 = cases.map((_, ci) => rankDense(bank, cVecs, q4.queriesByCase[ci], q4.queriesByCase[ci].map((q) => getVec(q.text))));
  const rP3 = cases.map((_, ci) => rankQ4SynHybrid(bank, cVecs, bm25Idx, q4Syn.spansByCase[ci], getVec));
  let p3LocP95 = cachedLat?.p3LocalP95Ms;
  if (p3LocP95 === undefined) {
    const s = [];
    for (let r = 0; r < 5; r++) for (let ci = 0; ci < cases.length; ci++) {
      const t0 = performance.now(), spItems = q4Syn.spansByCase[ci];
      rankQ4SynHybrid(bank, cVecs, bm25Idx, spItems, getVec);
      let embMs = 0; for (const sp of spItems) for (const dt of sp.denseTexts) embMs += getEntry(dt).ms;
      s.push(performance.now() - t0 + embMs);
    }
    s.sort((a, b) => a - b); p3LocP95 = Number(s[237].toFixed(2));
  }
  const q4SynRet = { ...evaluateRankings(cases, rP3), R30: evalR30(cases, rP3), localP95Ms: p3LocP95, llmTokensPerDraft: q4Syn.tokensPerDraft, llmP95Ms: q4Syn.llmP95Ms, failed: q4Syn.failed, repaired: q4Syn.repaired, droppedSpans: q4Syn.droppedSpans };
  delete q4SynRet.editOutcomes;
  console.log(`M1/C3/Q4-Syn (Hybrid) R@5=${q4SynRet.R5} R@10=${q4SynRet.R10} R@20=${q4SynRet.R20} R@30=${q4SynRet.R30} Trap@20=${q4SynRet.Trap20} MRR=${q4SynRet.MRR} p95=${p3LocP95}ms llmTok/draft=${q4Syn.tokensPerDraft} llmP95=${q4Syn.llmP95Ms}ms`);
  const p1LocP95 = s1.arms.find((a) => a.arm === 'M1/C3/Q3').p95Ms, p2LocP95 = s2.arms.find((a) => a.arm === 'M1/C3/Q4').p95Ms;
  const zeroPre = { tokens: 0, tokensPerDraft: 0, llmP95Ms: 0, failed: 0, repaired: 0 };
  const p1 = await runPassBArm('P1', 'M1/C3/Q3 (top-20) -> Pass B', cases, bank, rP1, 20, zeroPre, p1LocP95, cfg);
  const p2 = await runPassBArm('P2', 'M1/C3/Q4 (top-20) -> Pass B', cases, bank, rP2, 20, q4, p2LocP95, cfg);
  const p3 = await runPassBArm('P3', 'Q4-Syn + Hybrid M1/C3+BM25 (top-30) -> Pass B', cases, bank, rP3, 30, q4Syn, p3LocP95, cfg);
  const p4 = await runPassBArm('P4', 'Whole-Bank Direct Pass B (1,066 cards)', cases, bank, null, bank.length, zeroPre, 0.02, cfg);
  if (!cachedLat) fs.writeFileSync(latPath, JSON.stringify({ p3LocalP95Ms: p3LocP95 }, null, 2) + '\n');
  const out = { llmModel: cfg.model, q4SynRetrieval: q4SynRet, arms: [p1, p2, p3, p4] };
  fs.writeFileSync(path.join(RESULTS_DIR, 'stage2c.json'), JSON.stringify(out, null, 2) + '\n');
  writeStage2cReport(out);
}

export async function runConfirm2c(arm, cases, bank, fromCache) {
  const cfg = loadLlmConfig(fromCache), m = MODELS[0], c3Texts = bank.map((c) => cardText(c, 'C3')), bm25Idx = buildBm25(bank);
  const q4Syn = arm === 'M1/C3/Q4-Syn' || arm === 'P3' ? await ensureQ4Syn(cases, bank, cfg) : null;
  const q4 = arm === 'P2' ? await ensureQ4(cases, bank, cfg) : null;
  const q3ByCase = arm === 'P1' ? cases.map((c) => draftQueries(c.cleanDraft, 'Q3')) : null;
  const needed = new Set(c3Texts);
  if (q3ByCase) for (const qs of q3ByCase) for (const q of qs) needed.add(q.text);
  if (q4) for (const qs of q4.queriesByCase) for (const q of qs) needed.add(q.text);
  if (q4Syn) for (const spList of q4Syn.spansByCase) for (const sp of spList) for (const dt of sp.denseTexts) needed.add(dt);
  const mc = arm === 'P4' ? null : await ensureModelCache(m, needed, fromCache);
  const getVec = (t) => { const b = Buffer.from(mc.entries[`${m.repo}|${mc.dtype}|${sha256(t)}`].b64, 'base64'); return new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4); };
  const cVecs = mc ? c3Texts.map((t) => getVec(t)) : null;
  if (arm === 'M1/C3/Q4-Syn') {
    const r = cases.map((_, ci) => rankQ4SynHybrid(bank, cVecs, bm25Idx, q4Syn.spansByCase[ci], getVec)), ev = evaluateRankings(cases, r);
    console.log(`${arm} R@20=${ev.R20} R@30=${evalR30(cases, r)} TrapLeak@20=${ev.Trap20}`); return;
  }
  const zeroPre = { tokens: 0, tokensPerDraft: 0, llmP95Ms: 0, failed: 0, repaired: 0 };
  if (arm === 'P1') await runPassBArm('P1', 'M1/C3/Q3->PassB', cases, bank, cases.map((_, i) => rankDense(bank, cVecs, q3ByCase[i], q3ByCase[i].map((q) => getVec(q.text)))), 20, zeroPre, 0, cfg);
  else if (arm === 'P2') await runPassBArm('P2', 'M1/C3/Q4->PassB', cases, bank, cases.map((_, i) => rankDense(bank, cVecs, q4.queriesByCase[i], q4.queriesByCase[i].map((q) => getVec(q.text)))), 20, q4, 0, cfg);
  else if (arm === 'P3') await runPassBArm('P3', 'Q4-Syn->PassB', cases, bank, cases.map((_, i) => rankQ4SynHybrid(bank, cVecs, bm25Idx, q4Syn.spansByCase[i], getVec)), 30, q4Syn, 0, cfg);
  else if (arm === 'P4') await runPassBArm('P4', 'Whole-Bank->PassB', cases, bank, null, bank.length, zeroPre, 0, cfg);
}

function writeStage2cReport(out) {
  const q = out.q4SynRetrieval;
  const fmtA = (a) => {
    const r = a.retrieval, p = a.passB, rej = p.rejected;
    return `| ${a.arm} | ${a.description} | ${r.R20 ?? 'all'} | ${r.R30 ?? 'all'} | ${p.precision} (${p.tp}/${p.validTotal}) | ${p.vocabRecall} (${p.matchedSlots}/${p.totalSlots}) | ${p.trapViolationRate} | ${p.zeroFitFpr} | ${p.detValRate} (${p.rawPassRate}) | **${p.compositeScore}** | ${p.rwVis002Recall} / ${p.rwVis002Precision} | ${rej.rw21a}/${rej.rw21b}/${rej.rw21c}/${rej.rw22}/${rej.overlap} | ${a.localP95Ms} | ${a.totalLlmTokensPerDraft} | ${a.totalLlmP95Ms} | ${a.failedResponses}/${a.repairedResponses} |`;
  };
  const md = [
    '# S-102c: End-to-End Pass B Rewrite Evaluation (Visible Set, 50 Cases)',
    `- **LLM:** \`${out.llmModel}\` (temp \`0\`) | **Input:** \`cleanDraft\` (\`CorrectionRecall = 1.0\`) | **Deterministic Validator:** \`RW-21a..c\` + \`RW-22\` + non-overlapping spans`,
    `- **Q4-Syn + Hybrid Retrieval (\`M1/C3\` + \`BM25\` RRF + synonym lemma match):** \`R@5 = ${q.R5}\`, \`R@10 = ${q.R10}\`, \`R@20 = ${q.R20}\`, \`R@30 = ${q.R30}\`, \`TrapLeak@20 = ${q.Trap20}\`, \`MRR = ${q.MRR}\`, \`RW-VIS-002 R@20 = ${q.rwVis002R20}\`, local \`p95 = ${q.localP95Ms} ms\`, LLM \`${q.llmTokensPerDraft} tok/draft\` (LLM \`p95 = ${q.llmP95Ms} ms\`, droppedSpans=\`${q.droppedSpans}\`)`,
    `- **ADR-0006 §4 Targets:** \`Precision >= 0.80\`, \`VocabularyRecall >= 0.50\`, \`TrapViolationRate == 0\`, \`ZeroFitFPR <= 0.15\`, \`DeterministicValidationRate == 1.0\`, \`CompositeScore >= 75.0\``,
    '| Arm | Architecture | Ret R@20 | Ret R@30 | Precision (TP/Valid) | VocabRecall (Hits/31) | TrapViolRate | ZeroFitFPR | DetValRate (RawPass) | CompositeScore | RW-002 Rec/Prec | Rej (21a/21b/21c/22/ov) | Local p95 ms | Total LLM tok/draft | Total LLM p95 ms | Fail/Rep |',
    '|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---|---:|---:|---:|---:|---:|',
    ...out.arms.map(fmtA),
  ].join('\n') + '\n';
  fs.writeFileSync(REPORT_2C_PATH, md);
  console.log(`Wrote ${REPORT_2C_PATH}`);
}
