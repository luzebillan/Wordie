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
import { ok, type SketchFallback, type Result } from '../../shared/contracts/result';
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
const RESET = { revealed: false, plainId: null };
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
    setS((x) => ({ ...INIT_REVISION_STATE, reversed: x.reversed }));
    const req = isDrill
      ? client.invoke('get-card', { id: normalizedDrillId })
      : client.invoke('get-due-cards', {});
    void req.then((res) => {
      if (dead) return;
      onReportResult<unknown>(res);
      if (!isDrill) meta.loadedDay = logicalDayAt3AM(new Date(), 0);
      const done = isDrill ? 0 : (statsRef.current?.reviewedTodayCount ?? 0);
      const queue = res.ok ? (Array.isArray(res.value) ? res.value : [res.value]) : [];
      setS((x) => ({
        ...x,
        queue,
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
  metaRef: { current: RevisionMeta },
) {
  const { client, onReportResult } = p;
  const active = queue[0];
  const sig = queue.map((c) => c.id).join(',');
  const activeCloze = active !== undefined ? st.entries[active.id] : undefined;
  const notified = useRef(new Set<SketchFallback>());
  const fallback = activeCloze?.status === 'ready' ? activeCloze.cloze.source?.fallback : undefined;
  useEffect(() => {
    if (fallback && !notified.current.has(fallback)) {
      notified.current.add(fallback);
      onReportResult(ok(undefined, [fallback]));
    }
  }, [fallback, onReportResult]);
  useEffect(
    () =>
      client.onRevisionClozeEvent((ev) => {
        setSt((x) => m.reduceClozeEvent(x, ev));
      }),
    [client, setSt],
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
  }, [client, sig, syncTick, onReportResult, setSt]);
  useEffect(() => {
    if (active?.kind !== 'useful_expression' || activeCloze?.status !== 'ready') return;
    const k = `${String(activeCloze.cardId)}:${String(activeCloze.epoch)}`;
    if (!metaRef.current.chimed.has(k)) {
      metaRef.current.chimed.add(k);
      m.playClozeReadyChime();
    }
  }, [active, activeCloze, metaRef]);
  const retry = (cardId: number) => {
    const epoch = st.entries[cardId]?.epoch ?? 0;
    const put = (e: RevisionClozeEntry) => {
      setSt((x) => ({ ...x, entries: { ...x.entries, [cardId]: e } }));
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
  return { st, setSt, activeCloze, retry };
}
function makeQueueOps(
  p: PageSlotProps,
  s: RevState,
  setS: SetRev,
  onRequeueUe: (id: number) => void,
) {
  const locked = s.busy || s.editing;
  const apply = (fn: (x: RevState) => Partial<RevState>) => {
    setS((x) => ({ ...x, ...RESET, ...fn(x) }));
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
      if (r && active.kind === 'useful_expression') onRequeueUe(active.id);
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
  const flag = (k: 'revealed' | 'editing') => () => {
    setS((x) => ({ ...x, [k]: true }));
  };
  return { grade, undo, shuffle, flip: flag('revealed'), edit: flag('editing') };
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
export function useRevisionSession(props: PageSlotProps) {
  const { revision: s, setRevision: setS, cloze, setCloze, revisionMetaRef } = useWorkspaceState();
  const [ticks, setTicks] = useState({ reload: 0, sync: 0 });
  const isDrill = useLoadQueue(props, ticks.reload, s, setS, revisionMetaRef);
  const c = useClozeSync(props, s.queue, ticks.sync, cloze, setCloze, revisionMetaRef);
  const activeCard = s.queue[0];
  const plainOverride = activeCard !== undefined && s.plainId === activeCard.id;
  const blocked =
    activeCard?.kind === 'useful_expression' &&
    c.activeCloze?.status === 'failed' &&
    !plainOverride;

  const qOps = makeQueueOps(props, s, setS, (id) => {
    c.setSt((x) => ({ ...x, entries: m.dropClozeEntry(x.entries, id) }));
    setTicks((t) => ({ ...t, sync: t.sync + 1 }));
  });
  useWindowKey(!s.editing, (ev) => {
    if (s.busy) return;
    const hit = m.matchRevisionShortcut(props.settings, ev, m.sessionKeys(s.revealed));
    const { revealed, queue, history } = s;
    const ctx = { revealed, qLen: queue.length, hLen: history.length, blocked, ...qOps };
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
    c,
    plainOverride,
    blocked,
    totalCount,
    ...qOps,
    resume,
    reload,
  };
}
export type RevisionSession = ReturnType<typeof useRevisionSession>;
