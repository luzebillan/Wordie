import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import type { CardEntity } from '../../shared/contracts/cards';
import type { DomainError } from '../../shared/contracts/errors';
import type { ReviewRating, RevisionClozeEntry } from '../../shared/contracts/ipc';
import type { Result } from '../../shared/contracts/result';
import type { PageSlotProps } from '../shell/types';
import * as m from './revisionModel';

type RevState = Readonly<{
  queue: readonly CardEntity[];
  initialTotal: number;
  load: 'loading' | 'ready' | DomainError;
  revealed: boolean;
  editing: boolean;
  reversed: boolean;
  plainId: number | null;
  busy: boolean;
  done: number;
  history: readonly m.HistoryItem[];
}>;
type SetRev = Dispatch<SetStateAction<RevState>>;
const FLAGS = { revealed: false, editing: false, reversed: false, busy: false, plainId: null };
const INIT_REV: RevState = {
  ...FLAGS,
  queue: [],
  initialTotal: 0,
  load: 'loading',
  done: 0,
  history: [],
};
const INIT_CLOZE: m.ClozeState = { entries: {}, paused: false, pauseError: null };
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
function useLoadQueue(p: PageSlotProps, reloadTick: number, setS: SetRev): boolean {
  const { client, drillCardId, onReportResult } = p;
  const isDrill = drillCardId !== undefined && drillCardId !== null;
  useEffect(() => {
    let dead = false;
    setS((x) => ({ ...INIT_REV, reversed: x.reversed }));
    const req = isDrill
      ? client.invoke('get-card', { id: drillCardId })
      : client.invoke('get-due-cards', {});
    void req.then((res) => {
      if (dead) return;
      onReportResult<unknown>(res);
      const queue = res.ok ? (Array.isArray(res.value) ? res.value : [res.value]) : [];
      setS((x) => ({
        ...x,
        queue,
        initialTotal: queue.length,
        load: res.ok ? 'ready' : res.error,
      }));
    });
    return () => {
      dead = true;
    };
  }, [client, drillCardId, isDrill, reloadTick, onReportResult, setS]);
  return isDrill;
}
function useClozeSync(p: PageSlotProps, queue: readonly CardEntity[], syncTick: number) {
  const { client, onReportResult } = p;
  const [st, setSt] = useState<m.ClozeState>(INIT_CLOZE);
  const chimed = useRef(new Set<string>());
  const active = queue[0];
  const sig = queue.map((c) => c.id).join(',');
  const activeCloze = active !== undefined ? st.entries[active.id] : undefined;
  useEffect(
    () =>
      client.onRevisionClozeEvent((ev) => {
        setSt((x) => m.reduceClozeEvent(x, ev));
      }),
    [client],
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
  }, [client, sig, syncTick, onReportResult]);
  useEffect(() => {
    if (active?.kind !== 'useful_expression' || activeCloze?.status !== 'ready') return;
    const k = `${String(activeCloze.cardId)}:${String(activeCloze.epoch)}`;
    if (!chimed.current.has(k)) {
      chimed.current.add(k);
      m.playClozeReadyChime();
    }
  }, [active, activeCloze]);
  const retry = (cardId: number) => {
    const epoch = st.entries[cardId]?.epoch ?? 0;
    const put = (e: RevisionClozeEntry) => {
      setSt((x) => ({ ...x, entries: { ...x.entries, [cardId]: e } }));
    };
    put({ cardId, epoch, status: 'pending' });
    void client.invoke('generate-revision-cloze', { cardId, forceRegenerate: true }).then((res) => {
      onReportResult(res);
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
export function useRevisionSession(props: PageSlotProps) {
  const [ticks, setTicks] = useState({ reload: 0, sync: 0 });
  const [s, setS] = useState<RevState>(INIT_REV);
  const isDrill = useLoadQueue(props, ticks.reload, setS);
  const c = useClozeSync(props, s.queue, ticks.sync);
  const activeCard = s.queue[0];
  const plainOverride = activeCard !== undefined && s.plainId === activeCard.id;
  const blocked =
    activeCard?.kind === 'useful_expression' &&
    c.activeCloze?.status === 'failed' &&
    !plainOverride;
  const bump = (reload: boolean) => {
    setTicks((t) => ({ reload: reload ? t.reload + 1 : t.reload, sync: t.sync + 1 }));
  };
  const qOps = makeQueueOps(props, s, setS, (id) => {
    c.setSt((x) => ({ ...x, entries: m.dropClozeEntry(x.entries, id) }));
    bump(false);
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
  const reload = () => {
    bump(true);
  };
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
