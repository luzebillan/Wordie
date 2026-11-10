# ADR-0007: Retrieval and embedding strategy

- **Status:** Accepted (revised in `S-103a` per Phase Gate `G1`)
- **Date:** 2026-11-10
- **Deciders:** Owner, Claude (Phase 1 spike `S-101`..`S-103`, revised at `G1` / `S-103a`)
- **Supersedes:** none (completes the open embedding/retrieval item in `ADR-0003` and refines candidate retrieval in `ADR-0002`)

## Context

- `ADR-0003` left open the local ONNX embedding model, the card text representation to embed (`phrase` vs. `gloss` vs. `phrase + gloss`), and how Rewrite retrieves candidate cards for Pass B (`ADR-0002`).
- Phase 1 (`S-101`, `S-102a`, `S-102b`, `S-102c`) evaluated 44 retrieval arms and 4 end-to-end Pass B architectures (`P1`–`P4`) against the 1,066-card bank and 50 visible Rewrite cases (`ADR-0006`):
  - **Local dense retrieval (`S-102a`, `spike/results/stage1.json`):** Embedding `C3` (`${expr} — ${gloss}` across all card kinds) outperformed expression-only `C1` across all four models. On `M1` (`Xenova/paraphrase-multilingual-MiniLM-L12-v2`, `dtype: 'q8'`, `129.1 MB`), `M1/C3/Q3` reached `R@20 = 0.8710` (`27/31`, `MRR = 0.6498`, `Trap@20 = 0`, `p95 = 237.89 ms`; `stage1.json → arms[8]`) compared to `M1/C1/Q3` at `R@20 = 0.5806` (`stage1.json → arms[2]`).
  - **LLM intent extraction (`S-102b`, `spike/results/stage2.json`):** Extracting replaceable intents `{span, plainMeaning}` (`Q4`) and embedding `plainMeaning` with `M1/C3` (`M1/C3/Q4`) achieved the highest Stage 2 retrieval score: `R@20 = 0.9032` (`28/31`, `MRR = 0.5308`, `Trap@20 = 0.1`, local `p95 = 42.42 ms`, `460` LLM tok/draft; `stage2.json → arms[0]`).
  - **End-to-end Pass B evaluation (`S-102c`, `spike/results/stage2c.json`):**
    - **`P2` (`M1/C3/Q4` top-20 → Pass B; `stage2c.json → arms[1]`):** Highest visible `CompositeScore = 96.13`, `Precision = 1.0000` (`25/25`), `VocabRecall = 0.8065` (`25/31`), `TrapViolationRate = 0`, `ZeroFitFPR = 0`, local `p95 = 42.42 ms`, `3,712.6` total LLM tok/draft.
    - **`P3` (`Q4-Syn` + hybrid `M1/C3` + `BM25` + synonym lemma match top-30 → Pass B; `stage2c.json → q4SynRetrieval`, `arms[2]`):** Retrieval reached `R@20 = 0.9355` (`29/31`) and `R@30 = 0.9677` (`30/31`) at local `p95 = 182.3 ms`; Pass B achieved `CompositeScore = 94.92`, `Precision = 0.9630` (`26/27`), `VocabRecall = 0.8387` (`26/31`), `TrapViolationRate = 0`, `ZeroFitFPR = 0`, `6,808.6` total LLM tok/draft.
    - **`P4` (Whole-bank 1,066 cards → Pass B; `stage2c.json → arms[3]`):** `CompositeScore = 94.92`, `Precision = 0.9630` (`26/27`), `VocabRecall = 0.8387` (`26/31`), `32,537.7` total LLM tok/draft (`~300k` tok/draft at 10,000 cards).
    - **`P1` (`M1/C3/Q3` top-20 → Pass B; `stage2c.json → arms[0]`):** `CompositeScore = 94.84`, `Precision = 1.0000` (`23/23`), `VocabRecall = 0.7419` (`23/31`), local `p95 = 237.89 ms`, `2,979.9` total LLM tok/draft.
  - **Hidden holdout confirmation (`S-103` / `G1`, `docs/gates/G1.md` §1 & §4.A):** On `rewrite-hidden.json`, retrieval held steady (`M1/C3/Q4-Syn R@20 = 0.9333`, `R@30 = 0.9667`, `TrapLeak@20 = 0.2`; `M1/C3/Q3 R@20 = 0.8667`, `TrapLeak@20 = 0.1`), and `P3` achieved `CompositeScore = 90.00` (`Precision = 1.0000` on `15/15`, `TrapViolationRate = 0`, `ZeroFitFPR = 0`), while `Pass B VocabRecall` dropped from `0.8387` (`26/31` visible) to `0.5000` (`15/30` hidden, right on the `ADR-0006` `>= 0.50` floor). This shows the primary quality bottleneck is **Pass B conservativeness** rather than candidate retrieval (`29/30` hidden target cards were retrieved into top-30, `15/30` used by Pass B).
  - **Phase Gate `G1` architectural alignment (`docs/gates/G1.md` §5):** While `P2` is the pre-registered rule-consistent choice (in-budget `42.42 ms` local latency, highest `CompositeScore = 96.13`, zero tuning weights), `Q4-Syn`'s `synonyms[]` field bridges idiomatic expressions when dense embeddings rank topical neighbors ahead of idiomatic substitutes (e.g., on `RW-VIS-012` card `#557` and `RW-VIS-021` card `#526`). By contrast, `P3`'s `BM25` channel and four hand-tuned fusion weights add unnecessary complexity and surface-word collision risk (`RW-22`). The owner ratified locking `synonyms[]` in the Pass A contract and combining `P2` dense search with exact synonym-lemma matching via a **weightless set union**.

