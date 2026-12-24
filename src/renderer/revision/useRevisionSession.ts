import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from 'react';
import { logicalDayAt3AM } from '../../domain/srs';
import type { CardEntity } from '../../shared/contracts/cards';
import type { ReviewRating, RevisionClozeEntry } from '../../shared/contracts/ipc';
import { err, type Result } from '../../shared/contracts/result';
import type { PageSlotProps } from '../shell/types';
import {
  INIT_REVISION_STATE,
  useWorkspaceState,
  type RevisionMeta,
  type RevisionStoreState,
} from '../shell/workspaceStore';
import * as m from './revisionModel';

type RevState = RevisionStoreState;
type SetRev = Dispatch<SetStateAction<RevState>>;
const RESET = { stage: 'front' as const, plainId: null };
export function useWindowKey(active: boolean, fn: (ev: KeyboardEvent) => void): void {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    if (!active) return;
    const onKey = (ev: KeyboardEvent) => {
      ref.current(ev);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, [active]);
}
function direction(card: CardEntity | undefined) {
  return (card?.kind === 'glossary' || card?.kind === 'ready_version') && Math.random() < 0.5;
}
function keepSession(
  cur: RevState,
  meta: RevisionMeta,
  drill: boolean,
  stats: PageSlotProps['stats'],
) {
  if (cur.editing || cur.busy) return true;
  if (cur.load !== 'ready' || cur.queue.length === 0) return false;
  return (
    drill ||
    (meta.loadedDay === logicalDayAt3AM(new Date(), 0) &&
      (stats === null || stats.dueCount === cur.queue.length))
  );
}

