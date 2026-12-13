import { Edit3, Save, X } from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { ReactElement, SyntheticEvent } from 'react';
import type { CardEntity } from '../../shared/contracts/cards';
import type { Result } from '../../shared/contracts/result';
import type { AppSettings } from '../../shared/contracts/settings';
import type { IpcClient } from '../boundary/ipc-client';
import { FORM_ALERT_CLS } from '../new-cards/formHelpers';
import { matchesShortcutEvent, parseShortcutChord } from '../shell/shortcuts';
import { CardEditFields } from './CardEditFields';
import {
  buildUpdateCardInput,
  createEditDraft,
  formatEditError,
  initialEntryNextId,
  isEditDraftDirty,
  type CardEditDraft,
} from './cardEditModel';
import { CARD_KIND_LABELS } from './libraryFilters';
import {
  MODAL_BACKDROP_CLS,
  MODAL_CANCEL_BTN_CLS,
  MODAL_CLOSE_BTN_CLS,
  MODAL_FOOTER_CLS,
  MODAL_HEADER_CLS,
  MODAL_ICON_BADGE_CLS,
  MODAL_PRIMARY_BTN_CLS,
  MODAL_SURFACE_CLS,
} from './modalStyles';
import { useBackdropDismiss } from './useBackdropDismiss';

type CardEditFormProps = Readonly<{
  card: CardEntity;
  client: IpcClient;
  settings: AppSettings | null;
  onReportResult: <T>(result: Result<T>) => void;
  onSaved: (updated: CardEntity) => Promise<void>;
  onClose: () => void;
}>;

function useEditKeyboard(
  submitHint: string,
  saving: boolean,
  onSubmit: () => void,
  onClose: () => void,
): void {
  const submitRef = useRef(onSubmit);
  submitRef.current = onSubmit;
  useEffect(() => {
    const submitChord = parseShortcutChord(submitHint);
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
  }, [submitHint, saving, onClose]);
}

function useCardEditController(props: CardEditFormProps) {
  const { card, client, onReportResult, onSaved } = props;
  const [initialDraft] = useState<CardEditDraft>(() => createEditDraft(card));
  const [draft, setDraft] = useState<CardEditDraft>(() => createEditDraft(card));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isDirty = isEditDraftDirty(initialDraft, draft);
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

  return { draft, setDraft, saving, error, isDirty, allocId, submit };
}

function EditHeader(
  p: Readonly<{ titleId: string; kindLabel: string; saving: boolean; onClose: () => void }>,
): ReactElement {
  return (
    <header className={MODAL_HEADER_CLS}>
      <div className="flex items-center gap-3 min-w-0">
        <div className={MODAL_ICON_BADGE_CLS}>
          <Edit3 className="w-5 h-5" aria-hidden="true" />
        </div>
        <h2
          id={p.titleId}
          className="text-base font-bold text-gray-900 dark:text-white m-0 truncate"
        >
          Edit {p.kindLabel}
        </h2>
      </div>
      <button
        type="button"
        aria-label="Close"
        title="Close (Esc)"
        disabled={p.saving}
        onClick={p.onClose}
        className={MODAL_CLOSE_BTN_CLS}
      >
        <X className="w-5 h-5" aria-hidden="true" />
      </button>
    </header>
  );
}

function EditFooter(
  p: Readonly<{ submitHint: string; saving: boolean; onClose: () => void }>,
): ReactElement {
  return (
    <div className={MODAL_FOOTER_CLS}>
      <span className="text-xs text-gray-400 dark:text-gray-500 mr-auto">
        Save shortcut: {p.submitHint}
      </span>
      <button
        type="button"
        disabled={p.saving}
        onClick={p.onClose}
        className={MODAL_CANCEL_BTN_CLS}
      >
        Cancel
      </button>
      <button type="submit" className={MODAL_PRIMARY_BTN_CLS} disabled={p.saving}>
        <Save className="w-4 h-4" aria-hidden="true" />
        {p.saving ? 'Saving...' : 'Save Changes'}
      </button>
    </div>
  );
}

export function CardEditForm(props: CardEditFormProps): ReactElement {
  const { card, client, settings, onReportResult, onClose } = props;
  const ctrl = useCardEditController(props);
  const titleId = useId();
  const submitHint = settings?.customShortcuts['card.submit'] ?? 'Ctrl+Enter';
  const triggerSubmit = useCallback(() => {
    void ctrl.submit();
  }, [ctrl.submit]);

  useEditKeyboard(submitHint, ctrl.saving, triggerSubmit, onClose);
  const backdropHandlers = useBackdropDismiss(onClose, !ctrl.isDirty && !ctrl.saving);

  return (
    <div
      className={MODAL_BACKDROP_CLS}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      data-testid="card-edit-dialog"
      {...backdropHandlers}
    >
      <div className={MODAL_SURFACE_CLS}>
        <EditHeader
          titleId={titleId}
          kindLabel={CARD_KIND_LABELS[card.kind]}
          saving={ctrl.saving}
          onClose={onClose}
        />
        <form
          className="flex flex-col flex-1 min-h-0"
          aria-label="Edit card form"
          onSubmit={(event: SyntheticEvent<HTMLFormElement>) => {
            event.preventDefault();
            triggerSubmit();
          }}
        >
          <div className="flex-1 overflow-y-auto p-6 space-y-4">
            {ctrl.error !== null ? (
              <div className={FORM_ALERT_CLS} role="alert" data-testid="card-edit-error">
                {ctrl.error}
              </div>
            ) : null}
            <CardEditFields
              draft={ctrl.draft}
              disabled={ctrl.saving}
              client={client}
              onReportResult={onReportResult}
              onChange={ctrl.setDraft}
              allocId={ctrl.allocId}
            />
          </div>
          <EditFooter submitHint={submitHint} saving={ctrl.saving} onClose={onClose} />
        </form>
      </div>
    </div>
  );
}
