import type { ReactElement } from 'react';
import { RefreshCw } from 'lucide-react';

type TitlebarProps = Readonly<{
  isMaximized: boolean;
  onWindowAction: (action: 'minimize' | 'toggle-maximize' | 'close') => void;
  onCheckUpdates: () => void;
}>;

const WIN_BTN_CLASS =
  'h-full w-[46px] hover:bg-black/5 dark:hover:bg-white/10 text-gray-600 hover:text-gray-900 dark:text-gray-400 dark:hover:text-gray-100 transition-colors flex items-center justify-center';

function Glyph({ d }: Readonly<{ d: string }>): ReactElement {
  return (
    <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
      <path fill="currentColor" d={d} />
    </svg>
  );
}

const MIN_PATH = 'M0 4h10v1H0z';
const MAX_PATH = 'M0 0h10v10H0V0zm1 1v8h8V1H1z';
const RESTORE_PATH = 'M2 0h8v8H2V0zm1 1v6h6V1H3zM0 2h2v1H1v6h6V8h1v2H0V2z';
const CLOSE_PATH = 'M10 1L9 0 5 4 1 0 0 1l4 4-4 4 1 1 4-4 4 4 1-1-4-4z';

export function Titlebar({
  isMaximized,
  onWindowAction,
  onCheckUpdates,
}: TitlebarProps): ReactElement {
  const win = (action: 'minimize' | 'toggle-maximize' | 'close') => () => {
    onWindowAction(action);
  };
  return (
    <header
      className="titlebar-drag h-10 w-full bg-transparent flex justify-between items-center fixed top-0 left-0 right-0 z-[9999]"
      data-testid="titlebar"
    >
      <div className="flex-1" />
      <div className="titlebar-no-drag flex h-full items-center">
        <button
          type="button"
          aria-label="Check for updates"
          title="Check for updates"
          onClick={onCheckUpdates}
          className="h-full px-3 gap-1.5 hover:bg-black/5 dark:hover:bg-white/10 text-gray-400 hover:text-gray-700 dark:text-gray-500 dark:hover:text-gray-200 transition-colors flex items-center justify-center text-[11px] font-medium"
        >
          <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Check Updates</span>
        </button>
        <button
          type="button"
          aria-label="Minimize window"
          title="Minimize"
          onClick={win('minimize')}
          className={WIN_BTN_CLASS}
        >
          <Glyph d={MIN_PATH} />
        </button>
        <button
          type="button"
          aria-label={isMaximized ? 'Restore window' : 'Maximize window'}
          aria-pressed={isMaximized}
          title={isMaximized ? 'Restore Down' : 'Maximize'}
          onClick={win('toggle-maximize')}
          className={WIN_BTN_CLASS}
        >
          <Glyph d={isMaximized ? RESTORE_PATH : MAX_PATH} />
        </button>
        <button
          type="button"
          aria-label="Close window"
          title="Close"
          onClick={win('close')}
          className="h-full w-[46px] hover:bg-red-500 hover:text-white text-gray-600 dark:text-gray-400 transition-colors flex items-center justify-center"
        >
          <Glyph d={CLOSE_PATH} />
        </button>
      </div>
    </header>
  );
}
