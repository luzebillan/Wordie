import { useId, useState, type ReactElement } from 'react';
import { saveSettingsPatch, type SettingsTabBaseProps } from './constants';
import { ToggleRow } from './GeneralSettingsFields';
import {
  SETTINGS_CARD_CLS,
  SETTINGS_INPUT_CLS,
  SETTINGS_LABEL_CLS,
  SETTINGS_SECTION_HEADER_CLS,
} from './settingsStyles';

const STEP_BUTTON =
  'size-9 cursor-pointer hover:bg-gray-100 dark:hover:bg-gray-700 disabled:cursor-not-allowed disabled:opacity-30 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-purple-500';

function useExcerptLimit(props: SettingsTabBaseProps) {
  const saved = props.settings.sketchExcerptCount;
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const value = draft ?? String(saved);
  const count = Number(value);
  const valid = Number.isInteger(count) && count >= 1 && count <= 3;
  const save = async (next: number) => {
    setDraft(null);
    if (next === saved || saving) return;
    setSaving(true);
    setError(
      await saveSettingsPatch(props, { sketchExcerptCount: next }, 'Corpus excerpt limit saved.'),
    );
    setSaving(false);
  };
  return { value, count, valid, saving, error, save, setDraft, setError };
}

function ExcerptLimit(props: SettingsTabBaseProps): ReactElement {
  const id = useId();
  const { value, count, valid, saving, error, save, setDraft, setError } = useExcerptLimit(props);
  const button = (delta: -1 | 1) => (
    <button
      type="button"
      className={STEP_BUTTON}
      aria-label={delta === 1 ? 'Increase corpus limit' : 'Decrease corpus limit'}
      disabled={saving || !valid || count + delta < 1 || count + delta > 3}
      onMouseDown={(event) => {
        event.preventDefault();
      }}
      onClick={() => void save(count + delta)}
    >
      {delta === 1 ? '+' : '−'}
    </button>
  );
  return (
    <div className="flex items-center justify-between gap-4">
      <div>
        <label htmlFor={id} className="block text-sm font-medium text-gray-900 dark:text-gray-100">
          Corpus excerpts per exercise
        </label>
        <p id={id + '-hint'} className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
          Maximum excerpts sent to your AI model for each new cloze exercise (1–3).
        </p>
        {error !== null && (
          <p role="alert" className="mt-1 text-xs text-red-600">
            {error}
          </p>
        )}
      </div>
      <div className="flex shrink-0 overflow-hidden rounded-lg border border-gray-200 bg-white text-gray-900 dark:border-gray-700 dark:bg-[#1f2028] dark:text-gray-100">
        {button(-1)}
        <input
          id={id}
          className="w-11 border-x border-gray-200 bg-transparent text-center text-sm tabular-nums dark:border-gray-700 focus:outline-none focus:ring-2 focus:ring-inset focus:ring-purple-500 [&::-webkit-inner-spin-button]:appearance-none"
          type="number"
          min={1}
          max={3}
          step={1}
          required
          readOnly={saving}
          value={value}
          aria-describedby={id + '-hint'}
          aria-invalid={!valid}
          onFocus={(e) => {
            e.currentTarget.select();
          }}
          onChange={(e) => {
            setDraft(e.currentTarget.value);
            setError(null);
          }}
          onBlur={() => {
            if (valid) void save(count);
            else setError('Enter a whole number from 1 to 3.');
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur();
            if (e.key === 'Escape') {
              e.stopPropagation();
              setDraft(null);
              setError(null);
            }
          }}
        />
        {button(1)}
      </div>
    </div>
  );
}

type NumericPreference = Readonly<{
  label: string;
  hint: string;
  value: number | null;
  min: number;
  max: number;
}> &
  (
    | Readonly<{ optional: true; onSave: (value: number | null) => Promise<string | null> }>
    | Readonly<{ optional?: false; onSave: (value: number) => Promise<string | null> }>
  );

function PreferenceField(p: NumericPreference): ReactElement {
  const id = useId();
  const [error, setError] = useState<string | null>(null);
  const commit = async (input: HTMLInputElement) => {
    if (!input.validity.valid) {
      setError(`Enter a whole number from ${String(p.min)} to ${String(p.max)}.`);
      return;
    }
    setError(null);
    if (p.optional === true && input.value === '') {
      if (p.value !== null) setError(await p.onSave(null));
    } else if (input.valueAsNumber !== p.value) setError(await p.onSave(input.valueAsNumber));
  };
  return (
    <div>
      <label className={SETTINGS_LABEL_CLS} htmlFor={id}>
        {p.label}
      </label>
      <input
        className={SETTINGS_INPUT_CLS}
        type="number"
        min={p.min}
        max={p.max}
        step="1"
        id={id}
        required={p.optional !== true}
        defaultValue={p.value ?? ''}
        placeholder={p.optional === true ? 'Off' : undefined}
        aria-describedby={id + '-hint'}
        aria-invalid={error !== null}
        onBlur={(e) => void commit(e.currentTarget)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
        }}
      />
      <p className="mt-1.5 text-xs text-gray-500 dark:text-gray-400" id={id + '-hint'}>
        {p.hint}
      </p>
      {error !== null ? (
        <p role="alert" className="mt-1 text-xs text-red-600">
          {error}
        </p>
      ) : null}
    </div>
  );
}
export function DeveloperSettingsTab(props: SettingsTabBaseProps): ReactElement {
  const s = props.settings;
  return (
    <div className="space-y-5">
      <section className={SETTINGS_CARD_CLS}>
        <h3 className={SETTINGS_SECTION_HEADER_CLS}>Rewrite</h3>
        <div className="grid grid-cols-2 gap-4">
          <PreferenceField
            label="Rewrite Candidate Limit"
            value={s.rewriteMaxCandidates}
            min={20}
            max={200}
            hint="20–200 cards per rewrite. Fallback retrieval uses up to 20."
            onSave={(n) =>
              saveSettingsPatch(props, { rewriteMaxCandidates: n }, 'Candidate limit saved.')
            }
          />
          <PreferenceField
            label="Minimum Rewrite Similarity (%)"
            value={s.rewriteMinSimilarity}
            optional
            min={0}
            max={100}
            hint="0–100%. Leave blank to disable. Applies to synonyms and fallback results too."
            onSave={(n) =>
              saveSettingsPatch(props, { rewriteMinSimilarity: n }, 'Rewrite minimum saved.')
            }
          />
        </div>
        <ToggleRow
          label="Show Rewrite Pipeline Inspector"
          description="Inspect retrieval scores and the edits accepted by Rewrite."
          checked={s.showPipelineInspector}
          onChange={(e) => {
            void saveSettingsPatch(
              props,
              { showPipelineInspector: e.target.checked },
              'Inspector preference saved.',
            );
          }}
        />
      </section>
      <section className={SETTINGS_CARD_CLS}>
        <h3 className={SETTINGS_SECTION_HEADER_CLS}>Similar cards</h3>
        <PreferenceField
          label="Minimum Semantic Similarity (%)"
          value={Number(((1 - s.semanticMatchDistance / 2) * 100).toFixed(6))}
          min={0}
          max={95}
          hint="0–95%. Used by New Cards and card previews only."
          onSave={(n) =>
            saveSettingsPatch(
              props,
              { semanticMatchDistance: (100 - n) / 50 },
              'Similar-card minimum saved.',
            )
          }
        />
      </section>
      <section className={SETTINGS_CARD_CLS}>
        <h3 className={SETTINGS_SECTION_HEADER_CLS}>Sketch Engine</h3>
        <ExcerptLimit {...props} />
      </section>
    </div>
  );
}
