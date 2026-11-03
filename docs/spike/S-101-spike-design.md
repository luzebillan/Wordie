# S-101: Phase 1 Search Spike Design

- **Status:** Accepted (owner answered §8 on 2026-11-04).
- **Feeds:** S-102a/S-102b (harness and runs), S-103 (retrieval ADR), G1.
- **Question the spike answers:** for a typed English draft, which local retrieval setup puts the right bank card into a short candidate list for Pass B (RW-22: match by meaning, not by shared words), and how fast does it run?

## 1. What retrieval has to do (scope)

Retrieval feeds Pass B. Pass B (an LLM call) decides which candidates actually fit. So retrieval is judged on **recall within a short list** (the right card gets into the list at all), not on precision. Precision is Pass B's job (RW-23) and gets measured in Phase 5/6.

Retrieval input is `cleanDraft`, as ADR-0006 §1 requires, so Pass A doesn't affect the numbers. The output for each draft is one ranked list of card IDs `L` (deduplicated, RW-22-filtered, at least 20 long).

## 2. Data the harness may use

| Input | Source | Rule |
|---|---|---|
| Card bank (1,066 cards) | Archive `wordie.sqlite` copied to a temp dir (ADR-0005) | Never committed. Results quote card **IDs only**, never card text. |
| Test cases | `eval/rewrite-visible.json` only | The hidden set is touched once, in §6 step 4, by the auditor. |
| RW-22 overlap | `content_lemmas()` in `scripts/generate_rewrite_eval.py` | Port it exactly, so the harness and the test set agree on what counts as "shared words". |
| Caches (embeddings, LLM responses) | `C:\Users\luzeb\Documents\wordie-spike-cache\` | Outside the repo, because they contain derived personal data. |

How each card kind is represented (the spike reads v2 `front`/`back`; MIG-3 maps these 1:1 onto v3's typed fields):

| Kind | `expr` (what gets inserted into the text) | `gloss` (what it means) |
|---|---|---|
| useful_expression | `front` | `back` (English definition) |
| daily_word | `back` (English candidates) | `front` (Chinese prompt; cross-lingual) |
| glossary | `termEn` (line 2 of `front`) | `defEn` (line 2 of `back`) |
| ready_version | `back` (English) | `front` (Chinese; cross-lingual) |

## 3. Arms

Three factors, plus two reference arms. Each arm name is `M/C/Q`.

**Models (M).** All must have ONNX weights that load in `@huggingface/transformers` (ADR-0003). Any model that fails to load is reported as unavailable. It is never swapped for another model.

| ID | Model | Why it's included |
|---|---|---|
| M1 | `Xenova/paraphrase-multilingual-MiniLM-L12-v2` | v2 baseline (384-d) |
| M2 | `Xenova/multilingual-e5-small` | small and multilingual, query/passage prefixes |
| M3 | `Xenova/multilingual-e5-base` | tests whether a larger model helps |
| M4 | `Xenova/bge-m3` (or the closest available ONNX export) | strong multilingual upper bound; probably too slow |

**Card text (C).** C1 = `expr` only. C2 = `gloss` only. C3 = `expr + " — " + gloss`. C4 = an LLM-written plain-English meaning for each card (generated once, cached; Stage 2 only).

**Draft queries (Q).** Q1 = the whole draft. Q2 = each sentence. Q3 = sliding token windows (4–10 tokens, stride 2) plus sentences. Q4 = LLM intent extraction, which returns `[{span, plainMeaning}]` and embeds `plainMeaning` (Stage 2 only).

**How the ranking is built (fixed, not tuned).**
- A card's score for a draft is its maximum cosine over that draft's queries.
- RW-22 filter: card *c* can't score from query *q* if `content_lemmas(expr_c) ∩ content_lemmas(text_q) ≠ ∅`.

**Reference arms (they set a floor and a ceiling; see §6 rule 3).**
- **B0, lexical.** BM25 over C3 with Q2. This is roughly what v2's FTS fallback did, and it's expected to do badly on RW-22.
- **R1, whole bank in one prompt.** One LLM call gets the draft plus the whole bank as `id: expr — gloss` lines and returns its top-20 IDs. This is a real option, not only a ceiling: Rewrite needs the LLM anyway, so the offline-first argument behind local embeddings (ADR-0003) is weaker for Rewrite specifically. The costs are tokens, which grow with the bank, and relay privacy. Tokens per draft are reported.

**Stages (to keep the comparisons manageable).**
1. **S-102a (local only).** The full M×{C1,C2,C3}×{Q1,Q2,Q3} grid (36 arms) plus B0. Embedding the bank is offline and cached, so this is cheap.
2. **S-102b (LLM-assisted).** Take the 2 best Stage-1 configurations by R@20, and for each run Q4, C4, and Q4+C4 (6 arms). Also run R1. LLM settings: temperature 0, model `gemini-3.8-flash`, every response cached; reruns read the cache, never re-call the LLM.

## 4. Metrics

| Metric | Definition | Target |
|---|---|---|
| **Recall@K** (K = 5, 10, 20) | Fraction of `acceptableEdits` in `positive_fit` + `real_regression` cases where an `acceptableCardIds` entry appears in `L[:K]` | ADR-0006: **R@20 ≥ 0.75** |
| **TrapLeakRate@K** | Fraction of (case, forbiddenId) pairs in `collision_trap` + RW-E1 cases where the forbidden ID appears in `L[:K]` | Report only. ADR-0006 sets no threshold; Pass B carries the 0% gate. |
| **p95 local latency** | Query-time local work per draft (chunking, query embedding, cosine, filter), warm model, 50 drafts × 5 repeats. Machine and CPU recorded. | ADR-0006: **≤ 150 ms** |
| Diagnostics (report only) | MRR; R@20 per `cardKind`; span-localized hit rate (whether the best-scoring query overlapped `targetSpan`); AUROC of top-1 score for positive vs `zero_fit` drafts (could support a later "no fit" shortcut); model size on disk; bank index build time; LLM tokens and latency per draft | none |

LLM latency is reported separately and doesn't count toward the 150 ms budget, which ADR-0006 defines as local CPU time.

**Statistical power (read before interpreting results).** The visible set has **31** acceptable edits, each with exactly one acceptable card. One edit is worth 3.2 recall points, and the 95% CI at R@20 ≈ 0.75 is about ±15 points. The spike can therefore only tell large differences apart. The rule in §6 is designed around this. All comparisons use a **paired bootstrap** over cases: 2,000 resamples, seed `20261103`.

**Known bias.** The positive `targetSpan`s were written as plain paraphrases of each card's meaning (ADR-0006 §3). That favors gloss-based card text (C2, C3, C4) over real drafts. RW-VIS-002 (RW-E2, a real typed draft) is reported on its own line, and a C2/C3 advantage counts as an upper estimate.

## 5. Determinism and evidence

- The harness has to be a single command that rebuilds `docs/spike/S-102-results.md` and `spike/results/*.json` from the caches, with identical output on rerun.
- Output contains card IDs and aggregate numbers only.
- Every arm that was run appears in the results, including failed or unavailable ones. Nothing is left out after the fact.

## 6. Decision rule for S-103 (fixed in advance)

1. **Eligible:** visible R@20 ≥ 0.75.
2. **Ties:** the best eligible arm by R@20 is the reference. Any eligible arm whose paired-bootstrap 95% CI for (best − arm) includes 0 counts as tied with it.
3. **Among tied arms, prefer:** no LLM over LLM, then R1 last; then smaller model; then fewer queries per draft (Q1 < Q2 < Q3); then lower TrapLeak@20. An arm with p95 > 150 ms is chosen only if no tied arm meets the budget, and the ADR then has to record the overrun.
4. **Hidden confirmation:** the auditor runs the pick and the runner-up once on the hidden set (`uses_holdout: true`, aggregate output only). The pick stands if its hidden R@20 ≥ 0.75 and is within 10 points of its visible R@20. Otherwise S-103 escalates to the owner.
5. **If nothing is eligible:** S-103 escalates with the measured options (R1, C4 expansion, or a governance change to the target). The target is never quietly lowered.

## 7. Out of scope for the spike

Production code, v3 schema, Pass B prompts, FTS5 tokenizer choice, and any change to `eval/**` or ADR-0006.

## 8. Owner decisions (2026-11-04)

1. **Harness runtime: Node.** The harness lives in `spike/` with its own `package.json` that pins exactly one dependency, `@huggingface/transformers`. It is isolated from the future app manifest. It measures the same runtime and ONNX files Phase 5 will ship, so the latency numbers and APIs carry over (W11). Model downloads from the Hugging Face hub are approved.
2. **Stage 2 LLM arms: approved.** They send the visible drafts and the full card bank text to the `bboluo.com` relay. The API key is read from env var `WORDIE_LLM_KEY` and never comes from the archive.
3. **Tie-breaking dev set: deferred.** If Stage 1 shows the top arms tied within the CI, the orchestrator raises it at S-103. That extra set would be about 200 paraphrase→card queries from non-target cards: roughly 6× the statistical power, with the same synthetic bias.
4. **Step split: approved.** S-102 becomes **S-102a** (harness + Stage 1) and **S-102b** (Stage 2 + final report).
