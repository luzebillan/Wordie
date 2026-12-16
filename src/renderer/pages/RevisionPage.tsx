import { AlertTriangle, CheckCircle2, Loader2, RefreshCw, RotateCcw } from 'lucide-react';
import type { ReactElement } from 'react';
import type { ReviewRating } from '../../shared/contracts/ipc';
import { FORM_ALERT_CLS } from '../new-cards/formHelpers';
import { RevisionHeader, RevisionToolButton } from '../revision/RevisionHeader';
import { RevisionInlineEdit } from '../revision/RevisionInlineEdit';
import { RevisionCardFace } from '../revision/RevisionViews';
import { formatRevisionError } from '../revision/revisionModel';
import { useRevisionSession, type RevisionSession } from '../revision/useRevisionSession';
import type { PageSlotProps } from '../shell/types';

const GRADE_BASE =
  'px-5 py-2.5 rounded-full text-sm font-bold transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed';
const GRADES: ReadonlyArray<readonly [ReviewRating, string, string]> = [
  [
    'forgot',
    'Forgot (F)',
    `${GRADE_BASE} bg-red-50 hover:bg-red-100 dark:bg-red-950/30 dark:hover:bg-red-950/50 text-red-700 dark:text-red-400 border border-red-200 dark:border-red-900/50 shadow-2xs`,
  ],
  [
    'hard',
    'Hard (H)',
    `${GRADE_BASE} bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/30 dark:hover:bg-amber-950/50 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-900/50 monochrome:bg-gray-100 monochrome:hover:bg-gray-200 monochrome:text-gray-800 monochrome:border-gray-300 dark:monochrome:bg-gray-800 dark:monochrome:text-gray-200 dark:monochrome:border-gray-700 shadow-2xs`,
  ],
  [
    'good',
    'Good (Space)',
    `${GRADE_BASE} bg-purple-600 hover:bg-purple-700 monochrome:bg-gray-900 monochrome:hover:bg-black dark:monochrome:bg-gray-100 dark:monochrome:hover:bg-white text-white dark:monochrome:text-gray-900 border border-transparent shadow-sm`,
  ],
  [
    'easy',
    'Easy (E)',
    `${GRADE_BASE} bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/30 dark:hover:bg-emerald-950/50 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-900/50 shadow-2xs`,
  ],
];
const PRIMARY_PILL_CLS =
  'inline-flex items-center gap-2 px-7 py-3 rounded-full bg-gray-900 hover:bg-black dark:bg-gray-100 dark:hover:bg-white text-white dark:text-gray-900 text-sm font-bold shadow-sm transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed';

function RevisionEmptyState(p: Readonly<{ isDrill: boolean; onNext: () => void }>): ReactElement {
  return (
    <div
      className="flex-1 flex flex-col items-center justify-center text-center py-12 px-6 max-w-md mx-auto gap-4 animate-in zoom-in-95 duration-300"
      data-testid="revision-empty"
    >
      <div className="w-14 h-14 rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400 monochrome:bg-gray-100 monochrome:text-gray-700 dark:monochrome:bg-gray-800 dark:monochrome:text-gray-200 flex items-center justify-center">
        <CheckCircle2 className="w-7 h-7" aria-hidden="true" />
      </div>
      <p className="text-2xl font-bold text-gray-900 dark:text-white">
        {p.isDrill ? 'Drill complete!' : 'All due cards reviewed!'}
      </p>
      <p className="text-sm text-gray-500 dark:text-gray-400">
        Great work. Come back later or reload to check for newly due cards.
      </p>
      <button type="button" className={PRIMARY_PILL_CLS} onClick={p.onNext}>
        <RotateCcw className="w-4 h-4" aria-hidden="true" />
        {p.isDrill ? 'Review Due Cards' : 'Reload Due Cards'}
      </button>
    </div>
  );
}

