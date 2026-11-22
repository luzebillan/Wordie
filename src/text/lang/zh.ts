import { foldLatin, splitSentenceSpans, type LanguagePack, type SentenceSpan } from './types';

const ZH_STOP_CHARS = new Set('的了在是和与也都就着这那');
const ZH_SENTENCE_BOUNDARY = /[。！？!?]+|\n/g;

export const zhLanguagePack: LanguagePack = {
  code: 'zh',

  contentLemmas(text: string): ReadonlySet<string> {
    const out = new Set<string>();
    for (const match of text.matchAll(/\p{Script=Han}/gu)) {
      if (!ZH_STOP_CHARS.has(match[0])) out.add(match[0]);
    }
    return out;
  },

  ftsTokens(text: string): string[] {
    return Array.from(foldLatin(text).matchAll(/\p{Script=Han}|[a-z0-9]+/gu), (match) => match[0]);
  },

  splitSentences(text: string): SentenceSpan[] {
    return splitSentenceSpans(text, ZH_SENTENCE_BOUNDARY);
  },
};
