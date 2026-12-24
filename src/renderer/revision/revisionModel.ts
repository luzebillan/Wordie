import { requeueCardInQueue, shuffleQueueIds } from '../../domain/srs';
import type { CardEntity } from '../../shared/contracts/cards';
import type { DomainError } from '../../shared/contracts/errors';
import type * as ipc from '../../shared/contracts/ipc';
import type { AppSettings, ShortcutId } from '../../shared/contracts/settings';
import { matchesShortcutEvent, parseShortcutChord } from '../shell/shortcuts';

export type RevisionRevealStage = 'front' | 'cloze' | 'answer';

type RevKey = Extract<
  ShortcutId,
  `revision.${'flip' | 'forget' | 'hard' | 'easy' | 'undo' | 'shuffle' | 'edit' | 'save' | 'cancel'}`
>;
export type ClozeState = Readonly<{
  entries: Readonly<Record<number, ipc.RevisionClozeEntry>>;
  paused: boolean;
  pauseError: DomainError | null;
}>;
export type HistoryItem = Readonly<{ reviewLogId: number; wasRequeued: boolean }>;
const DEFS =
  'flip=Space,forget=F,hard=H,easy=E,undo=Ctrl+Z,shuffle=Ctrl+Tab,edit=Ctrl+E,save=Ctrl+S,cancel=Escape';
const RATINGS: Readonly<Partial<Record<RevKey, ipc.ReviewRating>>> = {
  'revision.forget': 'forgot',
  'revision.hard': 'hard',
  'revision.easy': 'easy',
};
export const sessionKeys = (stage: RevisionRevealStage): readonly RevKey[] => [
  'revision.undo',
  'revision.shuffle',
  'revision.edit',
  'revision.flip',
  ...(stage === 'answer' ? (['revision.forget', 'revision.hard', 'revision.easy'] as const) : []),
];
export function matchRevisionShortcut(
  settings: AppSettings | null,
  event: KeyboardEvent,
  ids: readonly RevKey[],
): RevKey | null {
  for (const id of ids) {
    const raw = settings?.customShortcuts[id];
    const def =
      DEFS.split(',')
        .find((s) => s.startsWith(`${id.slice(9)}=`))
        ?.slice(id.length - 8) ?? '';
    const parsed = parseShortcutChord(raw !== undefined && raw.length > 0 ? raw : def);
    if (parsed !== null && matchesShortcutEvent(parsed, event)) return id;
  }
  return null;
}
type DispatchCtx = Readonly<{
  stage: RevisionRevealStage;
  qLen: number;
  hLen: number;
  blocked: boolean;
  grade: (r: ipc.ReviewRating) => void;
  flip: () => void;
  undo: () => void;
  shuffle: () => void;
  edit: () => void;
}>;
export function dispatchRevisionKey(hit: RevKey, c: DispatchCtx): boolean {
  const r = RATINGS[hit];
  if (r !== undefined) {
    if (c.stage === 'answer') c.grade(r);
    return c.stage === 'answer';
  }
  const flip = () => {
    if (c.stage === 'answer') c.grade('good');
    else c.flip();
  };
  const map: Readonly<Partial<Record<RevKey, readonly [boolean, () => void]>>> = {
    'revision.flip': [c.qLen > 0 && !c.blocked, flip],
    'revision.undo': [c.hLen > 0, c.undo],
    'revision.shuffle': [c.qLen >= 2, c.shuffle],
    'revision.edit': [c.qLen > 0, c.edit],
  };
  const entry = map[hit];
  if (entry?.[0] !== true) return false;
  entry[1]();
  return true;
}
const idsOf = (q: readonly CardEntity[]) => q.map((c) => c.id);
const remap = (q: readonly CardEntity[], ids: readonly number[], extra?: CardEntity) => {
  const m = new Map(q.map((c) => [c.id, c]));
  if (extra !== undefined) m.set(extra.id, extra);
  return ids.map((id) => m.get(id)).filter((c): c is CardEntity => c !== undefined);
};
export const applyQueueReview = (q: readonly CardEntity[], card: CardEntity, requeue: boolean) =>
  requeue
    ? remap(q, requeueCardInQueue(idsOf(q), card.id), card)
    : q.filter((c) => c.id !== card.id);
