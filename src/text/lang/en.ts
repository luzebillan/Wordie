import { foldLatin, splitSentenceSpans, type LanguagePack, type SentenceSpan } from './types';

const EN_STOP_WORDS = new Set(
  'a an and are as at be by for from have in into is it of on one ones oneself or out over s sb so some sth that the their this through to under up very what when where with your around down away back more most much many well good long high full make take give keep turn come fall onto about another among across ahead'.split(
    ' ',
  ),
);

const IRREGULAR_LEMMAS = new Map<string, string>([
  ['broke', 'break'],
  ['broken', 'break'],
  ['brought', 'bring'],
  ['built', 'build'],
  ['caught', 'catch'],
  ['children', 'child'],
  ['chose', 'choose'],
  ['chosen', 'choose'],
  ['dealt', 'deal'],
  ['drawn', 'draw'],
  ['drew', 'draw'],
  ['driven', 'drive'],
  ['drove', 'drive'],
  ['fallen', 'fall'],
  ['feet', 'foot'],
  ['fell', 'fall'],
  ['felt', 'feel'],
  ['flew', 'fly'],
  ['flown', 'fly'],
  ['forgot', 'forget'],
  ['forgotten', 'forget'],
  ['fought', 'fight'],
  ['found', 'find'],
  ['froze', 'freeze'],
  ['frozen', 'freeze'],
  ['gave', 'give'],
  ['given', 'give'],
  ['grew', 'grow'],
  ['grown', 'grow'],
  ['heard', 'hear'],
  ['held', 'hold'],
  ['kept', 'keep'],
  ['knew', 'know'],
  ['knives', 'knife'],
  ['known', 'know'],
  ['laid', 'lay'],
  ['leaves', 'leaf'],
  ['led', 'lead'],
  ['left', 'leave'],
  ['lent', 'lend'],
  ['lost', 'lose'],
  ['made', 'make'],
  ['meant', 'mean'],
  ['men', 'man'],
  ['met', 'meet'],
  ['mice', 'mouse'],
  ['overcame', 'overcome'],
  ['paid', 'pay'],
  ['put', 'put'],
  ['ran', 'run'],
  ['risen', 'rise'],
  ['rose', 'rise'],
  ['said', 'say'],
  ['sank', 'sink'],
  ['sat', 'sit'],
  ['saw', 'see'],
  ['seen', 'see'],
  ['sent', 'send'],
  ['shaken', 'shake'],
  ['shook', 'shake'],
  ['shown', 'show'],
  ['slept', 'sleep'],
  ['slid', 'slide'],
  ['sold', 'sell'],
  ['sought', 'seek'],
  ['spent', 'spend'],
  ['spoke', 'speak'],
  ['spoken', 'speak'],
  ['spun', 'spin'],
  ['stole', 'steal'],
  ['stolen', 'steal'],
  ['stood', 'stand'],
  ['struck', 'strike'],
  ['stuck', 'stick'],
  ['sunk', 'sink'],
  ['swept', 'sweep'],
  ['swore', 'swear'],
  ['sworn', 'swear'],
  ['taken', 'take'],
  ['taught', 'teach'],
  ['teeth', 'tooth'],
  ['thought', 'think'],
  ['threw', 'throw'],
  ['thrown', 'throw'],
  ['told', 'tell'],
  ['took', 'take'],
  ['tore', 'tear'],
  ['torn', 'tear'],
  ['understood', 'understand'],
  ['woke', 'wake'],
  ['woken', 'wake'],
  ['won', 'win'],
  ['wore', 'wear'],
  ['worn', 'wear'],
  ['written', 'write'],
  ['wrote', 'write'],
]);

const EN_SENTENCE_BOUNDARY = /(?<!\b(?:Mr|MR))[.!?]+(?=\s)/g;

const trimDoubleTail = (stem: string): string =>
  stem.length > 3 && stem.at(-1) === stem.at(-2) && !/(?:ss|ll|ff|zz|ee|oo)$/.test(stem)
    ? stem.slice(0, -1)
    : stem;

const lemma = (word: string): string => {
  const irregular = IRREGULAR_LEMMAS.get(word);
  if (irregular !== undefined) return irregular;
  if (word.length > 5 && word.endsWith('ies')) return `${word.slice(0, -3)}y`;
  if (word.length > 5 && word.endsWith('ing')) return trimDoubleTail(word.slice(0, -3));
  if (word.length > 4 && word.endsWith('ed')) return trimDoubleTail(word.slice(0, -2));
  if (word.length > 3 && word.endsWith('s') && !/(?:ss|us|is)$/.test(word)) {
    return word.slice(0, -1);
  }
  return word;
};

export const enLanguagePack: LanguagePack = {
  code: 'en',

  contentLemmas(text: string): ReadonlySet<string> {
    const out = new Set<string>();
    for (const match of text.toLowerCase().matchAll(/[a-z]+/g)) {
      const token = match[0];
      if (token.length < 3) continue;
      const base = lemma(token);
      if (!EN_STOP_WORDS.has(base)) out.add(base);
    }
    return out;
  },

  ftsTokens(text: string): string[] {
    return Array.from(foldLatin(text).matchAll(/[a-z0-9]+/g), (match) => match[0]);
  },

  splitSentences(text: string): SentenceSpan[] {
    return splitSentenceSpans(text, EN_SENTENCE_BOUNDARY);
  },
};
