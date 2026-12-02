import type { ReactElement } from 'react';
import type { ReviewRating } from '../../shared/contracts/ipc';
import { RevisionCardFace, RevisionInlineEdit } from '../revision/RevisionViews';
import { formatRevisionError } from '../revision/revisionModel';
import { useRevisionSession, type RevisionSession } from '../revision/useRevisionSession';
import type { PageSlotProps } from '../shell/types';

const GRADES: ReadonlyArray<readonly [ReviewRating, string, string]> = [
  ['forgot', 'Forgot (F)', 'btn-danger'],
  ['hard', 'Hard (H)', ''],
  ['good', 'Good (Space)', 'btn-primary'],
  ['easy', 'Easy (E)', ''],
];
const toolBtn = (label: string, disabled: boolean, onClick: () => void) => (
  <button type="button" disabled={disabled} onClick={onClick}>
    {label}
  </button>
);
function RevHeader(p: Readonly<{ rev: RevisionSession; onClear: (() => void) | undefined }>) {
  const { rev, onClear } = p;
  const dis = rev.s.busy || rev.s.editing;
  const pct = rev.totalCount > 0 ? Math.round((rev.s.done / rev.totalCount) * 100) : 0;
  const flipDir = () => {
    rev.setS((x) => ({ ...x, reversed: !x.reversed, revealed: false }));
  };
  const [q, h, noCard] = [rev.s.queue.length, rev.s.history.length, rev.activeCard === undefined];
  const rem = `Remaining: ${String(q)}`;
  return (
    <header className="col-gap">
      <div className="row-between">
        <div className="row-gap">
          <h1>{rev.isDrill ? 'Revision Drill' : 'Revision'}</h1>
          <span className="tag-badge" data-testid="revision-remaining">
            {rem}
          </span>
        </div>
        <div className="row-gap">
          <button
            type="button"
            aria-pressed={rev.s.reversed}
            disabled={rev.s.editing}
            onClick={flipDir}
          >
            {rev.s.reversed ? 'EN -> ZH' : 'ZH -> EN'}
          </button>
          {toolBtn('Shuffle', q < 2 || dis, rev.shuffle)}
          {toolBtn('Undo', h === 0 || dis, rev.undo)}
          {toolBtn('Edit Card', noCard || dis, rev.edit)}
          {rev.isDrill && onClear !== undefined
            ? toolBtn('Back to Due Queue', rev.s.busy, onClear)
            : null}
        </div>
      </div>
      <div
        className="rev-track"
        role="progressbar"
        aria-label="Session progress"
        aria-valuemin={0}
        aria-valuemax={rev.totalCount}
        aria-valuenow={rev.s.done}
      >
        <div className="rev-fill" style={{ width: `${String(pct)}%` }} />
      </div>
    </header>
  );
}
function RevisionBody({ rev, props }: Readonly<{ rev: RevisionSession; props: PageSlotProps }>) {
  if (rev.s.load === 'loading') return <p role="status">Loading revision session...</p>;
  if (rev.s.load !== 'ready')
    return (
      <div className="rev-card col-gap">
        <p role="alert">{formatRevisionError(rev.s.load)}</p>
        {toolBtn('Retry Load', false, rev.reload)}
      </div>
    );
  if (rev.activeCard === undefined) {
    const onNext =
      rev.isDrill && props.onClearDrill !== undefined ? props.onClearDrill : rev.reload;
    const lbl = rev.isDrill ? 'Review Due Cards' : 'Reload Due Cards';
    return (
      <div className="rev-card col-gap" data-testid="revision-empty">
        <p>{rev.isDrill ? 'Drill complete!' : 'All due cards reviewed!'}</p>
        <button type="button" className="btn-primary" onClick={onNext}>
          {lbl}
        </button>
      </div>
    );
  }
  if (rev.s.editing) return <RevisionInlineEdit card={rev.activeCard} props={props} rev={rev} />;
  const b = rev.s.busy;
  const onGrade = (r: ReviewRating) => () => {
    rev.grade(r);
  };
  return (
    <>
      <RevisionCardFace card={rev.activeCard} rev={rev} />
      {!rev.blocked ? (
        <div className="row-gap" role="group" aria-label="Review actions">
          {!rev.s.revealed ? (
            <button type="button" className="btn-primary" disabled={b} onClick={rev.flip}>
              Show Answer (Space)
            </button>
          ) : (
            GRADES.map(([r, l, cls]) => (
              <button key={r} type="button" className={cls} disabled={b} onClick={onGrade(r)}>
                {l}
              </button>
            ))
          )}
        </div>
      ) : null}
    </>
  );
}
export function RevisionPage(props: PageSlotProps): ReactElement {
  const rev = useRevisionSession(props);
  const pe = rev.c.st.pauseError;
  const pauseMsg = `Cloze prefetch paused${pe !== null ? `: ${formatRevisionError(pe)}` : '.'}`;
  return (
    <section className="rev-page col-gap" aria-label="Revision">
      <RevHeader rev={rev} onClear={props.onClearDrill} />
      {rev.c.st.paused ? (
        <div className="banner banner-error" role="alert" data-testid="cloze-circuit-banner">
          <span>{pauseMsg}</span>
          {toolBtn('Resume', false, rev.resume)}
        </div>
      ) : null}
      <RevisionBody rev={rev} props={props} />
    </section>
  );
}
