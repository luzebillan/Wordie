import { z } from 'zod';
import type { PromptId } from './settings';

export const REPEATED_CLOZE_MESSAGE =
  'This sentence was used recently. Write a new context with different wording and details.';
const s = z.string().min(1);
const dailyItem = z.object({ expression: s, nuance: s });
const correctionItem = z.object({ span: s, replacement: s, explanation: s });

export const PROMPT_RESPONSE_SCHEMAS = {
  'generate-expression': z.object({
    definition: s,
    nuance: z.string().optional(),
  }),
  'generate-daily-word': z.object({ candidates: z.array(dailyItem).min(1).max(4) }),
  'generate-glossary': z.object({
    termCn: s,
    termEn: s,
    defCn: s,
    defEn: s,
    suggestedTags: z.array(
      z.object({ domain: z.string().trim().min(1), field: z.string().trim().min(1) }),
    ),
  }),
  'generate-ready-version': z.object({
    sourceZh: s,
    translationsEn: z.array(s).min(1).max(3),
    syntacticCategory: z.enum(['Noun Phrase', 'Verb Phrase', 'Adjective Phrase', 'Sentence']),
  }),
  'generate-revision-exercise': z.object({
    sentenceWithBlank: z.string().includes('___'),
    answer: z.string().trim().min(1),
    promptZh: z.string().trim().min(1),
  }),
  'practice-essentials': z.object({
    correctedText: z.string().trim().min(1),
    issues: z.array(
      z.object({
        category: z.enum(['Tense Control', 'Reference Chain / Articles', 'Collocation']),
        original: s,
        anchor: s,
        occurrence: z.number().int().positive(),
        explanation: z.string().trim().min(1),
      }),
    ),
  }),
  'practice-ai-version': z.object({
    rewrittenText: s,
    keyImprovements: z.array(z.object({ original: s, improved: s, reason: s })),
  }),
  'rewrite-pass-a': z.object({
    corrections: z.array(correctionItem),
    intents: z.array(z.object({ span: s, plainMeaning: s, synonyms: z.array(s).min(1).max(6) })),
  }),
  'refine-draft-matches': z.object({ ids: z.array(z.number().int().positive()).max(6) }),
  'rewrite-pass-b': z.object({
    edits: z.array(correctionItem.extend({ cardId: z.number().int().positive() })),
  }),
} as const satisfies Record<PromptId, z.ZodType<unknown>>;

type Candidate = Readonly<{
  id: number;
  kind: 'useful_expression';
  expression: string;
  meaning: string;
  suggestedFor: string;
}>;
export type PromptInputMap = Readonly<{
  'generate-expression': Readonly<{ expression: string; context?: string }>;
  'generate-daily-word': Readonly<{ promptZh: string; context?: string }>;
  'generate-glossary': Readonly<{
    term: string;
    context?: string;
    existingDomains: readonly string[];
    existingTaxonomy: string;
  }>;
  'generate-ready-version': Readonly<{ text: string }>;
  'generate-revision-exercise': Readonly<{ expression: string; meaning: string; corpus?: string }>;
  'practice-essentials': Readonly<{ draft: string }>;
  'practice-ai-version': Readonly<{ draft: string }>;
  'rewrite-pass-a': Readonly<{ draft: string }>;
  'refine-draft-matches': Readonly<{
    text: string;
    candidates: readonly { id: number; expression: string; meaning: string }[];
  }>;
  'rewrite-pass-b': Readonly<{ correctedDraft: string; candidates: readonly Candidate[] }>;
}>;
export type PromptOutputMap = {
  readonly [K in PromptId]: z.infer<(typeof PROMPT_RESPONSE_SCHEMAS)[K]>;
};
export type CallStructuredSuccess<T> = Readonly<{
  data: T;
  attempts: 1 | 2;
  tokensUsed: number;
  isCustomPrompt: boolean;
}>;
