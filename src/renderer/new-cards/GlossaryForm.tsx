import { useEffect } from 'react';
import type { ChangeEvent, ReactElement } from 'react';
import type { CreateCardInput, TaxonomyTag } from '../../shared/contracts/cards';
import { GlossaryTaxonomySelector } from '../components/GlossaryTaxonomySelector';
import { taxonomyTagKey } from '../components/TaxonomyTagBadge';
import { useNewCardDrafts, type GlossaryDraft } from './draftStore';
import {
  AiAssistButton,
  CardFormShell,
  FORM_INPUT_CLS,
  FORM_TEXTAREA_CLS,
  FormField,
  joinQuery,
  useCardFormRunner,
} from './formHelpers';
import type { NewCardFormProps } from './formHelpers';

type StrField = 'termCn' | 'termEn' | 'context' | 'defCn' | 'defEn';
type Validated =
  Readonly<{ ok: true; input: CreateCardInput }> | Readonly<{ ok: false; error: string }>;

function dedupeTags(tags: readonly TaxonomyTag[]): readonly TaxonomyTag[] {
  const seen = new Set<string>();
  const out: TaxonomyTag[] = [];
  for (const tag of tags) {
    const clean = { domain: tag.domain.trim(), field: tag.field.trim() };
    const key = taxonomyTagKey(clean);
    if (clean.domain.length > 0 && clean.field.length > 0 && !seen.has(key)) {
      seen.add(key);
      out.push(clean);
    }
  }
  return out;
}

function validateGlossary(d: GlossaryDraft): Validated {
  const termCn = d.termCn.trim();
  const termEn = d.termEn.trim();
  const defCn = d.defCn.trim();
  const defEn = d.defEn.trim();
  if (termCn.length === 0 || termEn.length === 0 || defCn.length === 0 || defEn.length === 0) {
    return { ok: false, error: 'Chinese term, English term, and both definitions are required.' };
  }
  const tags = dedupeTags(d.tags);
  if (tags.length === 0) return { ok: false, error: 'Select at least one taxonomy tag.' };
  return {
    ok: true,
    input: { kind: 'glossary', termCn, termEn, defCn, defEn, tags },
  };
}

function useGlossaryForm(props: NewCardFormProps) {
  const { drafts, setDraft: setStoreDraft, resetDraft } = useNewCardDrafts();
  const draft = drafts.glossary;
  const setDraft = (next: GlossaryDraft | ((prev: GlossaryDraft) => GlossaryDraft)) => {
    setStoreDraft('glossary', next);
  };
  const { busy, error, setError, run, saveCard } = useCardFormRunner('glossary', props);

  useEffect(() => {
    props.onQueryChange(joinQuery([draft.termEn, draft.termCn, draft.defEn]));
  }, [draft.termEn, draft.termCn, draft.defEn, props.onQueryChange]);

  const onText = (f: StrField) => (e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    setDraft((p) => ({ ...p, [f]: e.target.value }));
  };
  const onTags = (tags: readonly TaxonomyTag[]) => {
    setDraft((p) => ({ ...p, tags }));
  };
  const reset = () => {
    resetDraft('glossary');
    setError(null);
  };
  const aiTerm = draft.termEn.trim().length > 0 ? draft.termEn.trim() : draft.termCn.trim();
  const runAi = () => {
    if (aiTerm.length === 0 || busy !== null) return;
    const context = [
      draft.context.trim(),
      ...draft.tags.map((t) => 'Taxonomy: ' + t.domain + ' / ' + t.field),
    ]
      .filter(Boolean)
      .join('\n');
    const req = { term: aiTerm, ...(context.length > 0 ? { context } : {}) };
    void run(
      'ai',
      () => props.client.invoke('generate-glossary', req),
      (v) => {
        setDraft((p) => ({
          ...p,
          termCn: v.termCn,
          termEn: v.termEn,
          defCn: v.defCn,
          defEn: v.defEn,
          tags: p.tags.length > 0 ? p.tags : dedupeTags(v.suggestedTags),
        }));
      },
    );
  };
  const submit = () => {
    if (busy !== null) return;
    const checked = validateGlossary(draft);
    if (!checked.ok) setError(checked.error);
    else saveCard(checked.input, reset);
  };
  const hasBack = draft.defCn.trim().length > 0 || draft.defEn.trim().length > 0;
  const shortcutSubmit = () => {
    if (busy !== null) return;
    if (!hasBack && aiTerm.length > 0) runAi();
    else submit();
  };
  return {
    draft,
    busy,
    error,
    aiTerm,
    hasBack,
    onText,
    onTags,
    reset,
    runAi,
    submit,
    shortcutSubmit,
  };
}

type GlossaryModel = ReturnType<typeof useGlossaryForm>;

function GlossaryDefinitionFields({
  f,
  shortcutHint,
}: Readonly<{ f: GlossaryModel; shortcutHint?: string | undefined }>): ReactElement {
  return (
    <>
      <div>
        <AiAssistButton
          busy={f.busy === 'ai'}
          disabled={f.aiTerm.length === 0 || f.busy !== null}
          idleLabel="Back Side"
          busyLabel="Generating..."
          shortcutHint={!f.hasBack ? shortcutHint : undefined}
          onClick={f.runAi}
        />
      </div>
      <FormField label="Chinese definition">
        <textarea
          rows={3}
          className={FORM_TEXTAREA_CLS}
          placeholder="Chinese explanation"
          value={f.draft.defCn}
          onChange={f.onText('defCn')}
        />
      </FormField>
      <FormField label="English definition">
        <textarea
          rows={3}
          className={FORM_TEXTAREA_CLS}
          placeholder="English explanation"
          value={f.draft.defEn}
          onChange={f.onText('defEn')}
        />
      </FormField>
    </>
  );
}

export function GlossaryForm(props: NewCardFormProps): ReactElement {
  const f = useGlossaryForm(props);
  const hint = props.submitShortcutHint;
  const openTaxonomySettings =
    props.onOpenSettings !== undefined
      ? () => {
          props.onOpenSettings?.('taxonomy');
        }
      : undefined;
  return (
    <CardFormShell
      formProps={props}
      label="Glossary form"
      error={f.error}
      busy={f.busy}
      onSubmit={f.submit}
      onShortcutSubmit={f.shortcutSubmit}
      saveShortcutHint={f.hasBack ? hint : undefined}
      onClear={f.reset}
    >
      <GlossaryTaxonomySelector
        client={props.client}
        selected={f.draft.tags}
        onChange={f.onTags}
        onReportResult={props.onReportResult}
        onOpenSettings={openTaxonomySettings}
        disabled={f.busy !== null}
      />
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <FormField label="Chinese term">
          <input
            className={FORM_INPUT_CLS}
            placeholder="Enter Chinese term"
            value={f.draft.termCn}
            onChange={f.onText('termCn')}
          />
        </FormField>
        <FormField label="English term">
          <input
            className={FORM_INPUT_CLS}
            placeholder="Enter English term"
            value={f.draft.termEn}
            onChange={f.onText('termEn')}
          />
        </FormField>
      </div>
      <FormField label="Context (optional)">
        <input
          className={FORM_INPUT_CLS}
          placeholder="Domain or usage context"
          value={f.draft.context}
          onChange={f.onText('context')}
        />
      </FormField>
      <GlossaryDefinitionFields f={f} shortcutHint={hint} />
    </CardFormShell>
  );
}
