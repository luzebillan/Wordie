import type { IpcChannelMap } from '../../shared/contracts/ipc';
import { PROMPT_RESPONSE_SCHEMAS } from '../../shared/contracts/prompts';
import { ok, type Result } from '../../shared/contracts/result';
import type { DbHandle } from '../boundary/db/connection';
import { draftTextMatches } from '../boundary/db/repos/draft-matches-repo';
import { listCards } from '../boundary/db/repos/cards-repo';
import { callStructured } from '../boundary/llm-gateway';
import { findSimilarCards, type SearchServiceOptions } from './search-service';
import { loadAppSettings, llmConfigFor, type SettingsServiceOptions } from './settings-service';

type Match = IpcChannelMap['match-draft'];
type Entry = Match['res'][number];
type Refinement = IpcChannelMap['refine-draft-matches'];
export async function matchDraft(
  db: DbHandle,
  input: Match['req'],
  options?: SearchServiceOptions,
): Promise<Result<Match['res']>> {
  const local = await draftTextMatches(db, input.terms, input.kind);
  if (!local.ok) return local;
  const matches = new Map<number, Entry>();
  for (const hit of local.value) {
    if (!matches.has(hit.card.id)) matches.set(hit.card.id, { ...hit, similarity: null });
  }
  const rank = (entry: Entry) =>
    Number(entry.exact) * 4 + Number(entry.card.kind === input.kind) * 2 + (entry.similarity ?? 0);
  const ordered = () => [...matches.values()].sort((a, b) => rank(b) - rank(a)).slice(0, 6);
  if (!input.semantic || (ordered().every((e) => e.exact) && matches.size >= 6))
    return ok(ordered());
  const semantic = await findSimilarCards(db, { text: input.text, limit: 18 }, options);
  if (!semantic.ok) return ok(ordered(), ['semantic_matches_unavailable']);
  for (const hit of semantic.value) {
    if (matches.get(hit.card.id)?.exact !== true)
      matches.set(hit.card.id, { ...hit, exact: false });
  }
  return ok(ordered(), semantic.degraded);
}

export async function refineMatches(
  db: DbHandle,
  input: Refinement['req'],
  options?: SettingsServiceOptions,
): Promise<Result<Refinement['res']>> {
  const fallback = () => ok(input.ids, ['refinement_unavailable']);
  const settings = await loadAppSettings(db);
  if (!settings.ok || !settings.value.llmRefinement) return fallback();
  const cards = await listCards(db, { ids: input.ids });
  if (!cards.ok || cards.value.length !== input.ids.length) return fallback();
  const candidates = cards.value.map(({ id, expression, meaning }) => ({
    id,
    expression,
    meaning,
  }));
  const schema = PROMPT_RESPONSE_SCHEMAS['refine-draft-matches'].refine(
    ({ ids }) => new Set(ids).size === ids.length && ids.every((id) => input.ids.includes(id)),
    'Return unique IDs from the candidate list only.',
  );
  const response = await callStructured(
    'refine-draft-matches',
    { text: input.text, candidates },
    schema,
    llmConfigFor(settings.value, options),
  );
  return response.ok ? ok(response.value.data.ids) : fallback();
}
