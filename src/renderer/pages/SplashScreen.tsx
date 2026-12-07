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
    <section
      className="flex flex-col items-center justify-center min-h-screen w-full bg-white dark:bg-[#16171d] transition-all duration-500 overflow-hidden px-6"
      aria-label="Welcome splash"
    >
      <div className="flex flex-col items-center">
        <div className="flex flex-col items-center">
          <h1
            className="text-6xl bg-gradient-to-r from-purple-600 to-indigo-500 monochrome:from-gray-800 monochrome:to-black dark:monochrome:from-gray-300 dark:monochrome:to-white bg-clip-text text-transparent mb-0 tracking-tight"
            style={{ fontFamily: "'Forte', cursive, sans-serif" }}
          >
            {greeting(now.getHours())}
          </h1>
          <p
            data-testid="splash-date"
            className="text-sm font-medium text-gray-400 dark:text-gray-500 mt-3"
          >
            {formatDate(now)}
          </p>
        </div>

        <div className="mt-14 flex flex-col gap-4 bg-gray-50/50 dark:bg-gray-800/30 backdrop-blur-xl px-10 py-8 rounded-3xl border border-gray-100 dark:border-gray-800/50 shadow-xl shadow-purple-500/5 dark:shadow-none monochrome:shadow-gray-500/5 min-w-[300px]">
          <div className="flex justify-between items-center w-full gap-8">
            <span className="text-sm font-bold text-gray-500 dark:text-gray-400">
              Due for review
            </span>
            <strong
              data-testid="splash-due-count"
              className="text-3xl font-black bg-gradient-to-br from-orange-400 to-red-500 monochrome:from-gray-700 monochrome:to-black dark:monochrome:from-gray-300 dark:monochrome:to-white bg-clip-text text-transparent drop-shadow-sm"
            >
              {stats !== null ? stats.dueCount : 0}
            </strong>
          </div>
          <div className="h-px self-stretch bg-gray-200 dark:bg-gray-800/80 mx-2" />
          <div className="flex justify-between items-center w-full gap-8">
            <span className="text-sm font-bold text-gray-500 dark:text-gray-400">
              Reviewed today
            </span>
            <strong
              data-testid="splash-reviewed-count"
              className="text-3xl font-black bg-gradient-to-br from-blue-400 to-purple-500 monochrome:from-gray-700 monochrome:to-black dark:monochrome:from-gray-300 dark:monochrome:to-white bg-clip-text text-transparent drop-shadow-sm"
            >
              {stats !== null ? stats.reviewedTodayCount : 0}
            </strong>
          </div>
        </div>

        <button
          type="button"
          onClick={onContinue}
          className="mt-8 px-8 py-2.5 rounded-xl text-sm font-semibold text-white bg-gradient-to-r from-purple-600 to-indigo-500 hover:from-purple-700 hover:to-indigo-600 monochrome:from-gray-800 monochrome:to-black dark:monochrome:from-gray-200 dark:monochrome:to-white dark:monochrome:text-gray-900 shadow-lg shadow-purple-500/20 monochrome:shadow-gray-500/10 transition-all cursor-pointer"
        >
          Continue
        </button>
      </div>
    </section>
  );
}
