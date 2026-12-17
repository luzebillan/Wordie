import { X } from 'lucide-react';
import type { ReactElement } from 'react';
import type { LanguagePair } from '../../shared/contracts/cards';
import type { Result } from '../../shared/contracts/result';
import type { IpcClient } from '../boundary/ipc-client';
import { GlossaryTaxonomySelector } from '../components/GlossaryTaxonomySelector';
import {
  renderEditList,
  renderEditSelect,
  renderEditText,
  type SelectSpec,
} from './CardEditControls';
import {
  LANGUAGE_PAIRS,
  parseLanguagePair,
  parseRegisterStyle,
  parseSyntacticCategory,
  REGISTER_STYLES,
  SYNTACTIC_CATEGORIES,
  type CardEditDraft,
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

const STYLE_SEL: SelectSpec<(typeof REGISTER_STYLES)[number]> = [
  REGISTER_STYLES,
  parseRegisterStyle,
];
const CAT_SEL: SelectSpec<(typeof SYNTACTIC_CATEGORIES)[number]> = [
  SYNTACTIC_CATEGORIES,
  parseSyntacticCategory,
];
const LANG_SEL: SelectSpec<LanguagePair> = [LANGUAGE_PAIRS, parseLanguagePair];
const CANDIDATE_LIST = ['English', 'Candidate', 'Add Candidate'] as const;
const TRANSLATION_LIST = ['English', 'Translation', 'Add Translation'] as const;
const CLEAR_IMG_CLS =
  'inline-flex items-center gap-1.5 px-3 py-2.5 rounded-xl text-xs font-semibold text-gray-600 dark:text-gray-300 bg-gray-100 hover:bg-gray-200 dark:bg-gray-800 dark:hover:bg-gray-700 transition-colors cursor-pointer disabled:opacity-40 shrink-0';

const binder =
  <T extends CardEditDraft>(draft: T, onChange: OnDraft) =>
  <K extends keyof T>(key: K) =>
  (value: T[K]): void => {
    onChange({ ...draft, [key]: value });
  };

function renderUseful(d: DraftOf<'useful_expression'>, dis: boolean, onChange: OnDraft) {
  const set = binder(d, onChange);
  return (
    <>
      {renderEditText('Expression', d.expression, dis, set('expression'))}
      {renderEditSelect('Register style', d.style, STYLE_SEL, dis, set('style'))}
      {renderEditText('Definition', d.definition, dis, set('definition'), 3)}
      {renderEditText(
        'Nuance',
        d.nuance,
        dis,
        set('nuance'),
        undefined,
        '(Optional) Tone, register, or usage nuance',
      )}
    </>
  );
}

function renderDaily(d: DraftOf<'daily_word'>, p: FieldsProps) {
  const set = binder(d, p.onChange);
  const setImg = set('imageFilename');
  return (
    <>
      {renderEditText('Chinese', d.promptZh, p.disabled, set('promptZh'))}
      {renderEditList(CANDIDATE_LIST, d.candidates, p.disabled, p.allocId, set('candidates'))}
      <div className="flex items-end gap-2">
        <div className="flex-1 min-w-0">
          {renderEditText(
            'Image',
            d.imageFilename,
            p.disabled,
            setImg,
            undefined,
            'Image filename',
          )}
        </div>
        {d.imageFilename.length > 0 ? (
          <button
            type="button"
            disabled={p.disabled}
            onClick={() => {
              setImg('');
            }}
            className={CLEAR_IMG_CLS}
          >
            <X className="w-3.5 h-3.5" aria-hidden="true" />
            Clear Image
          </button>
        ) : null}
      </div>
    </>
  );
}

function renderGlossary(d: DraftOf<'glossary'>, p: FieldsProps) {
  const set = binder(d, p.onChange);
  return (
    <>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        {renderEditText('Chinese term', d.termCn, p.disabled, set('termCn'))}
        {renderEditText('English term', d.termEn, p.disabled, set('termEn'))}
      </div>
      {renderEditText('Chinese definition', d.defCn, p.disabled, set('defCn'), 3)}
      {renderEditText('English definition', d.defEn, p.disabled, set('defEn'), 3)}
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
      {renderEditText('Chinese', d.sourceZh, p.disabled, set('sourceZh'), 2)}
      {renderEditList(
        TRANSLATION_LIST,
        d.translationsEn,
        p.disabled,
        p.allocId,
        set('translationsEn'),
      )}
      {renderEditSelect(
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
      {renderEditSelect('Language pair', draft.languagePair, LANG_SEL, p.disabled, setLang)}
    </>
  );
}
