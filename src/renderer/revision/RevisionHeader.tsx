import { ArrowLeft, ArrowLeftRight, Edit3, RotateCcw, Shuffle } from 'lucide-react';
import type { ReactElement } from 'react';
import type { RevisionSession } from './useRevisionSession';

const GHOST_BTN_CLS =
  'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium text-gray-600 dark:text-gray-300 bg-white dark:bg-[#1f2028] hover:bg-gray-100 dark:hover:bg-gray-800 border border-gray-200 dark:border-gray-800 shadow-2xs transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed';
const ACTIVE_GHOST_CLS =
  'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold text-purple-700 dark:text-purple-300 bg-purple-50 dark:bg-purple-900/30 border border-purple-200 dark:border-purple-800 shadow-2xs transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed';

export function RevisionToolButton(
  p: Readonly<{
    label: string;
    icon: ReactElement;
    disabled: boolean;
    onClick: () => void;
    active?: boolean;
    ariaPressed?: boolean;
  }>,
): ReactElement {
  return (
    <button
      type="button"
      className={p.active === true ? ACTIVE_GHOST_CLS : GHOST_BTN_CLS}
      aria-pressed={p.ariaPressed}
      disabled={p.disabled}
      onClick={p.onClick}
    >
      {p.icon}
      {p.label}
    </button>
  );
}

function RevisionToolbar(
  p: Readonly<{ rev: RevisionSession; onClear: (() => void) | undefined }>,
): ReactElement {
  const { rev, onClear } = p;
  const dis = rev.s.busy || rev.s.editing;
  const [q, h, noCard] = [rev.s.queue.length, rev.s.history.length, rev.activeCard === undefined];
  const flipDir = () => {
    rev.setS((x) => ({ ...x, reversed: !x.reversed, revealed: false }));
  };
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <RevisionToolButton
        label={rev.s.reversed ? 'EN -> ZH' : 'ZH -> EN'}
        icon={<ArrowLeftRight className="w-3.5 h-3.5" aria-hidden="true" />}
        disabled={rev.s.editing}
        active={rev.s.reversed}
        ariaPressed={rev.s.reversed}
        onClick={flipDir}
      />
      <RevisionToolButton
        label="Shuffle"
        icon={<Shuffle className="w-3.5 h-3.5" aria-hidden="true" />}
        disabled={q < 2 || dis}
        onClick={rev.shuffle}
      />
      <RevisionToolButton
        label="Undo"
        icon={<RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />}
        disabled={h === 0 || dis}
        onClick={rev.undo}
      />
      <RevisionToolButton
        label="Edit Card"
        icon={<Edit3 className="w-3.5 h-3.5" aria-hidden="true" />}
        disabled={noCard || dis}
        onClick={rev.edit}
      />
      {rev.isDrill && onClear !== undefined ? (
        <RevisionToolButton
          label="Back to Due Queue"
          icon={<ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />}
          disabled={rev.s.busy}
          onClick={onClear}
        />
      ) : null}
    </div>
  );
}

export function RevisionHeader(
  p: Readonly<{ rev: RevisionSession; onClear: (() => void) | undefined }>,
): ReactElement {
  const { rev, onClear } = p;
  const pct = rev.totalCount > 0 ? Math.round((rev.s.done / rev.totalCount) * 100) : 0;
  return (
    <header className="w-full space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 flex-wrap">
          <h1 className="text-xl font-bold tracking-normal leading-tight text-gray-900 dark:text-white m-0">
            {rev.isDrill ? 'Revision Drill' : 'Revision'}
          </h1>
          <span
            className="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold bg-gray-100 dark:bg-[#1f2028] text-gray-600 dark:text-gray-300 border border-gray-200 dark:border-gray-800"
            data-testid="revision-remaining"
          >
            {`Remaining: ${String(rev.s.queue.length)}`}
          </span>
          <span className="text-xs font-medium text-gray-400 dark:text-gray-500">
            {`Reviewed ${String(rev.s.done)}`}
          </span>
        </div>
        <RevisionToolbar rev={rev} onClear={onClear} />
      </div>
      <div
        className="w-full h-1.5 bg-gray-200 dark:bg-gray-800 rounded-full overflow-hidden"
        role="progressbar"
        aria-label="Session progress"
        aria-valuemin={0}
        aria-valuemax={rev.totalCount}
        aria-valuenow={rev.s.done}
      >
        <div
          className="h-full bg-gray-800 dark:bg-gray-200 rounded-full transition-all duration-300"
          style={{ width: `${String(pct)}%` }}
        />
      </div>
    </header>
  );
}
