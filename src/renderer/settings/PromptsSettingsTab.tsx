import { AlertTriangle, Check, RotateCcw } from 'lucide-react';
import {
  useEffect,
  useId,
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
import {
  SETTINGS_ALERT_CLS,
  SETTINGS_CARD_CLS,
  SETTINGS_LABEL_CLS,
  SETTINGS_PRIMARY_BTN_CLS,
  SETTINGS_SECONDARY_BTN_CLS,
  SETTINGS_SECTION_HEADER_CLS,
  SETTINGS_SELECT_CLS,
} from './settingsStyles';

type PromptsTabProps = SettingsTabBaseProps &
  Readonly<{ defaultPrompts: Readonly<Record<PromptId, string>> | null }>;

const STATUS_CUSTOM_CLS =
  'inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold bg-purple-100 dark:bg-purple-900/40 text-purple-700 dark:text-purple-300 border border-purple-200/80 dark:border-purple-800/60 shrink-0';
const STATUS_DEFAULT_CLS =
  'inline-flex items-center px-2.5 py-1 rounded-full text-xs font-medium bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-300 border border-gray-200/80 dark:border-gray-700 shrink-0';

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

function PromptsCautionBanner(): ReactElement {
  return (
    <div
      className="flex items-start gap-3 p-4 rounded-xl bg-amber-50/90 dark:bg-amber-950/35 border border-amber-300/80 dark:border-amber-800/70 text-xs text-amber-900 dark:text-amber-200 leading-relaxed"
      role="note"
      data-testid="prompts-warning-banner"
    >
      <AlertTriangle
        className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400"
        aria-hidden="true"
      />
      <div>
        <strong className="font-bold">Caution — Structured Output Validation (zod):</strong> Every
        AI prompt runs through strict{' '}
        <code className="text-xs font-mono px-1.5 py-0.5 rounded bg-amber-100/90 dark:bg-amber-900/60 text-amber-950 dark:text-amber-100">
          zod
        </code>{' '}
        schema validation. Avoid modifying prompts unnecessarily and edit with care, as altering
        required JSON fields or placeholders will cause AI validation errors.
      </div>
    </div>
  );
}

function PromptCardActions(
  p: Readonly<{ busy: 'save' | 'reset' | null; disabled: boolean; onReset: () => void }>,
): ReactElement {
  return (
    <div className="flex items-center justify-end gap-2.5 pt-1">
      <button
        type="button"
        disabled={p.disabled}
        onClick={p.onReset}
        className={SETTINGS_SECONDARY_BTN_CLS}
      >
        <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
        <span>{p.busy === 'reset' ? 'Resetting...' : 'Reset to Default'}</span>
      </button>
      <button type="submit" className={SETTINGS_PRIMARY_BTN_CLS} disabled={p.disabled}>
        <Check className="w-3.5 h-3.5" aria-hidden="true" />
        <span>{p.busy === 'save' ? 'Saving...' : 'Save Prompt'}</span>
      </button>
    </div>
  );
}

function PromptEditorCard(
  p: Readonly<{
    ed: ReturnType<typeof usePromptEditor>;
    disabled: boolean;
    loadingDefaults: boolean;
  }>,
): ReactElement {
  const selectId = useId();
  const editorId = useId();
  const { ed } = p;
  return (
    <section className={SETTINGS_CARD_CLS}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className={SETTINGS_SECTION_HEADER_CLS}>
          <span className="w-2 h-2 rounded-full bg-amber-500" aria-hidden="true" />
          <span>Prompt Engineering</span>
        </div>
        <span
          className={ed.hasOverride ? STATUS_CUSTOM_CLS : STATUS_DEFAULT_CLS}
          data-testid="prompt-override-status"
        >
          {ed.hasOverride ? 'Custom override' : 'Built-in default'}
        </span>
      </div>
      <div>
        <label htmlFor={selectId} className={SETTINGS_LABEL_CLS}>
          Prompt template selector
        </label>
        <select
          id={selectId}
          value={ed.selectedId}
          onChange={ed.onSelect}
          className={`w-full ${SETTINGS_SELECT_CLS}`}
        >
          {PROMPT_ITEMS.map(([id, label]) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
      </div>
      <div>
        <label htmlFor={editorId} className={SETTINGS_LABEL_CLS}>
          Prompt template
        </label>
        <textarea
          id={editorId}
          rows={10}
          className="w-full px-3.5 py-2.5 bg-white dark:bg-[#1f2028] border border-gray-200 dark:border-gray-700 rounded-lg text-xs font-mono leading-relaxed text-gray-800 dark:text-gray-200 outline-none focus:ring-2 focus:ring-purple-500/20 focus:border-purple-500 transition-all resize-y disabled:opacity-50"
          value={ed.draftText}
          disabled={p.loadingDefaults}
          onChange={ed.onDraftChange}
        />
      </div>
      <PromptCardActions busy={ed.busy} disabled={p.disabled} onReset={ed.onReset} />
    </section>
  );
}

export function PromptsSettingsTab(props: PromptsTabProps): ReactElement {
  const ed = usePromptEditor(props);
  const loadingDefaults = props.defaultPrompts === null;
  const disabled = ed.busy !== null || loadingDefaults;

  return (
    <form className="space-y-5" onSubmit={ed.onSave}>
      <PromptsCautionBanner />
      {ed.errorText !== null ? (
        <div className={SETTINGS_ALERT_CLS} role="alert">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{ed.errorText}</span>
        </div>
      ) : null}
      <PromptEditorCard ed={ed} disabled={disabled} loadingDefaults={loadingDefaults} />
    </form>
  );
}
