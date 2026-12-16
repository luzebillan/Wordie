import { useEffect, useMemo, useRef, useState } from 'react';
import type { CardEntity } from '../../shared/contracts/cards';
import type { IpcChannelMap } from '../../shared/contracts/ipc';
import type { PageSlotProps } from '../shell/types';
import { useNewCardDrafts, type NewCardDraftsContextValue } from './draftStore';
import { formatError } from './formHelpers';

type Match = IpcChannelMap['match-draft'];
type Query = Omit<Match['req'], 'semantic'>;
type Snapshot = Readonly<{ query: Query; entries: Match['res']; generated: boolean }>;
function draftQuery({ activeTab: kind, drafts }: NewCardDraftsContextValue): Query {
  const { useful_expression: u, glossary: g, daily_word: d, ready_version: r } = drafts;
  const fields = {
    useful_expression: [u.expression],
    glossary: [g.termEn, g.termCn],
    daily_word: [d.promptZh, ...d.rows.map((row) => row.expression)],
    ready_version: [r.sourceZh, ...r.rows.map((row) => row.text)],
  };
  const terms = [...new Set(fields[kind].map((t) => t.trim()).filter(Boolean))].slice(0, 24);
  const detail = kind === 'useful_expression' ? u.definition : kind === 'glossary' ? g.defEn : '';
  return { kind, terms, text: [...terms, detail.trim()].filter(Boolean).join(' ') };
}

function useLocalMatches(page: PageSlotProps, generation: number) {
  const drafts = useNewCardDrafts();
  const { client, onReportResult } = page;
  const next = draftQuery(drafts);
  const signature = JSON.stringify([next, generation]);
  const stable = useRef({ signature, query: next });
  if (stable.current.signature !== signature) stable.current = { signature, query: next };
  const query = stable.current.query;
  const previous = useRef(generation);
  const [result, setResult] = useState<Snapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const semantic = previous.current !== generation;
    previous.current = generation;
    setError(null);
    setResult(null);
    if (!query.terms.length) return;
    let cancelled = false;
    const timer = window.setTimeout(
      () => {
        void client.invoke('match-draft', { ...query, semantic }).then((res) => {
          if (cancelled) return;
          onReportResult(res);
          if (!res.ok) setError(formatError(res.error));
          else setResult({ query, entries: res.value, generated: semantic });
        });
      },
      semantic ? 0 : 150,
    );
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [client, onReportResult, query, generation]);
  return { query, result: result?.query === query ? result : null, error };
}

function useRefinement(page: PageSlotProps, query: Query, result: Snapshot | null) {
  const { client, onReportResult, onSettingsSaved } = page;
  const enabled = page.settings?.llmRefinement === true;
  const [saving, setSaving] = useState(false);
  const [manual, setManual] = useState<Query | null>(null);
  const [order, setOrder] = useState<readonly number[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const toggle = async () => {
    setSaving(true);
    const res = await client.invoke('save-settings', { llmRefinement: !enabled });
    setSaving(false);
    onReportResult(res);
    if (res.ok) {
      setManual(enabled ? null : query);
      onSettingsSaved?.(res.value);
    }
  };
  useEffect(() => {
    setOrder(null);
    setBusy(false);
    setFailed(false);
    if (!enabled || !result || (!result.generated && manual !== query)) return;
    const ids = result.entries.filter((e) => !e.exact).map((e) => e.card.id);
    if (!ids.length) return;
    let cancelled = false;
    setBusy(true);
    void client.invoke('refine-draft-matches', { ids, text: query.text }).then((res) => {
      if (cancelled) return;
      onReportResult(res);
      setBusy(false);
      if (!res.ok || res.degraded?.includes('refinement_unavailable') === true) setFailed(true);
      else setOrder(res.value);
    });
    return () => {
      cancelled = true;
    };
  }, [client, enabled, manual, onReportResult, query, result]);
  return { enabled, saving, toggle, order, busy, failed };
}

export function useDraftMatches(page: PageSlotProps, generation: number) {
  const { query, result, error } = useLocalMatches(page, generation);
  const refine = useRefinement(page, query, result);
  const [updated, setUpdated] = useState<ReadonlyMap<number, CardEntity>>(new Map());
  useEffect(() => {
    setUpdated(new Map());
  }, [result]);
  const [bumping, setBumping] = useState(false);
  const update = (card: CardEntity) => {
    setUpdated((prev) => new Map(prev).set(card.id, card));
  };
  const increment = async (id: number) => {
    setBumping(true);
    const res = await page.client.invoke('increment-card-counter', {
      id,
      counter: 'encounterCount',
    });
    setBumping(false);
    page.onReportResult(res);
    if (res.ok) update(res.value);
  };
  const entries = useMemo(() => {
    if (!result) return [];
    const items = result.entries.map((e) => ({ ...e, card: updated.get(e.card.id) ?? e.card }));
    const ids = refine.order;
    if (ids === null) return items;
    return [
      ...items.filter((e) => e.exact),
      ...ids.flatMap((id) => items.filter((e) => !e.exact && e.card.id === id)),
    ];
  }, [result, refine.order, updated]);
  const empty = query.terms.length === 0;
  return {
    entries,
    empty,
    error,
    loading: !empty && !result && error === null,
    refine,
    increment,
    update,
    bumping,
  };
}
