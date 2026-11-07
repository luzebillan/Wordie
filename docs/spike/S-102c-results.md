# S-102c: End-to-End Pass B Rewrite Evaluation (Visible Set, 50 Cases)
- **LLM:** `(反重力)gemini-3.8-flash` (temp `0`) | **Input:** `cleanDraft` (`CorrectionRecall = 1.0`) | **Deterministic Validator:** `RW-21a..c` + `RW-22` + non-overlapping spans
- **Q4-Syn + Hybrid Retrieval (`M1/C3` + `BM25` RRF + synonym lemma match):** `R@5 = 0.9032`, `R@10 = 0.9032`, `R@20 = 0.9355`, `R@30 = 0.9677`, `TrapLeak@20 = 0.1`, `MRR = 0.7765`, `RW-VIS-002 R@20 = 0.5`, local `p95 = 182.3 ms`, LLM `3049.6 tok/draft` (LLM `p95 = 41590.83 ms`, droppedSpans=`0`)
- **ADR-0006 §4 Targets:** `Precision >= 0.80`, `VocabularyRecall >= 0.50`, `TrapViolationRate == 0`, `ZeroFitFPR <= 0.15`, `DeterministicValidationRate == 1.0`, `CompositeScore >= 75.0`
| Arm | Architecture | Ret R@20 | Ret R@30 | Precision (TP/Valid) | VocabRecall (Hits/31) | TrapViolRate | ZeroFitFPR | DetValRate (RawPass) | CompositeScore | RW-002 Rec/Prec | Rej (21a/21b/21c/22/ov) | Local p95 ms | Total LLM tok/draft | Total LLM p95 ms | Fail/Rep |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---|---:|---:|---:|---:|---:|
| P1 | M1/C3/Q3 (top-20) -> Pass B | 0.871 | 0.871 | 1 (23/23) | 0.7419 (23/31) | 0 | 0 | 1 (0.9583) | **94.84** | 0 / 1 | 0/0/1/0/0 | 237.89 | 2979.9 | 55292.09 | 0/0 |
| P2 | M1/C3/Q4 (top-20) -> Pass B | 0.9032 | 0.9032 | 1 (25/25) | 0.8065 (25/31) | 0 | 0 | 1 (1) | **96.13** | 0 / 1 | 0/0/0/0/0 | 42.42 | 3712.6 | 86188.62 | 0/0 |
| P3 | Q4-Syn + Hybrid M1/C3+BM25 (top-30) -> Pass B | 0.9355 | 0.9677 | 0.963 (26/27) | 0.8387 (26/31) | 0 | 0 | 1 (0.9643) | **94.92** | 0 / 1 | 0/0/1/0/0 | 182.3 | 6808.6 | 105810.53 | 0/0 |
| P4 | Whole-Bank Direct Pass B (1,066 cards) | all | all | 0.963 (26/27) | 0.8387 (26/31) | 0 | 0 | 1 (1) | **94.92** | 0 / 1 | 0/0/0/0/0 | 0.02 | 32537.7 | 69011 | 0/0 |
