import type { DomainError } from '../../shared/contracts/errors';
import type { AppSettings, PromptId, ShortcutId } from '../../shared/contracts/settings';
import { matchesShortcutEvent, parseShortcutChord } from '../shell/shortcuts';
import type { SettingsSlotProps, SettingsTabId } from '../shell/types';

export const formatSettingsError = (error: DomainError): string =>
  `[${error.code}] ${error.message}`;

export type { SettingsTabId };
export type SettingsTabBaseProps = Pick<
  SettingsSlotProps,
  'client' | 'settings' | 'onSettingsSaved' | 'onReportResult' | 'onNotify'
>;

export const SETTINGS_TABS: readonly (readonly [SettingsTabId, string])[] = [
  ['general', 'General'],
  ['api', 'AI & Models'],
  ['prompts', 'Prompts'],
  ['shortcuts', 'Shortcuts'],
  ['taxonomy', 'Taxonomy'],
  ['data', 'Data'],
  ['developer', 'Developer'],
  ['about', 'About'],
];
export const THEME_OPTIONS: readonly (readonly [AppSettings['theme'], string])[] = [
  ['system', 'System'],
  ['light', 'Light'],
  ['dark', 'Dark'],
];
export const THEME_COLOR_OPTIONS: readonly (readonly [string, string])[] = [
  ['monochrome', 'Monochrome'],
  ['violet', 'Violet'],
  ['indigo', 'Indigo'],
  ['emerald', 'Emerald'],
];
export const PROMPT_ITEMS: readonly (readonly [PromptId, string])[] = [
  ['generate-expression', 'Generate Useful Expression'],
  ['generate-daily-word', 'Generate Daily Word'],
  ['generate-glossary', 'Generate Glossary'],
  ['generate-ready-version', 'Generate Ready Version'],
  ['generate-revision-cloze', 'Generate Revision Cloze'],
  ['practice-pure-listener', 'Practice: Pure Listener'],
  ['practice-ai-version', 'Practice: AI Version'],
  ['rewrite-pass-a', 'Rewrite: Pass A (Auto-Correct)'],
  ['refine-draft-matches', 'New Cards: Refine Matches'],
  ['rewrite-pass-b', 'Rewrite: Pass B (Vocabulary Polish)'],
];
export const SHORTCUT_ITEMS: readonly (readonly [ShortcutId, string])[] = [
  ['nav.newCards', 'Open New Cards'],
  ['nav.library', 'Open Library'],
  ['nav.revision', 'Open Revision'],
  ['nav.practice', 'Open Practice'],
  ['nav.search', 'Focus Quick Search'],
  ['nav.settings', 'Toggle Settings'],
  ['modal.close', 'Close Modal'],
  ['card.submit', 'Submit Card Form'],
  ['card.clear', 'Clear Card Form'],
  ['card.new', 'Quick New Card'],
  ['practice.clear', 'Clear Practice Draft'],
  ['revision.flip', 'Revision: Flip / Good'],
  ['revision.forget', 'Revision: Forgot'],
  ['revision.hard', 'Revision: Hard'],
  ['revision.easy', 'Revision: Easy'],
  ['revision.undo', 'Revision: Undo'],
  ['revision.shuffle', 'Revision: Shuffle'],
  ['revision.edit', 'Revision: Inline Edit'],
  ['revision.save', 'Revision: Save Edit'],
  ['revision.cancel', 'Revision: Cancel Edit'],
  ['tab.usefulExpressions', 'Tab: Useful Expressions'],
  ['tab.dailyWords', 'Tab: Daily Words'],
  ['tab.glossary', 'Tab: Glossary'],
  ['tab.readyVersions', 'Tab: Ready Versions'],
];

const MOD_KEYS = new Set(['Control', 'Shift', 'Alt', 'Meta', 'AltGraph', 'Dead', 'Unidentified']);

export const parseTheme = (raw: string): AppSettings['theme'] | null =>
  THEME_OPTIONS.find(([v]) => v === raw)?.[0] ?? null;
export const parsePromptId = (raw: string): PromptId | null =>
  PROMPT_ITEMS.find(([id]) => id === raw)?.[0] ?? null;

export function formatChordFromEvent(event: KeyboardEvent): string | null {
  if (MOD_KEYS.has(event.key)) return null;
  const trimmed = event.key === ' ' || event.key === 'Spacebar' ? 'Space' : event.key.trim();
  if (trimmed.length === 0) return null;
  const parts = [
    ...(event.ctrlKey ? ['Ctrl'] : []),
    ...(event.altKey ? ['Alt'] : []),
    ...(event.shiftKey ? ['Shift'] : []),
    ...(event.metaKey ? ['Meta'] : []),
    trimmed.length === 1 ? trimmed.toUpperCase() : trimmed,
  ];
  const chord = parts.join('+');
  const parsed = parseShortcutChord(chord);
  return parsed !== null && matchesShortcutEvent(parsed, event) ? chord : null;
}

export async function saveSettingsPatch(
  props: SettingsTabBaseProps,
  patch: Partial<AppSettings>,
  successMessage: string,
): Promise<string | null> {
  const res = await props.client.invoke('save-settings', patch);
  props.onReportResult(res);
  if (!res.ok) return `[${res.error.code}] ${res.error.message}`;
  props.onSettingsSaved(res.value);
  props.onNotify('info', successMessage);
  return null;
}
