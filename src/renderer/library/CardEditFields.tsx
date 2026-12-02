import type { ReactElement } from 'react';
import type { LanguagePair } from '../../shared/contracts/cards';
import type { Result } from '../../shared/contracts/result';
import type { IpcClient } from '../boundary/ipc-client';
import { GlossaryTaxonomySelector } from '../components/GlossaryTaxonomySelector';
import {
  LANGUAGE_PAIRS,
  parseLanguagePair,
  parseRegisterStyle,
  parseSyntacticCategory,
  REGISTER_STYLES,
  SYNTACTIC_CATEGORIES,
  type CardEditDraft,
  type IndexedEntry,
} from './cardEditModel';

type OnDraft = (next: CardEditDraft) => void;
type FieldsProps = Readonly<{
  draft: CardEditDraft;
  disabled: boolean;
  client: IpcClient;
  onReportResult: <T>(result: Result<T>) => void;
  onChange: OnDraft;
  allocId: () => number;
}>;
type DraftOf<K extends CardEditDraft['kind']> = Extract<CardEditDraft, { kind: K }>;
type SelectSpec<T extends string> = readonly [readonly T[], (raw: string) => T | null];

const STYLE_SEL: SelectSpec<(typeof REGISTER_STYLES)[number]> = [
  REGISTER_STYLES,
  parseRegisterStyle,
];
const CAT_SEL: SelectSpec<(typeof SYNTACTIC_CATEGORIES)[number]> = [
  SYNTACTIC_CATEGORIES,
  parseSyntacticCategory,
];
const LANG_SEL: SelectSpec<LanguagePair> = [LANGUAGE_PAIRS, parseLanguagePair];
const CANDIDATE_LIST = ['English candidates', 'Candidate', 'Add Candidate'] as const;
const TRANSLATION_LIST = ['English translations', 'Translation', 'Add Translation'] as const;

const binder =
  <T extends CardEditDraft>(draft: T, onChange: OnDraft) =>
  <K extends keyof T>(key: K) =>
  (value: T[K]): void => {
    onChange({ ...draft, [key]: value });
  };

function renderText(
  label: string,
  value: string,
  disabled: boolean,
  onInput: (val: string) => void,
  rows?: number,
): ReactElement {
  const onChange = (e: Readonly<{ target: Readonly<{ value: string }> }>) => {
    onInput(e.target.value);
  };
  return (
    <label>
      {label}
      {rows !== undefined ? (
        <textarea rows={rows} value={value} disabled={disabled} onChange={onChange} />
      ) : (
        <input value={value} disabled={disabled} onChange={onChange} />
      )}
    </label>
  );
}

function renderSelect<T extends string>(
  label: string,
  value: T,
  [options, parse]: SelectSpec<T>,
  disabled: boolean,
  onSelect: (next: T) => void,
): ReactElement {
  return (
    <label>
      {label}
      <select
        value={value}
        disabled={disabled}
        onChange={(e) => {
          const parsed = parse(e.target.value);
          if (parsed !== null) onSelect(parsed);
        }}
      >
        {options.map((opt) => (
          <option key={opt} value={opt}>
            {opt}
          </option>
        ))}
      </select>
    </label>
  );
}

function renderList(
  [legend, itemLabel, addLabel]: readonly [string, string, string],
  items: readonly IndexedEntry[],
  p: FieldsProps,
  onChange: (next: readonly IndexedEntry[]) => void,
): ReactElement {
  return (
    <fieldset className="col-gap">
      <legend>{legend}</legend>
      {items.map((item, idx) => (
        <div key={item.id} className="row-gap card-edit-row">
          <input
            aria-label={`${itemLabel} ${String(idx + 1)}`}
            value={item.value}
            disabled={p.disabled}
            onChange={(e) => {
              onChange(items.map((x) => (x.id === item.id ? { ...x, value: e.target.value } : x)));
            }}
          />
          <button
            type="button"
            aria-label={`Remove ${itemLabel.toLowerCase()} ${String(idx + 1)}`}
            disabled={p.disabled || items.length <= 1}
            onClick={() => {
              onChange(items.filter((x) => x.id !== item.id));
            }}
          >
            Remove
          </button>
        </div>
      ))}
      <button
        type="button"
        disabled={p.disabled}
        onClick={() => {
          onChange([...items, { id: p.allocId(), value: '' }]);
        }}
      >
        {addLabel}
      </button>
    </fieldset>
  );
}

function renderUseful(d: DraftOf<'useful_expression'>, dis: boolean, onChange: OnDraft) {
  const set = binder(d, onChange);
  return (
    <>
      {renderText('Expression', d.expression, dis, set('expression'))}
      {renderSelect('Register style', d.style, STYLE_SEL, dis, set('style'))}
      {renderText('Definition', d.definition, dis, set('definition'), 3)}
      {renderText('Nuance (optional)', d.nuance, dis, set('nuance'))}
      {renderText('Examples (one per line)', d.examplesText, dis, set('examplesText'), 3)}
    </>
  );
}

function renderDaily(d: DraftOf<'daily_word'>, p: FieldsProps) {
  const set = binder(d, p.onChange);
  const setImg = set('imageFilename');
  const clearBtn =
    d.imageFilename.length > 0 ? (
      <button
        type="button"
        disabled={p.disabled}
        onClick={() => {
          setImg('');
        }}
      >
        Clear Image
      </button>
    ) : null;
  return (
    <>
      {renderText('Chinese concept prompt', d.promptZh, p.disabled, set('promptZh'))}
      {renderList(CANDIDATE_LIST, d.candidates, p, set('candidates'))}
      <div className="row-gap card-edit-row">
        {renderText('Image filename (optional)', d.imageFilename, p.disabled, setImg)}
        {clearBtn}
      </div>
    </>
  );
}

function renderGlossary(d: DraftOf<'glossary'>, p: FieldsProps) {
  const set = binder(d, p.onChange);
  return (
    <>
      {renderText('Chinese term', d.termCn, p.disabled, set('termCn'))}
      {renderText('English term', d.termEn, p.disabled, set('termEn'))}
      {renderText('Chinese definition', d.defCn, p.disabled, set('defCn'), 3)}
      {renderText('English definition', d.defEn, p.disabled, set('defEn'), 3)}
      <GlossaryTaxonomySelector
        client={p.client}
        selected={d.tags}
        disabled={p.disabled}
        onReportResult={p.onReportResult}
        onChange={set('tags')}
      />
    </>
  );
}

function renderReady(d: DraftOf<'ready_version'>, p: FieldsProps) {
  const set = binder(d, p.onChange);
  return (
    <>
      {renderText('Chinese source', d.sourceZh, p.disabled, set('sourceZh'), 2)}
      {renderList(TRANSLATION_LIST, d.translationsEn, p, set('translationsEn'))}
      {renderSelect(
        'Syntactic category',
        d.syntacticCategory,
        CAT_SEL,
        p.disabled,
        set('syntacticCategory'),
      )}
    </>
  );
}

export function CardEditFields(p: FieldsProps): ReactElement {
  const { draft } = p;
  const setLang = (languagePair: LanguagePair) => {
    p.onChange({ ...draft, languagePair });
  };
  const body =
    draft.kind === 'useful_expression'
      ? renderUseful(draft, p.disabled, p.onChange)
      : draft.kind === 'daily_word'
        ? renderDaily(draft, p)
        : draft.kind === 'glossary'
          ? renderGlossary(draft, p)
          : renderReady(draft, p);
  return (
    <>
      {body}
      {renderSelect('Language pair', draft.languagePair, LANG_SEL, p.disabled, setLang)}
    </>
  );
}
