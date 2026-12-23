import { ArrowLeft, Shuffle } from 'lucide-react';
import type { ReactElement } from 'react';
import { retryable } from './revisionModel';
import type { RevisionSession } from './useRevisionSession';

const GHOST_BTN_CLS =
  'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium text-gray-600 dark:text-gray-300 bg-white dark:bg-[#1f2028] hover:bg-gray-100 dark:hover:bg-gray-800 border border-gray-200 dark:border-gray-800 shadow-2xs transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed';
export function RevisionToolButton(
  p: Readonly<{
    label: string;
    icon: ReactElement;
    disabled: boolean;
    onClick: () => void;
  }>,
): ReactElement {
  return (
    <button type="button" className={GHOST_BTN_CLS} disabled={p.disabled} onClick={p.onClick}>
      {p.icon}
      {p.label}
    </button>
  );
}

export function RevisionHeader({
  rev,
  onClear,
}: Readonly<{ rev: RevisionSession; onClear: (() => void) | undefined }>): ReactElement {
  const { queue, done } = rev.s;
  const second = queue.filter((c) => c.state === 1 || c.state === 3).length;
  const width = (n: number) => String((100 * n) / Math.max(1, rev.totalCount)) + '%';
  return (
    <header className="w-full space-y-2.5">
      <h1 className="sr-only">Revision</h1>
      <div className="flex items-center gap-3">
        <div className="flex-1 flex flex-wrap justify-center items-center gap-x-6 gap-y-2 text-xs font-medium text-gray-500 dark:text-gray-400">
          <span>● Reviewed {done}</span>
          <span>
            <span className="text-red-400">●</span> Second Review {second}
          </span>
          <span>
            <span className="text-gray-300">●</span> To Review {queue.length - second}
          </span>
          <span className="sr-only" data-testid="revision-remaining">
            Remaining: {queue.length}
          </span>
          <ClozeProgress rev={rev} />
        </div>
        {rev.isDrill && onClear ? (
          <RevisionToolButton
            label="Back to Due Queue"
            icon={<ArrowLeft size={14} />}
            disabled={rev.s.busy}
            onClick={onClear}
          />
        ) : (
          <button
            type="button"
            title="Shuffle"
            aria-label="Shuffle"
            className="p-2 rounded-full border border-gray-200 dark:border-gray-700 text-gray-400 hover:text-purple-600 disabled:opacity-40"
            disabled={queue.length < 2 || rev.s.busy || rev.s.editing}
            onClick={rev.shuffle}
          >
            <Shuffle size={14} />
          </button>
        )}
      </div>
      <div
        role="progressbar"
        aria-label="Session progress"
        aria-valuemin={0}
        aria-valuemax={rev.totalCount}
        aria-valuenow={done}
        className="flex h-1.5 rounded-full overflow-hidden bg-gray-200 dark:bg-gray-800"
      >
        <div
          className="bg-gray-800 dark:bg-gray-200 transition-all"
          style={{ width: width(done) }}
        />
        <div className="bg-red-400 transition-all" style={{ width: width(second) }} />
      </div>
    </header>
  );
}
function ClozeProgress({ rev }: Readonly<{ rev: RevisionSession }>) {
  const { queue } = rev.s;
  const exercises = queue.filter((c) => c.kind === 'useful_expression');
  const count = (status: 'ready' | 'failed') =>
    exercises.filter((c) => rev.c.st.entries[c.id]?.status === status).length;
  const failed = count('failed');
  const retryCount = exercises.filter((c) => retryable(rev.c.st.entries[c.id])).length;
  return exercises.length > 0 ? (
    <span
      title={
        failed > 0
          ? String(retryCount) +
            ' retryable, ' +
            String(failed - retryCount) +
            ' without a corpus match'
          : undefined
      }
      className="rounded-full bg-purple-50 text-purple-700 dark:bg-purple-950 dark:text-purple-300 px-3 py-1"
    >
      Prompts {count('ready')}/{exercises.length}
      {failed > 0 ? ' (' + String(failed) + ' failed)' : ''}
      {retryCount > 0 && !rev.c.st.paused ? (
        <button
          type="button"
          className="ml-2 underline font-semibold"
          disabled={rev.s.busy || rev.s.editing}
          onClick={rev.c.retryFailed}
        >
          Retry failed
        </button>
      ) : null}
    </span>
  ) : null;
}