| Metric | `M1/C3/Q3` (`P1` Vis / Hid) | `M1/C3/Q4` (`P2` Vis) | `M1/C3/Q4-Syn` (`P3` Vis / Hid) | Source |
|---|---|---|---|---|
| `Recall@20` | `0.8710` / `0.8667` | `0.9032` | `0.9355` / `0.9333` | `stage1.json → arms[8]`, `stage2.json → arms[0]`, `stage2c.json → q4SynRetrieval`, `G1.md` §4.A |
| `Recall@30` | `0.8710` / `0.8667` | `0.9032` | `0.9677` / `0.9667` | `stage2c.json → arms[0..2].retrieval`, `G1.md` §4.A |
| `TrapLeak@20` | `0.0000` / `0.1000` | `0.1000` | `0.1000` / `0.2000` | `stage1.json → arms[8]`, `stage2.json → arms[0]`, `stage2c.json → q4SynRetrieval`, `G1.md` §4.A |
| `Local p95 ms` | `237.89` / — | `42.42` | `182.30` / — | `stage1.json → arms[8]`, `stage2.json → arms[0]`, `stage2c.json → q4SynRetrieval` |
| `Pass B Precision` | `1.0000` (`23/23`) / — | `1.0000` (`25/25`) | `0.9630` (`26/27`) / `1.0000` (`15/15`) | `stage2c.json → arms[0..2].passB`, `G1.md` §4.A |
| `Pass B VocabRecall` | `0.7419` (`23/31`) / — | `0.8065` (`25/31`) | `0.8387` (`26/31`) / `0.5000` (`15/30`) | `stage2c.json → arms[0..2].passB`, `G1.md` §4.A |
| `TrapViolationRate` | `0.0000` / — | `0.0000` | `0.0000` / `0.0000` | `stage2c.json → arms[0..2].passB`, `G1.md` §4.A |
| `ZeroFitFPR` | `0.0000` / — | `0.0000` | `0.0000` / `0.0000` | `stage2c.json → arms[0..2].passB`, `G1.md` §4.A |
| `CompositeScore` | `94.84` / — | `96.13` | `94.92` / `90.00` | `stage2c.json → arms[0..2].passB`, `G1.md` §4.A |

