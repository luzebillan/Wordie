import { ArrowDown, ArrowUp, Trash2 } from 'lucide-react';
import type { ReactElement } from 'react';
import { SETTINGS_ROW_BTN_CLS, SETTINGS_ROW_DANGER_BTN_CLS } from './settingsStyles';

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
    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
      <button
        type="button"
        aria-label={`Move ${props.scopeLabel} up`}
        title="Move up"
        disabled={props.disabled || props.disableUp}
        onClick={props.onMoveUp}
        className={SETTINGS_ROW_BTN_CLS}
      >
        <ArrowUp className="w-3.5 h-3.5" aria-hidden="true" />
      </button>
      <button
        type="button"
        aria-label={`Move ${props.scopeLabel} down`}
        title="Move down"
        disabled={props.disabled || props.disableDown}
        onClick={props.onMoveDown}
        className={SETTINGS_ROW_BTN_CLS}
      >
        <ArrowDown className="w-3.5 h-3.5" aria-hidden="true" />
      </button>
      <button
        type="button"
        aria-label={`Migrate ${props.scopeLabel}`}
        disabled={props.disabled}
        onClick={props.onToggleMigrate}
        className={SETTINGS_ROW_BTN_CLS}
      >
        {props.migrateButtonText}
      </button>
      <button
        type="button"
        aria-label={`Delete ${props.scopeLabel}`}
        disabled={props.disabled}
        onClick={props.onRequestDelete}
        className={SETTINGS_ROW_DANGER_BTN_CLS}
      >
        <Trash2 className="w-3 h-3" aria-hidden="true" />
        <span>{props.deleteButtonText}</span>
      </button>
    </div>
  );
}
