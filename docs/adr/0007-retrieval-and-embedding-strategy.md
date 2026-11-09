# ADR-0007: Retrieval and embedding strategy

- **Status:** Accepted
- **Date:** 2026-11-09
- **Deciders:** Owner, Claude (Phase 1 spike `S-101`..`S-103`)
- **Supersedes:** none (completes the open embedding/retrieval item in `ADR-0003` and refines candidate retrieval in `ADR-0002`)

## Context

- `ADR-0003` left open the local ONNX embedding model, the card text representation to embed (`phrase` vs. `gloss` vs. `phrase + gloss`), and how Rewrite retrieves candidate cards for Pass B (`ADR-0002`).
- In v2 (`legacy/v2`), Rewrite embedded only the raw English expression (`C1`) with `Xenova/paraphrase-multilingual-MiniLM-L12-v2` and queried it with 5-word sliding windows, yielding low recall and unstable candidate quality.
- Phase 1 (`S-101`, `S-102a`, `S-102b`, `S-102c`) evaluated 44 retrieval arms and 4 end-to-end Pass B architectures (`P1`–`P4`) against the 1,066-card bank and 50 visible Rewrite cases (`ADR-0006`):
  - **Local dense retrieval (`S-102a`):** Embedding `C3` (`{expression} — {meaning}` for `en`, `{expression}` for `zh`) raised `Recall@20` by +16 to +29 percentage points over expression-only `C1` across all four models. `M1` (`Xenova/paraphrase-multilingual-MiniLM-L12-v2`, `q8`, 384 dims) tied `M3` (`bge-m3`, 1024 dims) on `C3/Q3` (`R@20 = 0.8710`) while running 10x faster (`237.9 ms` unbatched / `181.9 ms` batched vs. `2,469.9 ms`).
  - **Synonymy vs. topical relevance (`S-102b`/`S-102c`):** Inspection of per-case rankings confirmed that local dense cosine similarity measures topical co-occurrence rather than substitutable synonymy (e.g., on `RW-VIS-012`, card `#557` *"rack one's brain"* ranked `#109` behind engineering stress terms *"brittle"* and *"Tensile strength"*; on `RW-VIS-021`, card `#526` *"aftershave / 须后水"* ranked `#179` behind general grooming terms).
  - **Scaling constraint:** The owner's vocabulary bank will scale to ~10,000 cards (~300k tokens per bank), ruling out whole-bank prompt stuffing (`R1`/`P4`, `32.5k` tokens/draft at 1,066 cards → `~300k` tokens/draft at 10,000 cards) as the production architecture.
  - **Hybrid synonym-intent retrieval (`S-102c`):** Asking the LLM to propose `{span, plainMeaning, synonyms: string[]}` (`Q4-Syn`) and combining `M1/C3` dense search, SQLite FTS5 (`BM25`) lexical search, and synonym content-lemma matching via Reciprocal Rank Fusion (`RRF`, `k = 60`) raised retrieval to `R@20 = 0.9355` (`29/31`) and `R@30 = 0.9677` (`30/31`) on the visible set, matching whole-bank `P4` end-to-end after Pass B (`VocabRecall = 0.8387`, `Precision = 0.9630`, `TrapViol = 0`, `ZeroFPR = 0`) with `O(1)` prompt tokens regardless of bank size.
  - **Hidden holdout confirmation (`S-103`):** Running `node spike/run.mjs confirm` on `rewrite-hidden.json` confirmed zero overfitting:

| Metric | `M1/C3/Q3` (Vis / Hid) | `M1/C3/Q4-Syn` (Vis / Hid) | `P3` (`Q4-Syn` top-30 → Pass B, Vis / Hid) |
|---|---|---|---|
| `Recall@20` | `0.8710` / `0.8667` | `0.9355` / `0.9333` | `0.9355` / `0.9333` |
| `Recall@30` | `0.8710` / `0.8667` | `0.9677` / `0.9667` | `0.9677` / `0.9667` |
| `TrapLeak@20` | `0.2000` / `0.1000` | `0.1000` / `0.2000` | `0.1000` / `0.2000` |
| `Pass B Precision` | — | — | `0.9630` / `1.0000` (`15/15`) |
| `Pass B VocabRecall` | — | — | `0.8387` / `0.5000` (`15/30`) |
| `TrapViolationRate` | — | — | `0.0000` / `0.0000` |
| `ZeroSuggestionFPR` | — | — | `0.0000` / `0.0000` |
| `DeterministicValidator` | — | — | `1.0000` / `1.0000` |
| `CompositeScore` | — | — | `94.92` / `90.00` |

## Decision

1. **Local embedding model (`BANK-2`, `NEW-3`, `LIB-4`, Rewrite):**
   - The app **must** use `Xenova/paraphrase-multilingual-MiniLM-L12-v2` via `@huggingface/transformers` with `dtype: 'q8'`, mean pooling, and L2 normalization (`384`-dimensional `Float32Array` stored as a `1,536`-byte BLOB in SQLite).
   - No instruction prefix (`query:` or `passage:`) is used with `M1`.
   - Every card **must** be embedded using representation `C3`:
     - English cards (`language = 'en'`): `${expression} — ${meaning}` (when `meaning` is non-empty; otherwise `${expression}`).
     - Chinese cards (`language = 'zh'`): `${expression}`.
   - No LLM-generated card description (`C4`) is stored or required on card save (`NEW-2` remains instant and offline).
   - Live similarity search (`NEW-3`, `LIB-4`) **must** embed the user's input string with `M1` and compute in-memory cosine similarity against the `C3` card vectors.

