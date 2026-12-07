import { AlertTriangle, MessageSquare, Sparkles } from 'lucide-react';
import type { ReactElement } from 'react';
import type { DomainError } from '../../shared/contracts/errors';
import type { IpcChannelMap } from '../../shared/contracts/ipc';

type PureListenerRes = IpcChannelMap['practice-pure-listener']['res'];
type AiVersionRes = IpcChannelMap['practice-ai-version']['res'];

export const PRACTICE_CARD_CLS =
  'bg-white dark:bg-[#1f2028] rounded-xl border border-gray-200/80 dark:border-gray-800 p-4 space-y-2.5 shadow-2xs';
export const PRACTICE_HEADING_CLS =
  'text-xs font-bold uppercase tracking-wider leading-snug text-gray-500 dark:text-gray-400 m-0';
export const PRACTICE_HINT_CLS =
  'h-full min-h-[220px] flex flex-col items-center justify-center text-center gap-2.5 text-sm text-gray-400 dark:text-gray-500 px-4';
export const PRACTICE_NOTE_LIST_CLS =
  'list-none m-0 p-0 space-y-2 pt-2 border-t border-gray-100 dark:border-gray-800/80 text-xs text-gray-600 dark:text-gray-400 leading-relaxed';

export function PracticeErrorAlert({
  error,
  testId,
}: Readonly<{ error: DomainError; testId: string }>): ReactElement {
  return (
    <div
      className="rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 p-4 text-sm text-red-700 dark:text-red-300 space-y-1.5"
      role="alert"
      data-testid={testId}
    >
      <div className="flex items-start gap-2">
        <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
        <span>
          <strong className="font-bold">[{error.code}]</strong> {error.message}
        </span>
      </div>
      {error.code === 'LLM_SCHEMA_INVALID' && error.isCustomPrompt ? (
        <p className="text-xs text-red-600 dark:text-red-400 pl-6">
          Your custom prompt override in Settings may have broken structured output.
        </p>
      ) : null}
    </div>
  );
}

export function PureListenerPanel({
  result,
  error,
}: Readonly<{
  result: PureListenerRes | null;
  error: DomainError | null;
}>): ReactElement {
  if (error !== null) return <PracticeErrorAlert error={error} testId="pure-listener-error" />;
  if (result === null) {
    return (
      <div className={PRACTICE_HINT_CLS}>
        <MessageSquare className="w-6 h-6 opacity-40" aria-hidden="true" />
        <p>Run Pure Listener for clarity and tone feedback.</p>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-4" data-testid="pure-listener-result">
      <section className={PRACTICE_CARD_CLS}>
        <h2 className={PRACTICE_HEADING_CLS}>Comprehension Summary</h2>
        <p className="text-sm leading-relaxed text-gray-700 dark:text-gray-300 whitespace-pre-wrap">
          {result.comprehensionSummary}
        </p>
      </section>
      <section className={PRACTICE_CARD_CLS}>
        <h2 className={PRACTICE_HEADING_CLS}>Clarity Issues</h2>
        {result.clarityIssues.length === 0 ? (
          <p className="text-sm text-gray-500 dark:text-gray-400">No clarity issues noted.</p>
        ) : (
          <ul className={PRACTICE_NOTE_LIST_CLS}>
            {result.clarityIssues.map((issue, idx) => (
              <li key={`${issue.span}-${String(idx)}`}>
                <strong className="font-semibold text-gray-800 dark:text-gray-200">
                  {issue.span}
                </strong>
                : {issue.note}
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className={PRACTICE_CARD_CLS}>
        <h2 className={PRACTICE_HEADING_CLS}>Tone Feedback</h2>
        <p className="text-sm leading-relaxed text-gray-700 dark:text-gray-300 whitespace-pre-wrap">
          {result.toneFeedback}
        </p>
      </section>
    </div>
  );
}

export function AiVersionPanel({
  result,
  error,
}: Readonly<{
  result: AiVersionRes | null;
  error: DomainError | null;
}>): ReactElement {
  if (error !== null) return <PracticeErrorAlert error={error} testId="ai-version-error" />;
  if (result === null) {
    return (
      <div className={PRACTICE_HINT_CLS}>
        <Sparkles className="w-6 h-6 opacity-40" aria-hidden="true" />
        <p>Run AI Version for a native-speaker rewrite.</p>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-4" data-testid="ai-version-result">
      <section className={PRACTICE_CARD_CLS}>
        <h2 className={PRACTICE_HEADING_CLS}>AI Version Rewrite</h2>
        <p className="text-sm leading-relaxed text-gray-800 dark:text-gray-200 whitespace-pre-wrap">
          {result.rewrittenText}
        </p>
      </section>
      <section className={PRACTICE_CARD_CLS}>
        <h2 className={PRACTICE_HEADING_CLS}>Key Improvements</h2>
        {result.keyImprovements.length === 0 ? (
          <p className="text-sm text-gray-500 dark:text-gray-400">No key improvements listed.</p>
        ) : (
          <ul className={PRACTICE_NOTE_LIST_CLS}>
            {result.keyImprovements.map((item, idx) => (
              <li key={`${item.original}-${String(idx)}`}>
                <strong className="font-semibold text-gray-800 dark:text-gray-200">
                  {item.original}
                </strong>{' '}
                →{' '}
                <strong className="font-semibold text-purple-700 dark:text-purple-300">
                  {item.improved}
                </strong>
                : {item.reason}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