## Decision

1. **Local embedding model (`BANK-2`, `NEW-3`, `LIB-4`, Rewrite):**
   - The app **must** use `Xenova/paraphrase-multilingual-MiniLM-L12-v2` (`M1`) via `@huggingface/transformers` with `dtype: 'q8'`, mean pooling, and L2 normalization (`384`-dimensional `Float32Array` stored as a `1,536`-byte BLOB in SQLite; `129.1 MB` model directory on disk per `stage1.json → arms[0].modelMB`).
   - No instruction prefix (`query:` or `passage:`) is used with `M1`.
   - Every card across **all four card kinds** (`useful_expression`, `daily_word`, `glossary`, `ready_version`) **must** be embedded using representation `C3`: `${expression} — ${meaning}` (`spike/lib/core.mjs:40`).
   - No LLM-generated card description (`C4`) is stored or required on card save (`NEW-2` remains instant and offline).
   - Live similarity search (`NEW-3`, `LIB-4`) **must** embed the user's query string with `M1` and compute in-memory cosine similarity against the `C3` card vectors.

2. **Rewrite Pass A + Intent/Synonym Extraction (1st LLM call of `ADR-0002`):**
   - To preserve the strict 2-LLM-call budget (`ADR-0002`), intent and synonym extraction **must** be piggybacked onto Pass A's structured JSON output (`callStructured`).
   - Pass A returns `{ corrections: CorrectionEdit[], intents: ReplaceableIntent[] }`, where each `ReplaceableIntent` has `{ span: string, plainMeaning: string, synonyms: string[] }` and `span` is verified by code to be an exact substring of the corrected draft (intents with non-substring spans are dropped).

3. **Local Two-Channel Set-Union Candidate Retrieval (`P2` Dense $\cup$ Synonym Lemma Match, zero tuning weights):**
   - Between Pass A and Pass B, the app retrieves up to $K_{\max} = 30$ candidate cards (`BM25` and weighted rank fusion are not used):
     1. **Any-overlap `RW-22` filter:** A card $c$ is eligible for an intent $i$ iff `contentLemmas(c.expression) ∩ contentLemmas(i.span) == ∅` (`spike/lib/core.mjs:39`).
     2. **Channel 1 — Dense meaning search (`P2`, top-20):** Embed each valid intent's `plainMeaning` with `M1`, score every card by its maximum cosine similarity across `RW-22`-eligible intents (`42.42 ms` local p95 on 50 visible drafts; `stage2.json → arms[0].p95Ms`), and take the **top-20** cards.
     3. **Channel 2 — Synonym content-lemma union (up to $K_{\max} = 30$ total):** Union the Channel 1 top-20 set with any additional card $c$ that is `RW-22`-eligible for an intent $i$ and shares at least one content lemma with $i$'s proposed synonyms (`contentLemmas(c.expression) ∩ contentLemmas(i.synonyms) != ∅`), ordered by Channel 1 dense cosine score and capped at **30 total candidates**.

4. **Declared Degraded Fallback (`GUARDRAILS.md` W2):**
   - If Pass A returns zero valid `intents` on a non-empty draft, the retrieval module **must** fall back to `M1/C3/Q3` (sentence queries plus 4-, 6-, 8-, and 10-word sliding windows with stride 2, matching `spike/lib/core.mjs:60-77`), take the top-20 candidates, and append `'intent_extraction_empty'` to the response's `degraded` array so the UI surfaces the degradation (`SYS-3`). Silent fallback is forbidden.

