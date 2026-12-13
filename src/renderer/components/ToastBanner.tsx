import type { ReactElement } from 'react';
import { AlertCircle, CheckCircle2, X } from 'lucide-react';
import type { DegradedReason } from '../../shared/contracts/result';
import { DEGRADED_MESSAGES, type ToastItem } from '../shell/types';
import type { AppShellState } from '../shell/useAppShell';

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
  const { toasts, degradedReasons } = shell;
  if (degradedReasons.length === 0 && toasts.length === 0) return null;

  return (
    <section aria-label="Notifications" className="pointer-events-none fixed inset-0 z-[100]">
      {degradedReasons.length > 0 ? (
        <div className="fixed top-12 right-4 flex flex-col gap-2 max-w-md pointer-events-none">
          <DegradedNotices reasons={degradedReasons} onDismiss={shell.dismissDegraded} />
        </div>
      ) : null}
      <ToastPills toasts={toasts} onDismiss={shell.dismissToast} />
    </section>
  );
}
