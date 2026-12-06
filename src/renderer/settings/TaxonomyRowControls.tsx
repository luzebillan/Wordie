import type { ReactElement } from 'react';

type RowActionButtonsProps = Readonly<{
  scopeLabel: string;
  migrateButtonText: string;
  deleteButtonText: string;
  disableUp: boolean;
  disableDown: boolean;
  disabled: boolean;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onToggleMigrate: () => void;
  onRequestDelete: () => void;
}>;

export function RowActionButtons(props: RowActionButtonsProps): ReactElement {
  return (
    <div className="row-gap">
      <button
        type="button"
        aria-label={`Move ${props.scopeLabel} up`}
        disabled={props.disabled || props.disableUp}
        onClick={props.onMoveUp}
      >
        Up
      </button>
      <button
        type="button"
        aria-label={`Move ${props.scopeLabel} down`}
        disabled={props.disabled || props.disableDown}
        onClick={props.onMoveDown}
      >
        Down
      </button>
      <button
        type="button"
        aria-label={`Migrate ${props.scopeLabel}`}
        disabled={props.disabled}
        onClick={props.onToggleMigrate}
      >
        {props.migrateButtonText}
      </button>
      <button
        type="button"
        className="btn-danger"
        aria-label={`Delete ${props.scopeLabel}`}
        disabled={props.disabled}
        onClick={props.onRequestDelete}
      >
        {props.deleteButtonText}
      </button>
    </div>
  );
}
