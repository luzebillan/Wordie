import { useEffect, useId, type ReactElement } from 'react';

type ConfirmDialogProps = Readonly<{
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}>;

export function ConfirmDialog(p: ConfirmDialogProps): ReactElement {
  const { confirmLabel = 'Confirm', cancelLabel = 'Cancel', busy = false, onCancel } = p;
  const titleId = useId();
  const descId = useId();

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
      className="modal-backdrop"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={descId}
    >
      <div className="modal-card col-gap">
        <header className="modal-header row-between">
          <h2 id={titleId}>{p.title}</h2>
        </header>
        <p id={descId}>{p.description}</p>
        <div className="modal-actions row-gap">
          <button type="button" disabled={busy} onClick={onCancel}>
            {cancelLabel}
          </button>
          <button type="button" className="btn-danger" disabled={busy} onClick={p.onConfirm}>
            {busy ? 'Working...' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