5. **Rewrite Pass B + Deterministic Validator (2nd LLM call of `ADR-0002`):**
   - Pass B receives the corrected draft and the candidate cards (`id`, `kind`, `expression`, `meaning`) and returns `{ edits: PolishEdit[] }`.
   - Before returning results to the renderer, deterministic app code **must** drop any edit that fails `SPEC.md` `RW-21` or `RW-22` (plus an explicit candidate-membership check):
     - `RW-21a`: `span` is a non-empty exact substring of the corrected draft, with no overlapping spans among accepted edits.
     - `RW-21b`: `replacement` is non-empty and `replacement.trim().toLowerCase() !== span.trim().toLowerCase()` (no-op rejection).
     - `RW-21c`: `cardId` is in the retrieved candidate set for this draft, and `contentLemmas(replacement) ∩ contentLemmas(card.expression) != ∅`.
     - `RW-22`: `contentLemmas(span) ∩ contentLemmas(card.expression) == ∅` (any-overlap exclusion).

## Consequences

- **Zero magic weights and `O(1)` prompt scaling:** Candidate retrieval has no hand-tuned fusion constants (`BM25` and weighted RRF are eliminated), runs in `~42 ms` locally (`stage2.json → arms[0].p95Ms`), and keeps Pass B prompt tokens bounded (`<= 30` candidates) as the bank grows to 10,000+ cards.
- **Offline guarantees preserved:** `NEW-2`, `NEW-3`, `LIB-4`, and `BANK-2` require zero LLM calls.
- **Primary Phase 5/6 optimization target identified:** Because hidden-set retrieval already reaches `93.3%–96.7%` while Pass B `VocabRecall` dropped from `0.8387` (visible) to `0.5000` (hidden), Phase 5/6 prompt engineering will focus on Pass B candidate presentation and recall without sacrificing `Precision >= 0.80` or `TrapViolationRate == 0`.

## Alternatives considered

- **Pure local sliding-window dense retrieval (`M1/C3/Q3`, `P1`):** Rejected as primary path because 4/6/8/10-word sliding windows exceed the `150 ms` local p95 target (`237.89 ms`; `stage1.json → arms[8].p95Ms`) and achieved lower Pass B `VocabRecall` (`0.7419` vs `0.8065` for `P2`; `stage2c.json → arms[0..1]`). Retained as the declared degraded fallback.
- **Weighted 3-way hybrid (`P3`, `M1/C3` + `BM25` + synonym bonus with hand-tuned RRF weights):** Rejected at Phase Gate `G1` (`docs/gates/G1.md` §5). Its four hand-tuned fusion weights (`stage2c.mjs:47-49`), `182.3 ms` local p95 (`stage2c.json → q4SynRetrieval.localP95Ms`), and `BM25` surface-word channel added complexity for +1 visible edit recalled and +1 false positive (`CompositeScore = 94.92` vs `96.13` for `P2`). Its valuable mechanism—`synonyms[]` lemma matching—is retained via the weightless Channel 2 union.
- **Other local ONNX models (`M2` `Xenova/multilingual-e5-small`, `M3` `Xenova/multilingual-e5-base`, `M4` `Xenova/bge-m3`):** Rejected (`stage1.json`). Best `R@20` per model on `C3/Q3`: `M2` reached `0.5161` (`254.31 ms`, `129.1 MB`; `arms[17]`), `M3` reached `0.7419` (`585.71 ms`, `282 MB`; `arms[26]`), and `M4` reached `0.7419` (`1,320.85 ms` on `Q3` / `42.21 ms` on `Q1`, `559.6 MB`; `arms[33..35]`), all below `M1/C3/Q3` (`0.8710`).
- **LLM-generated card descriptions (`C4`):** Rejected. `M1/C4/Q3` tied `M1/C3/Q3` at `R@20 = 0.8710` (`R@10 = 0.8387`, `253.8 ms`; `stage2.json → arms[1]`) and `M1/C4/Q4` dropped to `R@20 = 0.8065` (`stage2.json → arms[2]`), while requiring LLM calls on card creation (violating offline `NEW-2`).
- **Whole-bank in-context LLM retrieval/Pass B (`R1`, `P4`):** Rejected for production because prompt cost scales linearly with bank size (`30,083.5` tok/draft for `R1` in `stage2.json → arms[6]`; `32,537.7` tok/draft for `P4` in `stage2c.json → arms[3]`), which becomes prohibitive at 10,000 cards.
