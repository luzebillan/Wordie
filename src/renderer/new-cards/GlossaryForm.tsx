import { useEffect, useState } from 'react';
import type { ChangeEvent, ReactElement } from 'react';
import type { CreateCardInput, TaxonomyTag } from '../../shared/contracts/cards';
import { GlossaryTaxonomySelector } from '../components/GlossaryTaxonomySelector';
import { taxonomyTagKey } from '../components/TaxonomyTagBadge';
import { CardFormShell, joinQuery, useCardFormRunner } from './formHelpers';
import type { NewCardFormProps } from './formHelpers';

type GlossaryDraft = Readonly<{
  termCn: string;
  termEn: string;
  context: string;
  defCn: string;
  defEn: string;
  tags: readonly TaxonomyTag[];
}>;
type StrField = 'termCn' | 'termEn' | 'context' | 'defCn' | 'defEn';
type Validated =
  Readonly<{ ok: true; input: CreateCardInput }> | Readonly<{ ok: false; error: string }>;

const EMPTY: GlossaryDraft = {
  termCn: '',
  termEn: '',
  context: '',
  defCn: '',
  defEn: '',
  tags: [],
};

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
  const [draft, setDraft] = useState<GlossaryDraft>(EMPTY);
  const { busy, error, setError, run, saveCard } = useCardFormRunner<'ai'>(props);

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
    setDraft(EMPTY);
    setError(null);
    props.onQueryChange('');
  };
  const aiTerm = draft.termEn.trim().length > 0 ? draft.termEn.trim() : draft.termCn.trim();
  const runAi = () => {
    if (aiTerm.length === 0 || busy !== null) return;
    const context = draft.context.trim();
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
          tags: dedupeTags([...p.tags, ...v.suggestedTags]),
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
  return { draft, busy, error, aiTerm, onText, onTags, reset, runAi, submit };
}

export function GlossaryForm(props: NewCardFormProps): ReactElement {
  const f = useGlossaryForm(props);
  return (
    <CardFormShell
      formProps={props}
      label="Glossary form"
      error={f.error}
      busy={f.busy}
      onSubmit={f.submit}
      onClear={f.reset}
    >
      <label>
        Chinese term
        <input value={f.draft.termCn} onChange={f.onText('termCn')} />
      </label>
      <label>
        English term
        <input value={f.draft.termEn} onChange={f.onText('termEn')} />
      </label>
      <label>
        Context (optional)
        <input value={f.draft.context} onChange={f.onText('context')} />
      </label>
      <button type="button" disabled={f.aiTerm.length === 0 || f.busy !== null} onClick={f.runAi}>
        {f.busy === 'ai' ? 'Generating...' : 'AI Assist'}
      </button>
      <label>
        Chinese definition
        <textarea rows={3} value={f.draft.defCn} onChange={f.onText('defCn')} />
      </label>
      <label>
        English definition
        <textarea rows={3} value={f.draft.defEn} onChange={f.onText('defEn')} />
      </label>
      <GlossaryTaxonomySelector
        client={props.client}
        selected={f.draft.tags}
        onChange={f.onTags}
        onReportResult={props.onReportResult}
        disabled={f.busy !== null}
      />
    </CardFormShell>
  );
}
