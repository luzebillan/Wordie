import { AlertTriangle, RotateCcw } from 'lucide-react';
import { useCallback, useEffect, useState, type ReactElement } from 'react';
import type { ShortcutId } from '../../shared/contracts/settings';
import {
  formatChordFromEvent,
  saveSettingsPatch,
  SHORTCUT_ITEMS,
  type SettingsTabBaseProps,
} from './constants';
import {
  SETTINGS_ALERT_CLS,
  SETTINGS_ROW_BTN_CLS,
  SETTINGS_SECONDARY_BTN_CLS,
  SETTINGS_SECTION_HEADER_CLS,
} from './settingsStyles';

type ShortcutsTabProps = SettingsTabBaseProps &
  Readonly<{ defaultShortcuts: Readonly<Record<ShortcutId, string>> | null }>;

const KBD_IDLE_CLS =
  'inline-flex items-center px-2.5 py-1 rounded-lg font-mono text-xs font-semibold bg-white dark:bg-[#1f2028] text-gray-800 dark:text-gray-200 border border-gray-300 dark:border-gray-700 shadow-2xs';
const KBD_REC_CLS =
  'inline-flex items-center px-2.5 py-1 rounded-lg font-mono text-xs font-semibold border-2 border-dashed border-purple-500 bg-purple-50 dark:bg-purple-900/30 text-purple-700 dark:text-purple-300 animate-pulse';

const isBareEscape = (e: KeyboardEvent): boolean =>
  e.key === 'Escape' && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey;

function useShortcutRecorder(props: ShortcutsTabProps) {
  const { client, settings, onSettingsSaved, onReportResult, onNotify, defaultShortcuts } = props;
  const [recordingId, setRecordingId] = useState<ShortcutId | null>(null);
  const [busy, setBusy] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);

  const persist = useCallback(
    (next: Record<ShortcutId, string>, msg: string) => {
      setBusy(true);
      setErrorText(null);
      const base = { client, settings, onSettingsSaved, onReportResult, onNotify };
      void saveSettingsPatch(base, { customShortcuts: next }, msg).then((err) => {
        setBusy(false);
        setErrorText(err);
      });
    },
    [client, settings, onSettingsSaved, onReportResult, onNotify],
  );

  useEffect(() => {
    if (recordingId === null) return;
    const onKeyDown = (event: KeyboardEvent): void => {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (isBareEscape(event)) {
        setRecordingId(null);
        return;
      }
      const chord = formatChordFromEvent(event);
      if (chord === null) return;
      const targetId = recordingId;
      setRecordingId(null);
      persist({ ...settings.customShortcuts, [targetId]: chord }, `Updated shortcut to ${chord}.`);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [recordingId, settings.customShortcuts, persist]);

  const onResetAll = () => {
    if (busy || defaultShortcuts === null) return;
    setRecordingId(null);
    persist({ ...defaultShortcuts }, 'All shortcuts reset to defaults.');
  };
  return { recordingId, setRecordingId, busy, errorText, onResetAll };
}

function ShortcutRow(
  p: Readonly<{
    id: ShortcutId;
    label: string;
    chord: string;
    isRec: boolean;
    busy: boolean;
    onToggle: () => void;
  }>,
): ReactElement {
  return (
    <li
      className={`px-4 py-2.5 flex items-center justify-between gap-4 transition-colors ${
        p.isRec ? 'bg-purple-50/70 dark:bg-purple-950/25' : ''
      }`}
    >
      <span className="text-sm font-medium text-gray-800 dark:text-gray-200 truncate">
        {p.label}
      </span>
      <div className="flex items-center gap-2 shrink-0">
        <kbd
          className={p.isRec ? KBD_REC_CLS : KBD_IDLE_CLS}
          data-testid={`shortcut-chord-${p.id}`}
        >
          {p.chord}
        </kbd>
        <button
          type="button"
          aria-label={
            p.id === 'modal.close'
              ? 'Fixed Escape'
              : p.isRec
                ? `Cancel recording ${p.label}`
                : `Record ${p.label}`
          }
          disabled={p.id === 'modal.close' || (!p.isRec && p.busy)}
          onClick={p.onToggle}
          className={SETTINGS_ROW_BTN_CLS}
        >
          {p.id === 'modal.close' ? 'Fixed' : p.isRec ? 'Cancel' : 'Record'}
        </button>
      </div>
    </li>
  );
}

function ShortcutsHeader(
  p: Readonly<{ active: string | null; disableReset: boolean; onResetAll: () => void }>,
): ReactElement {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-gray-200/70 dark:border-gray-800">
      <div className="space-y-1 min-w-0">
        <div className={SETTINGS_SECTION_HEADER_CLS}>
          <span className="w-2 h-2 rounded-full bg-purple-500" aria-hidden="true" />
          <span>Shortcuts Configuration</span>
        </div>
        <p
          role="status"
          data-testid="shortcut-recorder-status"
          className="text-xs text-gray-500 dark:text-gray-400"
        >
          {p.active !== null
            ? `Press a key combination for "${p.active}", or press Escape to cancel.`
            : 'Click Record next to any action to assign a new key combination.'}
        </p>
      </div>
      <button
        type="button"
        disabled={p.disableReset}
        onClick={p.onResetAll}
        className={SETTINGS_SECONDARY_BTN_CLS}
      >
        <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
        <span>Reset to Defaults</span>
      </button>
    </div>
  );
}

export function ShortcutsSettingsTab(props: ShortcutsTabProps): ReactElement {
  const rec = useShortcutRecorder(props);
  const active = SHORTCUT_ITEMS.find(([id]) => id === rec.recordingId)?.[1] ?? null;

  return (
    <div className="space-y-4">
      {rec.errorText !== null ? (
        <div className={SETTINGS_ALERT_CLS} role="alert">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{rec.errorText}</span>
        </div>
      ) : null}
      <ShortcutsHeader
        active={active}
        disableReset={rec.busy || props.defaultShortcuts === null}
        onResetAll={rec.onResetAll}
      />
      <div className="rounded-xl bg-gray-50/60 dark:bg-black/20 border border-gray-200/70 dark:border-gray-800 overflow-hidden">
        <div className="grid grid-cols-[1fr_auto] gap-4 px-4 py-2 bg-gray-100/70 dark:bg-white/[0.03] border-b border-gray-200/70 dark:border-gray-800 text-[11px] font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400">
          <span>Action</span>
          <span>Shortcut</span>
        </div>
        <ul className="divide-y divide-gray-200/60 dark:divide-gray-800/80 list-none m-0 p-0">
          {SHORTCUT_ITEMS.map(([id, label]) => (
            <ShortcutRow
              key={id}
              id={id}
              label={label}
              chord={props.settings.customShortcuts[id]}
              isRec={rec.recordingId === id}
              busy={rec.busy}
              onToggle={() => {
                rec.setRecordingId(rec.recordingId === id ? null : id);
              }}
            />
          ))}
        </ul>
      </div>
    </div>
  );
}
