import type { ShortcutId } from '../../shared/contracts/settings';

const GLOBAL_SHORTCUT_IDS = [
  'nav.newCards',
  'nav.library',
  'nav.revision',
  'nav.practice',
  'nav.search',
  'nav.settings',
  'modal.close',
] as const;

export type GlobalShortcutId = (typeof GLOBAL_SHORTCUT_IDS)[number];
type ParsedChord = Readonly<{
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
  meta: boolean;
  key: string;
}>;

const KEY_ALIASES: Readonly<Record<string, string>> = {
  ' ': 'space',
  spacebar: 'space',
  esc: 'escape',
  return: 'enter',
  comma: ',',
};
const MOD_MAP: Readonly<Record<string, 'ctrl' | 'alt' | 'shift' | 'meta'>> = {
  ctrl: 'ctrl',
  control: 'ctrl',
  alt: 'alt',
  option: 'alt',
  shift: 'shift',
  meta: 'meta',
  cmd: 'meta',
  command: 'meta',
};
const EDITABLE_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT']);

const normalizeKey = (raw: string): string => {
  if (raw === ' ') return 'space';
  const lower = raw.trim().toLowerCase();
  return KEY_ALIASES[lower] ?? lower;
};

export function parseShortcutChord(chord: string): ParsedChord | null {
  const trimmed = chord.trim();
  if (trimmed.length === 0) return null;
  const parts = trimmed.split('+');
  const mods = { ctrl: false, alt: false, shift: false, meta: false };
  let key = '';
  for (let i = 0; i < parts.length; i += 1) {
    const raw = (parts[i] ?? '').trim();
    const token = raw.length > 0 ? raw : i === parts.length - 1 ? '+' : '';
    if (token.length === 0) continue;
    const mod = MOD_MAP[token.toLowerCase()];
    if (mod !== undefined) mods[mod] = true;
    else if (key.length > 0) return null;
    else key = normalizeKey(token);
  }
  return key.length > 0 ? { ...mods, key } : null;
}

export function matchesShortcutEvent(chord: ParsedChord, event: KeyboardEvent): boolean {
  const target = event.target;
  const editable =
    target instanceof HTMLElement &&
    (EDITABLE_TAGS.has(target.tagName) || target.isContentEditable);
  if (editable && !(chord.ctrl || chord.alt || chord.meta) && chord.key !== 'escape') return false;
  return (
    event.ctrlKey === chord.ctrl &&
    event.altKey === chord.alt &&
    event.shiftKey === chord.shift &&
    event.metaKey === chord.meta &&
    normalizeKey(event.key) === chord.key
  );
}

export function matchGlobalShortcut(
  shortcuts: Readonly<Record<ShortcutId, string>>,
  event: KeyboardEvent,
): GlobalShortcutId | null {
  for (const id of GLOBAL_SHORTCUT_IDS) {
    const parsed = parseShortcutChord(shortcuts[id]);
    if (parsed !== null && matchesShortcutEvent(parsed, event)) return id;
  }
  return null;
}
