import { AlertTriangle, X } from 'lucide-react';
import { useEffect, useId, useRef, type ReactElement } from 'react';
import {
  MODAL_ALERT_BACKDROP_CLS,
  MODAL_CANCEL_BTN_CLS,
  MODAL_CLOSE_BTN_CLS,
  MODAL_COMPACT_CLS,
  MODAL_DANGER_BTN_CLS,
  MODAL_FOOTER_CLS,
  MODAL_HEADER_CLS,
} from '../library/modalStyles';

type ConfirmDialogProps = Readonly<{
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}>;

function DialogHeader(
  p: Readonly<{ titleId: string; title: string; busy: boolean; onCancel: () => void }>,
): ReactElement {
  return (
    <header className={MODAL_HEADER_CLS}>
      <div className="flex items-center gap-3 min-w-0">
        <div className="p-2 rounded-xl bg-red-50 dark:bg-red-950/40 text-red-600 dark:text-red-400 shrink-0">
          <AlertTriangle className="w-5 h-5" aria-hidden="true" />
        </div>
        <h2
          id={p.titleId}
          className="text-base font-bold text-gray-900 dark:text-white m-0 truncate"
        >
          {p.title}
        </h2>
      </div>
      <button
        type="button"
        aria-label="Close"
        disabled={p.busy}
        onClick={p.onCancel}
        className={MODAL_CLOSE_BTN_CLS}
      >
        <X className="w-4 h-4" aria-hidden="true" />
      </button>
    </header>
  );
}

function DialogFooter(
  p: Readonly<{
    cancelLabel: string;
    confirmLabel: string;
    busy: boolean;
    onCancel: () => void;
    onConfirm: () => void;
  }>,
): ReactElement {
  return (
    <div className={MODAL_FOOTER_CLS}>
      <button type="button" disabled={p.busy} onClick={p.onCancel} className={MODAL_CANCEL_BTN_CLS}>
        {p.cancelLabel}
      </button>
      <button
        type="button"
        disabled={p.busy}
        onClick={p.onConfirm}
        className={MODAL_DANGER_BTN_CLS}
      >
        {p.busy ? 'Working...' : p.confirmLabel}
      </button>
    </div>
  );
}

export function ConfirmDialog(p: ConfirmDialogProps): ReactElement {
  const { confirmLabel = 'Confirm', cancelLabel = 'Cancel', busy = false, onCancel } = p;
  const titleId = useId();
  const descId = useId();
  const backdropPressedRef = useRef(false);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      // Do not bail on defaultPrevented: useAppShell also handles Escape.
      if (event.key === 'Escape' && !busy) onCancel();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [busy, onCancel]);

  return (
    <div
      className={MODAL_ALERT_BACKDROP_CLS}
      role="alertdialog"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={descId}
      onPointerDown={(event) => {
        backdropPressedRef.current = event.target === event.currentTarget && !busy;
      }}
      onPointerUp={(event) => {
        const shouldClose =
          backdropPressedRef.current && event.target === event.currentTarget && !busy;
        backdropPressedRef.current = false;
        if (shouldClose) onCancel();
      }}
      onPointerCancel={() => {
        backdropPressedRef.current = false;
      }}
    >
      <div className={MODAL_COMPACT_CLS}>
        <DialogHeader titleId={titleId} title={p.title} busy={busy} onCancel={onCancel} />
        <div className="p-6 overflow-y-auto">
          <p id={descId} className="text-sm text-gray-600 dark:text-gray-300 leading-relaxed m-0">
            {p.description}
          </p>
        </div>
        <DialogFooter
          cancelLabel={cancelLabel}
          confirmLabel={confirmLabel}
          busy={busy}
          onCancel={onCancel}
          onConfirm={p.onConfirm}
        />
      </div>
    </div>
  );
}
