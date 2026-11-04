import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export const ARCHIVE_DB = 'C:\\Users\\luzeb\\Documents\\wordie-archive-2026-10-27\\appdata-wordie\\wordie.sqlite';
export const CACHE_DIR = 'C:\\Users\\luzeb\\Documents\\wordie-spike-cache';
export const MODELS = [
  { id: 'M1', repo: 'Xenova/paraphrase-multilingual-MiniLM-L12-v2', pooling: 'mean', qPref: '', pPref: '' },
  { id: 'M2', repo: 'Xenova/multilingual-e5-small', pooling: 'mean', qPref: 'query: ', pPref: 'passage: ' },
  { id: 'M3', repo: 'Xenova/multilingual-e5-base', pooling: 'mean', qPref: 'query: ', pPref: 'passage: ' },
  { id: 'M4', repo: 'Xenova/bge-m3', pooling: 'cls', qPref: '', pPref: '' },
];
const TYPE_TO_KIND = { 'Useful Expressions': 'useful_expression', 'Daily Words': 'daily_word', Glossary: 'glossary', 'Ready Versions': 'ready_version' };
const STOP_WORDS = new Set('a an and are as at be by for from have in into is it of on one ones oneself or out over s sb so some sth that the their this through to under up very what when where with your around down away back more most much many well good long high full make take give keep turn come fall onto about another among across ahead'.split(' '));
const IRREGULAR = { grew: 'grow', grown: 'grow', held: 'hold', knives: 'knife', leaves: 'leaf', lost: 'lose', men: 'man', mice: 'mouse', paid: 'pay', put: 'put', ran: 'run', children: 'child', feet: 'foot', teeth: 'tooth', driven: 'drive' };

export function lemma(word) {
  const w = word.toLowerCase().replace(/^[.,?!:;"'()]+|[.,?!:;"'()]+$/g, '');
  if (Object.hasOwn(IRREGULAR, w)) return IRREGULAR[w];
  if (w.length > 5 && w.endsWith('ies')) return w.slice(0, -3) + 'y';
  if (w.length > 5 && w.endsWith('ing')) { const s = w.slice(0, -3); return s.length > 3 && s.at(-1) === s.at(-2) ? s.slice(0, -1) : s; }
  if (w.length > 4 && w.endsWith('ed')) { const s = w.slice(0, -2); return s.length > 3 && s.at(-1) === s.at(-2) ? s.slice(0, -1) : s; }
  if (w.length > 4 && w.endsWith('es') && !/(?:ses|xes|zes)$/.test(w)) return w.slice(0, -1);
  if (w.length > 3 && w.endsWith('s') && !/(?:ss|us|is)$/.test(w)) return w.slice(0, -1);
  return w;
}

export function contentLemmas(text) {
  const out = new Set();
  for (const [t] of text.toLowerCase().matchAll(/[a-z]+/g)) {
    const l = lemma(t);
    if (t.length >= 3 && !STOP_WORDS.has(t) && !STOP_WORDS.has(l)) out.add(l);
  }
  return out;
}

export const hasOverlap = (a, b) => { for (const x of a) if (b.has(x)) return true; return false; };
export const cardText = (c, m) => (m === 'C1' ? c.expr : m === 'C2' ? c.gloss : `${c.expr} — ${c.gloss}`);
export const sha256 = (t) => crypto.createHash('sha256').update(t, 'utf8').digest('hex');

export function loadBank() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wordie_s102a_'));
  try {
    const dbPath = path.join(tmp, 'wordie.sqlite');
    fs.copyFileSync(ARCHIVE_DB, dbPath);
    const db = new DatabaseSync(dbPath, { readOnly: true });
    const rows = db.prepare('SELECT id, type, front, back FROM cards ORDER BY id').all();
    db.close();
    return rows.map((r) => {
      const f = String(r.front), b = String(r.back);
      const expr = r.type === 'Useful Expressions' ? f : r.type === 'Glossary' ? f.split(/\r?\n/)[1] : b;
      const gloss = r.type === 'Useful Expressions' ? b : r.type === 'Glossary' ? b.split(/\r?\n/)[1] : f;
      return { id: Number(r.id), kind: TYPE_TO_KIND[r.type], expr, gloss, lemmas: contentLemmas(expr) };
    });
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

export function draftQueries(cleanDraft, qMode) {
  const d = cleanDraft.trim(), sents = [];
  if (qMode === 'Q1') return [{ text: d, start: 0, end: d.length, lemmas: contentLemmas(d) }];
  let from = 0;
  for (const raw of d.split(/(?<!\bMR)[.!?]+\s+/)) {
    const s = raw.trim();
    if (!s) continue;
    const start = d.indexOf(s, from);
    sents.push({ text: s, start, end: start + s.length, lemmas: contentLemmas(s) }); from = start + s.length;
  }
  if (qMode === 'Q2') return sents;
  const toks = Array.from(d.matchAll(/\S+/g)), wins = [];
  for (const w of [4, 6, 8, 10]) for (let i = 0; i + w <= toks.length; i += 2) {
    const text = toks.slice(i, i + w).map((t) => t[0]).join(' ');
    wins.push({ text, start: toks[i].index, end: toks[i + w - 1].index + toks[i + w - 1][0].length, lemmas: contentLemmas(text) });
  }
  return [...sents, ...wins];
}

export const mulberry32 = (seed) => {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
};