function useLoadQueue(
  p: PageSlotProps,
  reloadTick: number,
  s: RevState,
  setS: SetRev,
  metaRef: { current: RevisionMeta },
): boolean {
  const { client, drillCardId, onReportResult, onRefreshStats } = p;
  const normalizedDrillId = drillCardId ?? null;
  const isDrill = normalizedDrillId !== null;
  const statsRef = useRef(p.stats);
  statsRef.current = p.stats;
  const stateRef = useRef(s);
  stateRef.current = s;
  const refreshStatsRef = useRef(onRefreshStats);
  refreshStatsRef.current = onRefreshStats;
  useEffect(() => {
    const meta = metaRef.current;
    const cur = stateRef.current;
    const drillChanged = meta.lastDrillCardId !== normalizedDrillId;
    if (
      meta.initialized &&
      reloadTick === 0 &&
      !drillChanged &&
      keepSession(cur, meta, isDrill, statsRef.current)
    )
      return;
    const sameDay = !isDrill && !drillChanged && meta.loadedDay === logicalDayAt3AM(new Date(), 0);
    let dead = false;
    const wasInitialized = meta.initialized;
    meta.initialized = true;
    meta.lastDrillCardId = normalizedDrillId;
    setS(INIT_REVISION_STATE);
    const req = isDrill
      ? client.invoke('get-card', { id: normalizedDrillId })
      : client.invoke('get-due-cards', {});
    void req.then((res) => {
      if (dead) return;
      onReportResult<unknown>(res);
      if (!isDrill) meta.loadedDay = logicalDayAt3AM(new Date(), 0);
      const done = isDrill ? 0 : (statsRef.current?.reviewedTodayCount ?? 0);
      const queue: readonly CardEntity[] = res.ok
        ? Array.isArray(res.value)
          ? res.value
          : [res.value]
        : [];
      setS((x) => ({
        ...x,
        queue,
        reversed: direction(queue[0]),
        history: sameDay ? cur.history : [],
        initialTotal: queue.length + done,
        done,
        load: res.ok ? 'ready' : res.error,
      }));
      if (res.ok && !isDrill && wasInitialized) void refreshStatsRef.current();
    });
    return () => {
      dead = true;
    };
  }, [client, normalizedDrillId, isDrill, reloadTick, onReportResult, setS, metaRef]);
  return isDrill;
}
function useClozeSync(
  p: PageSlotProps,
  queue: readonly CardEntity[],
  syncTick: number,
  st: m.ClozeState,
  setSt: Dispatch<SetStateAction<m.ClozeState>>,
) {
  const { client, onReportResult } = p;
  const batch = useRef({ ids: new Set<number>(), messages: new Set<string>() });
  const active = queue[0];
  const sig = queue.map((c) => c.id).join(',');
  const activeCloze = active !== undefined ? st.entries[active.id] : undefined;
  useEffect(
    () =>
      client.onRevisionClozeEvent((ev) => {
        if (
          ev.type === 'entry-updated' &&
          ev.entry.status !== 'pending' &&
          batch.current.ids.delete(ev.entry.cardId)
        ) {
          if (ev.entry.status === 'failed') {
            const message = m.formatRevisionError(ev.entry.error);
            if (!batch.current.messages.has(message)) onReportResult(err(ev.entry.error));
            batch.current.messages.add(message);
          }
        }
        setSt((x) => m.reduceClozeEvent(x, ev));
      }),
    [client, setSt, onReportResult],
  );
  useEffect(() => {
    if (sig.length === 0) return;
    let dead = false;
    void client
      .invoke('sync-revision-prefetch', m.buildPrefetchReq(sig.split(',').map(Number)))
      .then((res) => {
        if (dead) return;
        onReportResult(res);
        if (res.ok) setSt((x) => m.snapshotToCloze(res.value, x.entries));
      });
    return () => {
      dead = true;
    };
  }, [client, sig, syncTick, onReportResult, setSt, p.settings?.clozeLookahead]);
  const retry = (cardId: number, edited = false) => {
    const epoch = (st.entries[cardId]?.epoch ?? 0) + (edited ? 1 : 0);
    const put = (e: RevisionClozeEntry) => {
      setSt((x) =>
        (x.entries[cardId]?.epoch ?? 0) > epoch
          ? x
          : { ...x, entries: { ...x.entries, [cardId]: e } },
      );
    };
    put({ cardId, epoch, status: 'pending' });
    void client.invoke('generate-revision-cloze', { cardId, forceRegenerate: true }).then((res) => {
      if (!res.ok) onReportResult(res);
      put(
        res.ok
          ? { cardId, epoch, status: 'ready', cloze: res.value }
          : { cardId, epoch, status: 'failed', error: res.error },
      );
    });
  };
  const retryFailed = () => {
    const ids = queue
      .filter((c) => c.kind === 'useful_expression' && m.retryable(st.entries[c.id]))
      .map((c) => c.id);
    batch.current = { ids: new Set(ids), messages: new Set() };
    const req = { ...m.buildPrefetchReq(queue.map((c) => c.id)), retryFailed: true };
    void client.invoke('sync-revision-prefetch', req).then((res) => {
      onReportResult(res);
      if (res.ok) setSt((x) => m.snapshotToCloze(res.value, x.entries));
    });
  };
  return { st, setSt, activeCloze, retry, retryFailed };
}
function makeQueueOps(
  p: PageSlotProps,
  s: RevState,
  setS: SetRev,
  hasClozeStep: boolean,
  onGradedExpression: (id: number) => void,
) {
  const locked = s.busy || s.editing;
  const apply = (fn: (x: RevState) => Partial<RevState>) => {
    const change = fn(s);
    setS((x) => ({ ...x, ...RESET, ...change, reversed: direction(change.queue?.[0]) }));
  };
  const mut = async <T>(call: Promise<Result<T>>, onOk: (v: T) => void) => {
    setS((x) => ({ ...x, busy: true }));
    const res = await call;
    p.onReportResult(res);
    if (res.ok) onOk(res.value);
    setS((x) => ({ ...x, busy: false }));
    if (res.ok) await p.onRefreshStats();
  };
  const grade = (rating: ReviewRating) => {
    const active = s.queue[0];
    if (active === undefined || locked) return;
    void mut(p.client.invoke('review-card', { id: active.id, rating }), (v) => {
      const r = v.requeueInSession;
      apply((x) => ({
        queue: m.applyQueueReview(x.queue, v.card, r),
        history: [...x.history, { reviewLogId: v.reviewLogId, wasRequeued: r }],
        done: r ? x.done : x.done + 1,
      }));
      if (active.kind === 'useful_expression') onGradedExpression(active.id);
    });
  };
  const undo = () => {
    const last = s.history[s.history.length - 1];
    if (last === undefined || locked) return;
    void mut(p.client.invoke('undo-review', { reviewLogId: last.reviewLogId }), (card) => {
      apply((x) => ({
        queue: m.restoreUndoneCard(x.queue, card),
        history: x.history.slice(0, -1),
        done: last.wasRequeued ? x.done : Math.max(0, x.done - 1),
      }));
      p.onNotify('info', 'Undid last review.');
    });
  };
  const shuffle = () => {
    if (s.queue.length >= 2 && !locked) apply((x) => ({ queue: m.shuffleRemainingQueue(x.queue) }));
  };
  const flip = () => {
    setS((x) => {
      if (x.stage === 'front') return { ...x, stage: hasClozeStep ? 'cloze' : 'answer' };
      if (x.stage === 'cloze') return { ...x, stage: 'answer' };
      return x;
    });
  };
  const edit = () => {
    setS((x) => ({ ...x, editing: true }));
  };
  return { grade, undo, shuffle, flip, edit };
}
function useTimedReload(p: PageSlotProps, s: RevState, meta: RevisionMeta, reload: () => void) {
  const previous = useRef(p.stats);
  useEffect(() => {
    if (s.busy || s.editing || p.drillCardId != null || s.load !== 'ready') return;
    const next = previous.current?.nextDueAt;
    previous.current = p.stats;
    if (
      meta.loadedDay !== logicalDayAt3AM(new Date(), 0) ||
      (next != null && Date.parse(next) <= Date.now() && next !== p.stats?.nextDueAt)
    )
      reload();
  }, [p.stats, p.drillCardId, s.busy, s.editing, s.load, meta, reload]);
}
function useDeferFailure(
  s: RevState,
  setS: SetRev,
  entries: m.ClozeState['entries'],
  drill: boolean,
  notify: PageSlotProps['onNotify'],
) {
  useEffect(() => {
    if (drill || s.busy || s.queue.length < 2) return;
    const changed = m.deferFailures(
      s.queue,
      entries,
      s.deferred,
      s.editing || s.stage !== 'front' || s.plainId !== null,
    );
    if (!changed) return;
    const { queue, deferred, frontMoved } = changed;
    const reversed = frontMoved ? direction(queue[0]) : s.reversed;
    setS((x) => (x.queue === s.queue ? { ...x, queue, deferred, reversed } : x));
    if (frontMoved) notify('info', 'Exercise failed — moved to end of queue.');
  }, [s, setS, entries, drill, notify]);
}
export function useRevisionSession(props: PageSlotProps) {
  const { revision: s, setRevision: setS, cloze, setCloze, revisionMetaRef } = useWorkspaceState();
  const [ticks, setTicks] = useState({ reload: 0, sync: 0 });
  const isDrill = useLoadQueue(props, ticks.reload, s, setS, revisionMetaRef);
  const c = useClozeSync(props, s.queue, ticks.sync, cloze, setCloze);
  const activeCard = s.queue[0];
  const plainOverride = activeCard !== undefined && s.plainId === activeCard.id;
  const hasClozeStep =
    activeCard?.kind === 'useful_expression' && c.activeCloze?.status === 'ready' && !plainOverride;
  const blocked =
    activeCard?.kind === 'useful_expression' && c.activeCloze?.status !== 'ready' && !plainOverride;

  useDeferFailure(s, setS, c.st.entries, isDrill, props.onNotify);
  const qOps = makeQueueOps(props, s, setS, hasClozeStep, (id) => {
    c.setSt((x) => ({ ...x, entries: m.dropClozeEntry(x.entries, id) }));
    setTicks((t) => ({ ...t, sync: t.sync + 1 }));
  });
  useWindowKey(!s.editing, (ev) => {
    if (s.busy) return;
    const hit = m.matchRevisionShortcut(props.settings, ev, m.sessionKeys(s.stage));
    const { stage, queue, history } = s;
    const ctx = { stage, qLen: queue.length, hLen: history.length, blocked, ...qOps };
    if (hit !== null && m.dispatchRevisionKey(hit, ctx)) ev.preventDefault();
  });
  const resume = () => {
    const req = m.buildPrefetchReq(
      s.queue.map((x) => x.id),
      true,
    );
    void props.client.invoke('sync-revision-prefetch', req).then((res) => {
      props.onReportResult(res);
      if (res.ok) c.setSt(m.snapshotToCloze(res.value));
    });
  };
  const totalCount = Math.max(s.initialTotal, s.done + s.queue.length);
  const reload = useCallback(() => {
    setTicks((t) => ({ reload: t.reload + 1, sync: t.sync + 1 }));
  }, []);
  useTimedReload(props, s, revisionMetaRef.current, reload);
  return {
    s,
    setS,
    isDrill,
    activeCard,
    skip: () => {
      const first = s.queue[0];
      if (!first || s.queue.length < 2) return;
      const queue = [...s.queue.slice(1), first];
      setS({ ...s, queue, reversed: direction(queue[0]), ...RESET });
    },
    flipHint: props.settings?.customShortcuts['revision.flip'] ?? 'Space',
    c,
    plainOverride,
    hasClozeStep,
    blocked,
    totalCount,
    ...qOps,
    resume,
    reload,
  };
}
export type RevisionSession = ReturnType<typeof useRevisionSession>;
