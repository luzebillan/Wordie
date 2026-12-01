import type { ReactElement } from 'react';

type TitlebarProps = Readonly<{
  isMaximized: boolean;
  onWindowAction: (action: 'minimize' | 'toggle-maximize' | 'close') => void;
  onCheckUpdates: () => void;
}>;

export function Titlebar({
  isMaximized,
  onWindowAction,
  onCheckUpdates,
}: TitlebarProps): ReactElement {
  const win = (action: 'minimize' | 'toggle-maximize' | 'close') => () => {
    onWindowAction(action);
  };
  return (
    <header className="titlebar" data-testid="titlebar">
      <span>Wordie</span>
      <div className="titlebar-controls">
        <button type="button" aria-label="Check for updates" onClick={onCheckUpdates}>
          Check Updates
        </button>
        <button type="button" aria-label="Minimize window" onClick={win('minimize')}>
          -
        </button>
        <button
          type="button"
          aria-label={isMaximized ? 'Restore window' : 'Maximize window'}
          aria-pressed={isMaximized}
          onClick={win('toggle-maximize')}
        >
          {isMaximized ? 'Restore' : 'Maximize'}
        </button>
        <button type="button" aria-label="Close window" onClick={win('close')}>
          x
        </button>
      </div>
    </header>
  );
}
