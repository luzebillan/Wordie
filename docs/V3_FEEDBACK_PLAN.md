# Wordie v3 feedback implementation plan

This plan records the agreed product changes against v3.2.0. Use v2.3.2 as the reference for older workflows. The living specification and contracts describe shipped behavior as each increment lands.

## 1. Developer settings and Rewrite retrieval

- Put Developer Mode in About, off by default. Hiding Developer preserves saved parameters and custom prompts. Hide diagnostic tools when the mode is off.
- Replace the unused Rewrite divider with a candidate limit of 20–200, initially 100. Add an independent minimum cosine similarity for Rewrite. The general similar-card threshold remains separate.
- Apply the floor to primary hits, synonyms, overflow and the 20-card fallback. Keep the Useful Expressions restriction, lemma exclusions and per-intent ordering. Keep the corrected draft and skip Pass B when no card qualifies.
- Check thresholds at equality and on either side, small banks, the 200-card limit, no eligible cards, older settings, persistence and agreement between the inspector, probes and the candidates sent to Pass B.

## 2. Rewrite reading and usage

- Preserve the left draft. Present one complete corrected rewrite on the right, with all validated edits applied. Highlight vocabulary, expose the original span on hover or focus, and open the card on activation.
- Copy plain text. Provide an optional inline comparison, off by default. Keep the pipeline inspector behind its own Developer toggle. Remove per-edit Apply controls and duplicate previews.
- Count use only through an explicit action in card preview. Offer Encounter, Manual Review and Use there. Test repeated spans, inflections, multi-paragraph copying, no vocabulary edits and stable counters on generation and copy.

## 3. Settings and appearance

- General covers system/light/dark, Monochrome/Violet/Indigo/Emerald and startup splash. Map Colorful to Violet. Check computed styles in light and dark themes, preserving semantic colors.
- Keep AI & Models, Shortcuts, Taxonomy, Prompts and Data & Backup visible. Put version, updates and Developer Mode in About. Show similar-card minimum similarity as a percentage under Developer.
- Save selectors and toggles immediately, text on blur, and validated API groups independently. Prevent a successful Sketch check from overwriting pending AI edits. Clear stale verification state when credentials change.
- Keep prompt editing and reset-all in Developer Mode. Allow viewing, copying and confirmed single-template reset in normal mode. Keep explicit prompt saves. Fix Escape as the modal close key and derive other hints from actual bindings.

## 4. Today statistics and navigation

- Order navigation New Cards, Revision, Practice, Library. Keep v3 Library, integrated search and four-button Revision without timers.
- Use the local 03:00 cutoff. Count each finished card once. Count due and pending requeues once, including learning Hard. Retention uses the first surviving attempt per card, including new cards. Only Forgot is incorrect. Show a dash before the first grade.
- Use indexed database aggregation. Check restarts, crossing 03:00, undo, stale first-try flags and alignment across sidebar, progress and queue. Benchmark against a representative bank.

## 5. Card creation and historical data

- Order tabs Useful Expressions, Glossary, Daily Words, Ready Versions. Keep draft indicators and omit numeric tab subtitles. Preserve the existing two-stage submit shortcut.
- Useful Expressions uses optional multiline Context, Style pills, Front Side, Back Side and optional Nuance. Style stays user-controlled and outside generation. Align Practice quick-create, editing and preview.
- Remove Useful Expressions examples from generation, contracts and storage. Migrate existing payloads and affected full-text entries atomically. Preserve all other content, vectors and review data. Strip old examples on backup import and leave existing external archives untouched. Test upgrade and restore before release.
- Keep separate bilingual Glossary fields. Use selected tags as generation context and auto-select suggestions only when no tags were chosen.
- Support image-only and combined Daily Words generation with selectable recommendations, first selected by default, and editable additional candidates. Preserve Ready Versions translation assistance, multiple translations and the user's selected type.

## 6. Duplicate checking

- Empty input makes no random-card request. Keep exact matches first. Use local text matching during entry and semantic results after generation. Prefer the current kind and allow other relevant kinds. Restore preview and expose Encounter +1 in the list.
- Place a persistent LLM Refinement switch at bottom left, off by default. Refine existing results on enable and once after successful generation. Preserve exact matches, ignore stale replies, keep local results on failure and report degradation without blocking save.

## 7. Revision corpus support

- Enable Sketch Engine by default in AI & Models. Verify real corpus access and show connection state and last check. Avoid invented expiry dates. Use one corpus excerpt by default (adjustable from one to three in Developer) to inform cloze generation and preserve the existing prefetch and cancellation behavior.
- Missing credentials, no suitable result, timeout or quota failure must leave LLM-only generation available with explicit degradation and deduplicated notices. Allow source diagnostics in Developer Mode.

## 8. Essentials and AI Version

- Replace Pure Listener with Essentials and retire its incompatible prompt override safely. Correct objective errors while preserving the writer's choices. Explain only tense, reference/articles and collocation in English. Flag ambiguous pronouns without guessing.
- Highlight the three categories with Violet, Blue and Emerald plus accessible non-color cues. Link text and explanations in both directions. Start groups expanded, omit empty groups, and preserve clean copy. Test repeated spans, deletions, overlapping edits and unlocatable feedback.
- Keep AI Version fully readable with copy and a collapsed Key Improvements section. Prefer three to five useful English explanations, fewer when warranted.

## Delivery checks

Write an ADR before schema, retrieval or generation architecture changes. Use recorded LLM fixtures for behavior tests. Update the relevant living docs and both changelogs per increment. Run all repository checks before each focused commit. Keep release tagging and publishing separate.
