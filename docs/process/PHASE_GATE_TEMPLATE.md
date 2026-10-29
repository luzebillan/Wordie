# Phase Gate G&lt;n&gt;: &lt;phase name&gt;

> One page. The human should be able to decide go/no-go in about 10 minutes without reading code.

## 1. Traffic lights

| Signal | Threshold | Value | Status |
|---|---|---|---|
| CI on `v3` head | green | | 🟢/🔴 |
| Steps done / planned this phase | all | | |
| Steps that hit 3 rejections (escalated) | report | | |
| Locked-file manifest intact | yes | | |
| Mutation score (core modules) | ≥ threshold in GUARDRAILS | | |
| Visible test-set score (if applicable) | ≥ target | | |
| Hidden test-set score (if applicable) | ≥ target, and within 10 pts of visible | | |
| Duplication (jscpd) / unused code (knip) | within ratchet | | |
| Claude audit: re-verified steps passing | 3/3 | | |

## 2. What changed (max 5 bullets, plain language)

## 3. Hands-on checks for the human (2–3 items, ≤ 2 minutes each)
1. "Open the app, do X, you should see Y."

## 4. Audit findings (Claude)
- Defects found in already-approved steps, and what was done about them.

## 5. Questions for the human (only ones that block the next phase)

## 6. Decision
`go` / `no-go` — answered by: ______  date: ______
