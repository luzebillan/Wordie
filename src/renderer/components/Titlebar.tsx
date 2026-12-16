import type { ReactElement } from 'react';
import { Download, RefreshCw } from 'lucide-react';
import type { UpdaterBarState } from '../shell/types';

type UpdaterPillAction = 'start-download' | 'cancel-download' | 'quit-and-install';

type TitlebarProps = Readonly<{
  isMaximized: boolean;
  updater?: UpdaterBarState;
  onWindowAction: (action: 'minimize' | 'toggle-maximize' | 'close') => void;
  onUpdaterAction?: (action: UpdaterPillAction) => void;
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
// Windows standard Restore glyph: front 8x8 window at bottom-left (0,2..8,10),
// back 8x8 window peeking out at top-right (2,0..10,8).
const RESTORE_PATH = 'M2 0h8v8H8v2H0V2h2V0zM1 3v6h6V3H1zM3 1v1h5v5h1V1H3z';
const CLOSE_PATH = 'M10 1L9 0 5 4 1 0 0 1l4 4-4 4 1 1 4-4 4 4 1-1-4-4z';

function UpdaterPill({
  updater,
  onAction,
}: Readonly<{
  updater: UpdaterBarState;
  onAction?: ((action: UpdaterPillAction) => void) | undefined;
}>): ReactElement | null {
  if (updater.status === 'idle') return null;

  if (updater.status === 'available') {
    return (
      <button
        type="button"
        data-testid="updater-pill"
        title={`Download Wordie v${updater.version}`}
        onClick={() => {
          onAction?.('start-download');
        }}
        className="h-6 px-2.5 mr-2 rounded-full text-[11px] font-semibold bg-purple-600 hover:bg-purple-700 text-white shadow-xs transition-colors flex items-center gap-1.5 cursor-pointer"
      >
        <Download className="w-3 h-3 shrink-0" aria-hidden="true" />
        <span>v{updater.version} available</span>
      </button>
    );
  }

  if (updater.status === 'downloading') {
    return (
      <button
        type="button"
        data-testid="updater-pill"
        title="Click to cancel download"
        aria-label="Downloading update — click to cancel"
        onClick={() => {
          onAction?.('cancel-download');
        }}
        className="h-6 px-2.5 mr-2 rounded-full text-[11px] font-medium bg-purple-100 hover:bg-purple-200 dark:bg-purple-900/40 dark:hover:bg-purple-900/60 text-purple-800 dark:text-purple-200 border border-purple-200 dark:border-purple-800/70 transition-colors flex items-center gap-2 cursor-pointer"
      >
        <span>Downloading</span>
        <progress
          max={100}
          value={updater.percent}
          aria-label="Download progress"
          className="w-14 h-1.5 rounded-full overflow-hidden accent-purple-600 dark:accent-purple-400"
        />
      </button>
    );
  }

  return (
    <button
      type="button"
      data-testid="updater-pill"
      title={`Restart and install Wordie v${updater.version}`}
      onClick={() => {
        onAction?.('quit-and-install');
      }}
      className="h-6 px-2.5 mr-2 rounded-full text-[11px] font-semibold bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs transition-colors flex items-center gap-1.5 cursor-pointer"
    >
      <RefreshCw className="w-3 h-3 shrink-0" aria-hidden="true" />
      <span>Restart &amp; Update</span>
    </button>
  );
}

export function Titlebar({
  isMaximized,
  updater,
  onWindowAction,
  onUpdaterAction,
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
        {updater !== undefined ? (
          <UpdaterPill updater={updater} onAction={onUpdaterAction} />
        ) : null}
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
