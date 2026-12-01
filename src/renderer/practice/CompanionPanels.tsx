import type { ReactElement } from 'react';
import type { DomainError } from '../../shared/contracts/errors';
import type { IpcChannelMap } from '../../shared/contracts/ipc';

type PureListenerRes = IpcChannelMap['practice-pure-listener']['res'];
type AiVersionRes = IpcChannelMap['practice-ai-version']['res'];

export function PracticeErrorAlert({
  error,
  testId,
}: Readonly<{ error: DomainError; testId: string }>): ReactElement {
  return (
    <div className="practice-alert" role="alert" data-testid={testId}>
      <strong>[{error.code}]</strong> {error.message}
      {error.code === 'LLM_SCHEMA_INVALID' && error.isCustomPrompt ? (
        <p>Your custom prompt override in Settings may have broken structured output.</p>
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
    return <p className="practice-hint">Run Pure Listener for clarity and tone feedback.</p>;
  }
  return (
    <div className="practice-results" data-testid="pure-listener-result">
      <section className="practice-card">
        <h2>Comprehension Summary</h2>
        <p>{result.comprehensionSummary}</p>
      </section>
      <section className="practice-card">
        <h2>Clarity Issues</h2>
        {result.clarityIssues.length === 0 ? (
          <p>No clarity issues noted.</p>
        ) : (
          <ul className="edit-notes">
            {result.clarityIssues.map((issue, idx) => (
              <li key={`${issue.span}-${String(idx)}`}>
                <strong>{issue.span}</strong>: {issue.note}
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="practice-card">
        <h2>Tone Feedback</h2>
        <p>{result.toneFeedback}</p>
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
    return <p className="practice-hint">Run AI Version for a native-speaker rewrite.</p>;
  }
  return (
    <div className="practice-results" data-testid="ai-version-result">
      <section className="practice-card">
        <h2>AI Version Rewrite</h2>
        <p>{result.rewrittenText}</p>
      </section>
      <section className="practice-card">
        <h2>Key Improvements</h2>
        {result.keyImprovements.length === 0 ? (
          <p>No key improvements listed.</p>
        ) : (
          <ul className="edit-notes">
            {result.keyImprovements.map((item, idx) => (
              <li key={`${item.original}-${String(idx)}`}>
                <strong>{item.original}</strong> → <strong>{item.improved}</strong>: {item.reason}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
