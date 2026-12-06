import { useCallback, useEffect, useState, type ReactElement } from 'react';
import type { ShortcutId } from '../../shared/contracts/settings';
import {
  formatChordFromEvent,
  saveSettingsPatch,
  SHORTCUT_ITEMS,
  type SettingsTabBaseProps,
} from './constants';

type ShortcutsTabProps = SettingsTabBaseProps &
  Readonly<{ defaultShortcuts: Readonly<Record<ShortcutId, string>> | null }>;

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

export function ShortcutsSettingsTab(props: ShortcutsTabProps): ReactElement {
  const rec = useShortcutRecorder(props);
  const active = SHORTCUT_ITEMS.find(([id]) => id === rec.recordingId)?.[1] ?? null;
  return (
    <div className="col-gap">
      {rec.errorText !== null ? (
        <div className="modal-alert" role="alert">
          {rec.errorText}
        </div>
      ) : null}
      <div className="row-between">
        <p role="status" data-testid="shortcut-recorder-status">
          {active !== null
            ? `Press a key combination for "${active}", or press Escape to cancel.`
            : 'Click Record next to any action to assign a new key combination.'}
        </p>
        <button
          type="button"
          disabled={rec.busy || props.defaultShortcuts === null}
          onClick={rec.onResetAll}
        >
          Reset to Defaults
        </button>
      </div>
      <ul className="settings-shortcut-list col-gap">
        {SHORTCUT_ITEMS.map(([id, label]) => {
          const isRec = rec.recordingId === id;
          return (
            <li key={id} className="settings-shortcut-row row-between">
              <span>{label}</span>
              <div className="row-gap">
                <kbd className="settings-kbd" data-testid={`shortcut-chord-${id}`}>
                  {props.settings.customShortcuts[id]}
                </kbd>
                <button
                  type="button"
                  aria-label={isRec ? `Cancel recording ${label}` : `Record ${label}`}
                  disabled={!isRec && rec.busy}
                  onClick={() => {
                    rec.setRecordingId(isRec ? null : id);
                  }}
                >
                  {isRec ? 'Cancel' : 'Record'}
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
