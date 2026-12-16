import { useId, useState, type ReactElement } from 'react';
import { saveSettingsPatch, type SettingsTabBaseProps } from './constants';
import { SelectRow, ToggleRow } from './GeneralSettingsFields';
import {
  SETTINGS_CARD_CLS,
  SETTINGS_INPUT_CLS,
  SETTINGS_LABEL_CLS,
  SETTINGS_SECTION_HEADER_CLS,
} from './settingsStyles';

const EXCERPT_OPTIONS = [
  ['1', '1 excerpt'],
  ['2', '2 excerpts'],
  ['3', '3 excerpts'],
] as const;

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
        <SelectRow
          label="Corpus excerpts per exercise"
          description="Maximum number sent to your AI model for each new cloze exercise."
          value={String(s.sketchExcerptCount)}
          options={EXCERPT_OPTIONS}
          onChange={(value) => {
            void saveSettingsPatch(
              props,
              { sketchExcerptCount: Number(value) },
              'Corpus excerpt limit saved.',
            );
          }}
        />
      </section>
    </div>
  );
}
