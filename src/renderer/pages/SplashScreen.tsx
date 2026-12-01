import type { ReactElement } from 'react';
import type { DashboardStats } from '../shell/types';

type SplashScreenProps = Readonly<{
  stats: DashboardStats | null;
  now: Date;
  onContinue: () => void;
}>;

const greeting = (h: number): string =>
  h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';

const formatDate = (date: Date): string =>
  new Intl.DateTimeFormat('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  }).format(date);

export function SplashScreen({ stats, now, onContinue }: SplashScreenProps): ReactElement {
  return (
    <section className="splash" aria-label="Welcome splash">
      <div className="splash-card">
        <p data-testid="splash-date">{formatDate(now)}</p>
        <h1>{greeting(now.getHours())}</h1>
        <div className="splash-stats">
          <div>
            <span>Due for review</span>
            <strong data-testid="splash-due-count">{stats !== null ? stats.dueCount : 0}</strong>
          </div>
          <div>
            <span>Reviewed today</span>
            <strong data-testid="splash-reviewed-count">
              {stats !== null ? stats.reviewedTodayCount : 0}
            </strong>
          </div>
        </div>
        <button type="button" className="btn-primary" onClick={onContinue}>
          Continue
        </button>
      </div>
    </section>
  );
}