function ReviewActionBar({ rev }: Readonly<{ rev: RevisionSession }>): ReactElement | null {
  if (rev.blocked) return null;
  const busy = rev.s.busy;
  return (
    <div
      className="flex flex-wrap items-center justify-center gap-3"
      role="group"
      aria-label="Review actions"
    >
      {!rev.s.revealed ? (
        <button type="button" className={PRIMARY_PILL_CLS} disabled={busy} onClick={rev.flip}>
          Show Answer (Space)
        </button>
      ) : (
        GRADES.map(([rating, label, cls]) => (
          <button
            key={rating}
            type="button"
            className={cls}
            disabled={busy}
            onClick={() => {
              rev.grade(rating);
            }}
          >
            {label}
          </button>
        ))
      )}
    </div>
  );
}

function RevisionBody({ rev, props }: Readonly<{ rev: RevisionSession; props: PageSlotProps }>) {
  if (rev.s.load === 'loading') {
    return (
      <p
        className="flex-1 flex items-center justify-center gap-2 py-20 text-sm text-gray-400 dark:text-gray-500"
        role="status"
      >
        <Loader2
          className="w-4 h-4 animate-spin text-purple-600 dark:text-purple-400"
          aria-hidden="true"
        />
        Loading revision session...
      </p>
    );
  }
  if (rev.s.load !== 'ready') {
    return (
      <div className="max-w-2xl mx-auto w-full bg-white dark:bg-[#1f2028] border border-gray-200 dark:border-gray-800 rounded-3xl shadow-sm p-8 flex flex-col items-center text-center gap-4">
        <p className={FORM_ALERT_CLS} role="alert">
          {formatRevisionError(rev.s.load)}
        </p>
        <RevisionToolButton
          label="Retry Load"
          icon={<RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />}
          disabled={false}
          onClick={rev.reload}
        />
      </div>
    );
  }
  if (rev.activeCard === undefined) {
    const onNext =
      rev.isDrill && props.onClearDrill !== undefined ? props.onClearDrill : rev.reload;
    return <RevisionEmptyState isDrill={rev.isDrill} onNext={onNext} />;
  }
  if (rev.s.editing) return <RevisionInlineEdit card={rev.activeCard} props={props} rev={rev} />;
  return (
    <div className="w-full flex flex-col items-center gap-6">
      <RevisionCardFace card={rev.activeCard} rev={rev} />
      <ReviewActionBar rev={rev} />
    </div>
  );
}

export function RevisionPage(props: PageSlotProps): ReactElement {
  const rev = useRevisionSession(props);
  const cloze = rev.c.activeCloze;
  const source = cloze?.status === 'ready' ? cloze.cloze.source : undefined;
  const pe = rev.c.st.pauseError;
  const pauseMsg = `Cloze prefetch paused${pe !== null ? `: ${formatRevisionError(pe)}` : '.'}`;
  return (
    <section
      className="flex flex-col flex-1 items-center max-w-3xl mx-auto w-full gap-6 animate-in fade-in duration-300"
      aria-label="Revision"
    >
      <RevisionHeader rev={rev} onClear={props.onClearDrill} />
      {rev.c.st.paused ? (
        <div
          className="w-full flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-2xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/50 text-sm text-amber-900 dark:text-amber-200"
          role="alert"
          data-testid="cloze-circuit-banner"
        >
          <span className="flex items-center gap-2 font-medium">
            <AlertTriangle
              className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400"
              aria-hidden="true"
            />
            {pauseMsg}
          </span>
          <RevisionToolButton
            label="Resume"
            icon={<RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />}
            disabled={false}
            onClick={rev.resume}
          />
        </div>
      ) : null}
      {props.settings?.developerMode === true && source && !rev.plainOverride ? (
        <span className="text-xs text-gray-500">
          {source.excerpts > 0
            ? 'Sketch Engine · ' +
              String(source.excerpts) +
              (source.excerpts === 1 ? ' corpus excerpt' : ' corpus excerpts')
            : 'AI only · ' + (source.fallback ?? 'Sketch disabled')}
        </span>
      ) : null}
      <RevisionBody rev={rev} props={props} />
    </section>
  );
}
