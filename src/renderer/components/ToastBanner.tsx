import type { ReactElement } from 'react';
import { AlertCircle, CheckCircle2, RefreshCw, X } from 'lucide-react';
import type { DegradedReason } from '../../shared/contracts/result';
import { DEGRADED_MESSAGES, type ToastItem, type UpdaterBarState } from '../shell/types';
import type { AppShellState } from '../shell/useAppShell';

type UpdaterAction = 'start-download' | 'cancel-download' | 'quit-and-install';

const ACTION_BTN_CLASS =
  'px-2.5 py-1 rounded-md text-xs font-semibold bg-purple-600 hover:bg-purple-700 text-white transition-colors shrink-0';

function UpdaterErrorNotice({
  message,
  onDismiss,
}: Readonly<{ message: string; onDismiss: () => void }>): ReactElement {
  return (
    <div
      className="pointer-events-auto flex items-center justify-between gap-3 px-4 py-2.5 rounded-xl border border-red-200 dark:border-red-800/70 bg-red-50/95 dark:bg-red-950/90 text-red-800 dark:text-red-100 shadow-lg backdrop-blur-md text-xs font-medium"
      role="alert"
      data-testid="updater-banner"
    >
      <div className="flex items-center gap-2 min-w-0">
        <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
        <span className="truncate">Update error: {message}</span>
      </div>
      <button
        type="button"
        onClick={onDismiss}
        className="px-2 py-0.5 rounded-md text-xs font-semibold hover:bg-red-100 dark:hover:bg-red-900/60 transition-colors shrink-0"
      >
        Dismiss
      </button>
    </div>
  );
}

function UpdaterNotice({
  updater,
  onAction,
  onDismiss,
}: Readonly<{
  updater: UpdaterBarState;
  onAction: (action: UpdaterAction) => void;
  onDismiss: () => void;
}>): ReactElement | null {
  if (updater.status === 'idle') return null;
  if (updater.status === 'error') {
    return <UpdaterErrorNotice message={updater.message} onDismiss={onDismiss} />;
  }
  const btn = (label: string, action: UpdaterAction) => (
    <button
      type="button"
      className={ACTION_BTN_CLASS}
      onClick={() => {
        onAction(action);
      }}
    >
      {label}
    </button>
  );
  return (
    <div
      className="pointer-events-auto flex items-center justify-between gap-3 px-4 py-2.5 rounded-xl border border-purple-200 dark:border-purple-800/70 bg-white/95 dark:bg-[#1f2028]/95 text-gray-800 dark:text-gray-100 shadow-lg backdrop-blur-md text-xs font-medium"
      role="status"
      data-testid="updater-banner"
    >
      <div className="flex items-center gap-2 min-w-0">
        <RefreshCw className="w-3.5 h-3.5 text-purple-600 dark:text-purple-400 shrink-0" />
        {updater.status === 'available' ? (
          <span>Update v{updater.version} is available.</span>
        ) : updater.status === 'downloading' ? (
          <div className="flex items-center gap-2">
            <span>Downloading update ({updater.percent}%)</span>
            <progress max={100} value={updater.percent} className="w-20 h-1.5" />
          </div>
        ) : (
          <span>Update v{updater.version} is ready to install.</span>
        )}
      </div>
      {updater.status === 'available'
        ? btn('Download', 'start-download')
        : updater.status === 'downloading'
          ? btn('Cancel', 'cancel-download')
          : btn('Restart & Install', 'quit-and-install')}
    </div>
  );
}

function DegradedNotices({
  reasons,
  onDismiss,
}: Readonly<{
  reasons: readonly DegradedReason[];
  onDismiss: (reason: DegradedReason) => void;
}>): ReactElement | null {
  if (reasons.length === 0) return null;
  return (
    <>
      {reasons.map((reason) => (
        <div
          key={reason}
          className="pointer-events-auto flex items-center justify-between gap-3 px-4 py-2.5 rounded-xl border border-amber-200 dark:border-amber-800/70 bg-amber-50/95 dark:bg-amber-950/90 text-amber-900 dark:text-amber-100 shadow-lg backdrop-blur-md text-xs font-medium"
          role="status"
          data-degraded-reason={reason}
        >
          <div className="flex items-center gap-2 min-w-0">
            <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{DEGRADED_MESSAGES[reason]}</span>
          </div>
          <button
            type="button"
            aria-label={`Dismiss ${reason} notice`}
            onClick={() => {
              onDismiss(reason);
            }}
            className="px-2 py-0.5 rounded-md text-xs font-semibold hover:bg-amber-100 dark:hover:bg-amber-900/60 transition-colors shrink-0"
          >
            Dismiss
          </button>
        </div>
      ))}
    </>
  );
}

function ToastPills({
  toasts,
  onDismiss,
}: Readonly<{
  toasts: readonly ToastItem[];
  onDismiss: (id: number) => void;
}>): ReactElement | null {
  if (toasts.length === 0) return null;
  return (
    <div className="fixed inset-x-0 bottom-4 flex flex-col items-center gap-2 pointer-events-none">
      {toasts.map((t) => (
        <div
          key={t.id}
          role={t.kind === 'error' ? 'alert' : 'status'}
          className={`pointer-events-auto px-4 py-2 rounded-full shadow-lg text-sm font-medium flex items-center gap-2 animate-in slide-in-from-bottom-4 fade-in duration-300 ${
            t.kind === 'error'
              ? 'bg-red-100 text-red-800 dark:bg-red-900/80 dark:text-red-100'
              : 'bg-green-100 text-green-800 dark:bg-green-900/80 dark:text-green-100'
          }`}
        >
          {t.kind === 'error' ? (
            <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
          ) : (
            <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
          )}
          <span>
            {t.code !== undefined ? `[${t.code}] ` : ''}
            {t.message}
          </span>
          <button
            type="button"
            aria-label="Dismiss notification"
            onClick={() => {
              onDismiss(t.id);
            }}
            className="p-0.5 rounded-full hover:bg-black/10 dark:hover:bg-white/10 transition-colors"
          >
            <X className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      ))}
    </div>
  );
}

export function ToastBanner({ shell }: Readonly<{ shell: AppShellState }>): ReactElement | null {
  const { toasts, degradedReasons, updater } = shell;
  if (degradedReasons.length === 0 && toasts.length === 0 && updater.status === 'idle') return null;

  return (
    <section aria-label="Notifications" className="pointer-events-none fixed inset-0 z-[100]">
      {degradedReasons.length > 0 || updater.status !== 'idle' ? (
        <div className="fixed top-12 right-4 flex flex-col gap-2 max-w-md pointer-events-none">
          <DegradedNotices reasons={degradedReasons} onDismiss={shell.dismissDegraded} />
          <UpdaterNotice
            updater={updater}
            onAction={(action) => {
              void shell.handleUpdaterAction(action);
            }}
            onDismiss={shell.dismissUpdater}
          />
        </div>
      ) : null}
      <ToastPills toasts={toasts} onDismiss={shell.dismissToast} />
    </section>
  );
}