2. **Rewrite Pass A + Intent/Synonym Extraction (1st LLM call of `ADR-0002`):**
   - To preserve the strict 2-LLM-call budget (`ADR-0002`), `Q4-Syn` intent extraction **must** be piggybacked onto Pass A's structured JSON output (`callStructured`).
   - Pass A returns `{ corrections: CorrectionEdit[], intents: ReplaceableIntent[] }`, where each `ReplaceableIntent` has `{ span: string, plainMeaning: string, synonyms: string[] }` (`3`–`5` natural English expressions or idioms per replaceable span) and `span` is verified to be an exact substring of the draft.

3. **Local Hybrid Candidate Retrieval (`Q4-Syn` → top-30):**
   - Between Pass A and Pass B, the app **must** rank the card bank locally using:
     1. **Dense score (`M1/C3`):** Batch-embed all intent queries (`plainMeaning` and `synonyms.join(', ')`) in a single `M1` forward pass (`< 50 ms` for 5–8 intents) and take the max cosine similarity per card across intents whose `span` does not share content lemmas with the card (`RW-22`).
     2. **Lexical score (`BM25`):** Query SQLite FTS5 (`BM25`) over `C3` using the combined intent terms (`plainMeaning` + `synonyms`).
     3. **Reciprocal Rank Fusion + Synonym Lemma Bonus:** Fuse the dense rank $r_{\text{dense}}(c)$ and lexical rank $r_{\text{bm25}}(c)$ with $k = 60$:
        $$\text{score}(c) = \frac{1}{60 + r_{\text{dense}}(c)} + \frac{1}{60 + r_{\text{bm25}}(c)} + \mathbb{I}[\text{contentLemmas}(c) \cap \text{synonymLemmas} \neq \emptyset]$$
     4. **Already-used exclusion (`RW-22`):** Any card whose content lemmas are a non-empty subset of the matched span's content lemmas (or the full draft's content lemmas when all spans overlap) **must** be excluded before taking the **top-30** candidates (`K = 30`).

4. **Declared Degraded Fallback (`GUARDRAILS.md` W2):**
   - If Pass A returns zero valid `intents` on a non-empty draft, the retrieval module **must** fall back to batched sentence + 6-word sliding-window dense queries (`M1/C3/Q3`), take the top-30 candidates, and append `'intent_extraction_empty'` to the response's `degraded` array so the UI surfaces the degradation (`SYS-3`). Silent fallback is forbidden.

5. **Rewrite Pass B + Deterministic Validator (2nd LLM call of `ADR-0002`):**
   - Pass B receives the user draft, the extracted intents, and the top-30 candidate cards (`id`, `expression`, `meaning`) and returns `{ edits: PolishEdit[] }`.
   - Before returning results to the renderer, deterministic app code **must** drop any edit that fails `RW-21a` (exact non-overlapping substring), `RW-21b` (`cardId` in top-30 candidate set), `RW-21c` (`replacement` contains at least one content lemma of the cited card), or `RW-22` (card not already present in the replaced span).

## Consequences

- **Constant-cost scaling to 10,000+ cards:** At 10,000 cards, `384`-d `Float32` embeddings occupy `15.4 MB` in memory and brute-force cosine + FTS5 fusion completes in `< 50 ms`, while Pass B prompt tokens stay fixed at top-30 candidates (`~2.5k–6.8k` total tokens/draft).
- **Offline guarantees preserved:** `NEW-2`, `NEW-3`, `LIB-4`, and `BANK-2` require zero LLM calls; `M1` is bundled once (`~118 MB` ONNX `q8`).
- **Known limitation (parked per owner direction, 2026-11-09):** Candidate recall on idiomatic expressions still depends on `Q4-Syn` proposing a close synonym or literal gloss that bridges to `C3`. On the hidden holdout set, `M1/C3/Q4-Syn` achieved `R@30 = 0.9667`, while `Pass B` remained conservative (`Precision = 1.0000`, `VocabRecall = 0.5000`, `CompositeScore = 90.00`). Prompt tuning of Pass B aggressiveness can be revisited without changing the storage or retrieval architecture.

## Alternatives considered

- **Pure local sliding-window dense retrieval (`M1/C3/Q3`, `P1`):** Rejected as the primary path because local cosine similarity measures topical relevance rather than substitutable synonymy (`R@20 = 0.8710`, `P1 VocabRecall = 0.7419`), and 60–194 sliding windows per draft exceed the `150 ms` local latency budget (`237.9 ms` unbatched, `181.9 ms` batched). Retained only as the declared degraded fallback.
- **Bigger local embedding models (`M2` `multilingual-e5-small`, `M3` `bge-m3`, `M4` `snowflake-arctic-embed-m-v2.0`):** Rejected. `M2` underperformed `M1` (`R@20 = 0.8065`); `M4` dropped to `R@20 = 0.4516` on cross-lingual cards; `M3` tied `M1` on `C3/Q3` (`0.8710`) at `569 MB` disk and `2,469.9 ms` p95 latency (`16x` over the `150 ms` cap).
- **LLM-generated card descriptions on card save (`C4`):** Rejected. `M1/C4/Q3` (`R@20 = 0.8387`) underperformed zero-LLM `M1/C3/Q3` (`0.8710`) while violating offline-first card creation (`NEW-2`).
- **Whole-bank in-context LLM retrieval/Pass B (`R1`, `P4`):** Rejected for production because sending 10,000 cards (`~300k` tokens) per Rewrite request is prohibitive in latency and token cost, and `P3` (`Q4-Syn` Hybrid top-30) matched `P4` identically on the visible set (`VocabRecall = 0.8387`, `Precision = 0.9630`) at one-fifth the token cost (`6.8k` vs `32.5k` at 1,066 cards).