export const shuffleRemainingQueue = (q: readonly CardEntity[]) =>
  remap(q, shuffleQueueIds(idsOf(q)));
export const restoreUndoneCard = (q: readonly CardEntity[], card: CardEntity) => [
  card,
  ...q.filter((c) => c.id !== card.id),
];
export const buildPrefetchReq = (ids: readonly number[], resumePaused?: boolean) => ({
  upcomingCardIds: ids.slice(1),
  ...(ids[0] !== undefined ? { activeCardId: ids[0] } : {}),
  ...(resumePaused === true ? { resumePaused: true } : {}),
});
export function reduceClozeEvent(p: ClozeState, ev: ipc.RevisionClozeEvent): ClozeState {
  if (ev.type === 'entry-removed') {
    if (p.entries[ev.cardId]?.epoch !== ev.epoch) return p;
    return { ...p, entries: dropClozeEntry(p.entries, ev.cardId) };
  }
  if (ev.type === 'entry-updated') {
    if ((p.entries[ev.entry.cardId]?.epoch ?? 0) > ev.entry.epoch) return p;
    return { ...p, entries: { ...p.entries, [ev.entry.cardId]: ev.entry } };
  }
  return {
    ...p,
    paused: ev.type === 'circuit-paused',
    pauseError: ev.type === 'circuit-paused' ? ev.error : null,
  };
}

export function retryable(entry: ipc.RevisionClozeEntry | undefined) {
  return (
    entry?.status === 'failed' &&
    !(entry.error.code === 'EXTERNAL_API_ERROR' && entry.error.sketchReason === 'sketch_no_match')
  );
}

export function deferFailures(
  queue: readonly CardEntity[],
  entries: ClozeState['entries'],
  deferred: readonly string[],
  protectFront: boolean,
) {
  const last = queue.findLastIndex(
    (c) => c.kind !== 'useful_expression' || entries[c.id]?.status !== 'failed',
  );
  const moved: CardEntity[] = [];
  const keys: string[] = [];
  const kept = queue.filter((c, i) => {
    const e = entries[c.id];
    if (
      i >= last ||
      (i === 0 && protectFront) ||
      c.kind !== 'useful_expression' ||
      e?.status !== 'failed'
    )
      return true;
    const key = String(c.id) + '/' + String(e.epoch);
    if (deferred.includes(key)) return true;
    moved.push(c);
    keys.push(key);
    return false;
  });
  if (!keys.length) return;
  return {
    queue: [...kept, ...moved],
    deferred: [...deferred, ...keys],
    frontMoved: moved[0] === queue[0],
  };
}
export function snapshotToCloze(
  snap: ipc.RevisionPrefetchSnapshot,
  prev?: ClozeState['entries'],
): ClozeState {
  const next: Record<number, ipc.RevisionClozeEntry> = prev !== undefined ? { ...prev } : {};
  for (const e of snap.entries) {
    const cur = next[e.cardId];
    if (
      cur === undefined ||
      cur.epoch < e.epoch ||
      (cur.epoch === e.epoch && (cur.status !== 'ready' || e.status !== 'pending'))
    )
      next[e.cardId] = e;
  }
  return { entries: next, paused: snap.circuitPaused, pauseError: snap.pauseError ?? null };
}
export const dropClozeEntry = (prev: ClozeState['entries'], id: number): ClozeState['entries'] =>
  Object.fromEntries(Object.entries(prev).filter(([k]) => Number(k) !== id));
export const formatRevisionError = (e: DomainError): string => `[${e.code}] ${e.message}`;
