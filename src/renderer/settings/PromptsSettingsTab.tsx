import {
  useEffect,
  useState,
  type ChangeEvent,
  type ReactElement,
  type SyntheticEvent,
} from 'react';
import type { PromptId } from '../../shared/contracts/settings';
import {
  parsePromptId,
  PROMPT_ITEMS,
  saveSettingsPatch,
  type SettingsTabBaseProps,
} from './constants';

type PromptsTabProps = SettingsTabBaseProps &
  Readonly<{ defaultPrompts: Readonly<Record<PromptId, string>> | null }>;

function usePromptEditor(props: PromptsTabProps) {
  const { settings, defaultPrompts } = props;
  const [selectedId, setSelectedId] = useState<PromptId>('generate-expression');
  const [draftText, setDraftText] = useState('');
  const [busy, setBusy] = useState<'save' | 'reset' | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);

  const customOverride = settings.customPrompts[selectedId];
  const defaultTemplate = defaultPrompts !== null ? defaultPrompts[selectedId] : '';
  const hasOverride = customOverride !== undefined && customOverride.trim().length > 0;

  useEffect(() => {
    setDraftText(hasOverride ? customOverride : defaultTemplate);
    setErrorText(null);
  }, [selectedId, customOverride, defaultTemplate, hasOverride]);

  const apply = (kind: 'save' | 'reset', value: string, msg: string) => {
    if (busy !== null) return;
    setBusy(kind);
    setErrorText(null);
    void saveSettingsPatch(props, { customPrompts: { [selectedId]: value } }, msg).then((err) => {
      setBusy(null);
      setErrorText(err);
      if (err === null && kind === 'reset') setDraftText(defaultTemplate);
    });
  };
  const onSelect = (e: ChangeEvent<HTMLSelectElement>) => {
    const next = parsePromptId(e.target.value);
    if (next !== null) setSelectedId(next);
  };
  const onDraftChange = (e: ChangeEvent<HTMLTextAreaElement>) => {
    setDraftText(e.target.value);
  };
  const onSave = (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (draftText.trim().length === 0) {
      setErrorText('Prompt template cannot be empty. Use Reset to Default instead.');
      return;
    }
    apply('save', draftText, `Saved prompt override for ${selectedId}.`);
  };
  const onReset = () => {
    apply('reset', '', `Reset ${selectedId} prompt to default.`);
  };
  return {
    selectedId,
    draftText,
    busy,
    errorText,
    hasOverride,
    onSelect,
    onDraftChange,
    onSave,
    onReset,
  };
}

export function PromptsSettingsTab(props: PromptsTabProps): ReactElement {
  const ed = usePromptEditor(props);
  const disabled = ed.busy !== null || props.defaultPrompts === null;
  return (
    <form className="modal-form settings-form" onSubmit={ed.onSave}>
      <div className="settings-warning" role="note" data-testid="prompts-warning-banner">
        <strong>Caution — Structured Output Validation (zod):</strong> Every AI prompt runs through
        strict <code>zod</code> schema validation. Avoid modifying prompts unnecessarily and edit
        with care, as altering required JSON fields or placeholders will cause AI validation errors.
      </div>
      {ed.errorText !== null ? (
        <div className="modal-alert" role="alert">
          {ed.errorText}
        </div>
      ) : null}
      <div className="row-between">
        <label className="settings-grow">
          Prompt template selector
          <select value={ed.selectedId} onChange={ed.onSelect}>
            {PROMPT_ITEMS.map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <span className="tag-badge" data-testid="prompt-override-status">
          {ed.hasOverride ? 'Custom override' : 'Built-in default'}
        </span>
      </div>
      <label>
        Prompt template
        <textarea
          rows={8}
          className="settings-prompt-editor"
          value={ed.draftText}
          disabled={props.defaultPrompts === null}
          onChange={ed.onDraftChange}
        />
      </label>
      <div className="modal-actions">
        <button type="submit" className="btn-primary" disabled={disabled}>
          {ed.busy === 'save' ? 'Saving...' : 'Save Prompt'}
        </button>
        <button type="button" disabled={disabled} onClick={ed.onReset}>
          {ed.busy === 'reset' ? 'Resetting...' : 'Reset to Default'}
        </button>
      </div>
    </form>
  );
}
