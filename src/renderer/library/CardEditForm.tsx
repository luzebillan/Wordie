import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { ReactElement, SyntheticEvent } from 'react';
import type { CardEntity } from '../../shared/contracts/cards';
import type { Result } from '../../shared/contracts/result';
import type { AppSettings } from '../../shared/contracts/settings';
import type { IpcClient } from '../boundary/ipc-client';
import { matchesShortcutEvent, parseShortcutChord } from '../shell/shortcuts';
import { CardEditFields } from './CardEditFields';
import {
  buildUpdateCardInput,
  createEditDraft,
  formatEditError,
  initialEntryNextId,
  type CardEditDraft,
} from './cardEditModel';
import { CARD_KIND_LABELS } from './libraryFilters';

type CardEditFormProps = Readonly<{
  card: CardEntity;
  client: IpcClient;
  settings: AppSettings | null;
  onReportResult: <T>(result: Result<T>) => void;
  onSaved: (updated: CardEntity) => Promise<void>;
  onClose: () => void;
}>;

function useEditKeyboard(
  settings: AppSettings | null,
  saving: boolean,
  onSubmit: () => void,
  onClose: () => void,
): void {
  const submitRef = useRef(onSubmit);
  submitRef.current = onSubmit;
  useEffect(() => {
    const submitChord = parseShortcutChord(
      settings?.customShortcuts['card.submit'] ?? 'Ctrl+Enter',
    );
    const onKeyDown = (event: KeyboardEvent): void => {
      // Do not bail on defaultPrevented: useAppShell also handles Escape.
      if (event.key === 'Escape' && !saving) {
        onClose();
        return;
      }
      if (submitChord !== null && matchesShortcutEvent(submitChord, event)) {
        event.preventDefault();
        submitRef.current();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [settings, saving, onClose]);
}

function useCardEditController(props: CardEditFormProps) {
  const { card, client, onReportResult, onSaved } = props;
  const [draft, setDraft] = useState<CardEditDraft>(() => createEditDraft(card));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const nextIdRef = useRef(initialEntryNextId(draft));
  const mountedRef = useRef(true);
  const isMounted = () => mountedRef.current;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const allocId = useCallback(() => {
    const id = nextIdRef.current;
    nextIdRef.current += 1;
    return id;
  }, []);

  const submit = useCallback(async (): Promise<void> => {
    if (saving) return;
    const built = buildUpdateCardInput(card.id, draft);
    if (!built.ok) {
      setError(formatEditError(built.error));
      return;
    }
    setSaving(true);
    setError(null);
    const res = await client.invoke('update-card', built.value);
    if (!isMounted()) return;
    onReportResult(res);
    if (!res.ok) {
      setSaving(false);
      setError(formatEditError(res.error));
      return;
    }
    await onSaved(res.value);
    if (isMounted()) setSaving(false);
  }, [saving, card.id, draft, client, onReportResult, onSaved]);

  return { draft, setDraft, saving, error, allocId, submit };
}

export function CardEditForm(props: CardEditFormProps): ReactElement {
  const { card, client, settings, onReportResult, onClose } = props;
  const ctrl = useCardEditController(props);
  const titleId = useId();
  const triggerSubmit = useCallback(() => {
    void ctrl.submit();
  }, [ctrl.submit]);

  useEditKeyboard(settings, ctrl.saving, triggerSubmit, onClose);

  const handleFormSubmit = (event: SyntheticEvent<HTMLFormElement>): void => {
    event.preventDefault();
    triggerSubmit();
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      data-testid="card-edit-dialog"
    >
      <div className="modal-card card-edit-dialog col-gap">
        <header className="modal-header row-between">
          <h2 id={titleId}>Edit {CARD_KIND_LABELS[card.kind]}</h2>
          <button type="button" disabled={ctrl.saving} onClick={onClose}>
            Close
          </button>
        </header>
        {ctrl.error !== null ? (
          <div className="modal-alert" role="alert" data-testid="card-edit-error">
            {ctrl.error}
          </div>
        ) : null}
        <form className="modal-form" aria-label="Edit card form" onSubmit={handleFormSubmit}>
          <CardEditFields
            draft={ctrl.draft}
            disabled={ctrl.saving}
            client={client}
            onReportResult={onReportResult}
            onChange={ctrl.setDraft}
            allocId={ctrl.allocId}
          />
          <div className="modal-actions row-gap">
            <button type="submit" className="btn-primary" disabled={ctrl.saving}>
              {ctrl.saving ? 'Saving...' : 'Save Changes'}
            </button>
            <button type="button" disabled={ctrl.saving} onClick={onClose}>
              Cancel
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
