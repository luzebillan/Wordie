import { LimitStepper } from './LimitStepper';
import { useId, useState, type ReactElement } from 'react';
import { saveSettingsPatch, type SettingsTabBaseProps } from './constants';
import { ToggleRow } from './GeneralSettingsFields';
import {
  SETTINGS_CARD_CLS,
  SETTINGS_INPUT_CLS,
  SETTINGS_LABEL_CLS,
  SETTINGS_SECTION_HEADER_CLS,
} from './settingsStyles';

type NumericPreference = Readonly<{
  label: string;
  hint: string;
  value: number | null;
  min: number;
  max: number;
  decimal?: boolean;
}> &
  (
    | Readonly<{ optional: true; onSave: (value: number | null) => Promise<string | null> }>
    | Readonly<{ optional?: false; onSave: (value: number) => Promise<string | null> }>
  );

function parsePreferenceNumber(
  raw: string,
  p: Pick<NumericPreference, 'min' | 'max' | 'decimal'>,
): number | null {
  if (raw.trim() === '') return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < p.min || n > p.max) return null;
  return p.decimal === true || Number.isInteger(n) ? n : null;
}

function PreferenceField(p: NumericPreference): ReactElement {
  const id = useId();
  const [error, setError] = useState<string | null>(null);
  const commit = async (input: HTMLInputElement) => {
    if (p.optional === true && input.value.trim() === '') {
      setError(null);
      if (p.value !== null) setError(await p.onSave(null));
      return;
    }
    const parsed = parsePreferenceNumber(input.value, p);
    if (parsed === null) {
      const kind = p.decimal === true ? 'a number' : 'a whole number';
      setError(`Enter ${kind} from ${String(p.min)} to ${String(p.max)}.`);
      return;
    }
    setError(null);
    if (parsed !== p.value) setError(await p.onSave(parsed));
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
        step={p.decimal === true ? 'any' : '1'}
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
      <ClozeLimits {...props} />

      <SketchSettings {...props} />
    </div>
  );
}

function ClozeLimits(props: SettingsTabBaseProps): ReactElement {
  return (
    <section className={SETTINGS_CARD_CLS}>
      <h3 className={SETTINGS_SECTION_HEADER_CLS}>Revision</h3>
      <PreferenceField
        label="Interval Modifier"
        value={props.settings.srsIntervalModifier}
        min={0.5}
        max={3}
        decimal
        hint="0.5–3.0× (default 1.0). Multiplies Review-stage intervals (Hard / Good / Easy)."
        onSave={(n) =>
          saveSettingsPatch(props, { srsIntervalModifier: n }, 'Interval modifier saved.')
        }
      />
      <LimitStepper
        {...props}
        field="clozeLookahead"
        label="Exercises to prefetch"
        name="cloze lookahead"
        min={0}
        hint="Use 0 for the current exercise only or ∞ for all remaining expressions. Preparing more exercises uses more API quota."
      />
      <LimitStepper
        {...props}
        field="clozeConcurrency"
        label="Concurrent generations"
        name="cloze concurrency"
        min={1}
        max={10}
        hint="Run 1–10 AI generations at a time. Sketch Engine looks up one expression at a time and can start a second lookup for the current card."
      />
    </section>
  );
}
function SketchSettings(props: SettingsTabBaseProps): ReactElement {
  const s = props.settings;
  return (
    <section className={SETTINGS_CARD_CLS}>
      <h3 className={SETTINGS_SECTION_HEADER_CLS}>Sketch Engine</h3>
      <ToggleRow
        label="Allow AI-only fallback"
        description="If Sketch Engine cannot supply an example, let AI write the exercise without one."
        checked={s.allowAiOnlyFallback}
        onChange={(e) => {
          void saveSettingsPatch(
            props,
            { allowAiOnlyFallback: e.target.checked },
            'Fallback preference saved.',
          );
        }}
      />
      <LimitStepper
        {...props}
        field="sketchExcerptCount"
        label="Corpus excerpts per exercise"
        name="corpus limit"
        min={1}
        max={3}
        hint="Maximum excerpts sent to your AI model for each new cloze exercise (1–3)."
      />
    </section>
  );
}
