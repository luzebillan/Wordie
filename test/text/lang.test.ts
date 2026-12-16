import { describe, expect, it } from 'vitest';
import { enLanguagePack } from '../../src/text/lang/en';
import type { LanguagePack, SentenceSpan } from '../../src/text/lang/types';
import { zhLanguagePack } from '../../src/text/lang/zh';

const tokens = (text: string): string[] => text.split(' ');
const lemmaSet = (text: string): Set<string> => new Set(text.split(' '));

const assertOffsetsMatch = (text: string, spans: readonly SentenceSpan[]): void => {
  let previousEnd = 0;
  for (const span of spans) {
    expect(text.slice(span.start, span.end)).toBe(span.text);
    expect(span.start).toBeGreaterThanOrEqual(previousEnd);
    expect(span.end).toBeGreaterThan(span.start);
    previousEnd = span.end;
  }
};

describe('LanguagePack metadata', () => {
  it('exposes the expected language codes on en and zh packs', () => {
    const packs: readonly LanguagePack[] = [enLanguagePack, zhLanguagePack];
    expect(packs.map((pack) => pack.code)).toEqual(['en', 'zh']);
  });
});

describe('enLanguagePack.contentLemmas', () => {
  it('lowercases ASCII tokens, deduplicates, and ignores digits, punctuation, and CJK', () => {
    expect(enLanguagePack.contentLemmas('Apple, BANANA! 2026 测试 (apple) rocket-ship')).toEqual(
      lemmaSet('apple banana rocket ship'),
    );
  });

  it('filters short tokens, stop words, and inflected stop words while keeping 3-char content', () => {
    const input =
      'go it to am by up the with make take more very around ahead makes gives turns falls keeping turned cat longer';
    expect(enLanguagePack.contentLemmas(input)).toEqual(lemmaSet('cat longer'));
  });

  it('maps every irregular form to its canonical lemma', () => {
    expect(
      enLanguagePack.contentLemmas(
        'grew held knives leaves lost men mice paid ran children feet teeth driven',
      ),
    ).toEqual(lemmaSet('grow hold knife leaf lose man mouse pay run child foot tooth drive'));
    expect(enLanguagePack.contentLemmas('grown put')).toEqual(lemmaSet('grow put'));
  });

  it('applies -ies, -ing, -ed, and -s suffix rules and boundary guards', () => {
    expect(enLanguagePack.contentLemmas('studies berries cities flies cries')).toEqual(
      lemmaSet('study berry city flie crie'),
    );
    expect(
      enLanguagePack.contentLemmas('working playing eating running stopping planning bring seeing'),
    ).toEqual(lemmaSet('work play eat run stop plan bring see'));
    expect(
      enLanguagePack.contentLemmas('missing calling passing telling buzzing staffed wore broke'),
    ).toEqual(lemmaSet('miss call pass tell buzz staff wear break'));
    expect(
      enLanguagePack.contentLemmas('walked played acted stopped planned pinned used need added'),
    ).toEqual(lemmaSet('walk play act stop plan pin used need add'));
    expect(
      enLanguagePack.contentLemmas(
        'books dogs changes houses uses boxes buses buzzes class focus basis gas',
      ),
    ).toEqual(lemmaSet('book dog change house use boxe buse buzze class focus basis gas'));
  });

  it('returns an empty set for empty, non-ASCII, punctuation-only, or stop-word-only input', () => {
    expect(enLanguagePack.contentLemmas('').size).toBe(0);
    expect(enLanguagePack.contentLemmas('... 12345 !?! 中文').size).toBe(0);
    expect(enLanguagePack.contentLemmas('the and of to with makes').size).toBe(0);
  });
});

describe('enLanguagePack.ftsTokens', () => {
  it('folds Latin diacritics, lowercases, and preserves alphanumeric and digit tokens', () => {
    expect(enLanguagePack.ftsTokens('Café naïve résumé Über 2026 v3')).toEqual(
      tokens('cafe naive resume uber 2026 v3'),
    );
  });

  it('drops punctuation and collapses surrounding and internal whitespace', () => {
    expect(enLanguagePack.ftsTokens('  Hello,   world!\tNew-line\n(test: 42).  ')).toEqual(
      tokens('hello world new line test 42'),
    );
  });

  it('returns an empty array for empty, whitespace-only, or punctuation-only input', () => {
    expect(enLanguagePack.ftsTokens('')).toEqual([]);
    expect(enLanguagePack.ftsTokens('   \t\n  ')).toEqual([]);
    expect(enLanguagePack.ftsTokens('... --- !?(),;:')).toEqual([]);
  });
});

describe('enLanguagePack.splitSentences', () => {
  it('splits after terminal punctuation and preserves exact offsets across extra whitespace', () => {
    const text = '  First sentence.   Second one! Third?  ';
    const spans = enLanguagePack.splitSentences(text);
    expect(spans).toEqual([
      { text: 'First sentence.', start: 2, end: 17 },
      { text: 'Second one!', start: 20, end: 31 },
      { text: 'Third?', start: 32, end: 38 },
    ]);
    assertOffsetsMatch(text, spans);
  });

  it('does not split after Mr. or MR.', () => {
    const mixedCase = 'Mr. Smith arrived. He smiled!';
    const mixedSpans = enLanguagePack.splitSentences(mixedCase);
    expect(mixedSpans).toEqual([
      { text: 'Mr. Smith arrived.', start: 0, end: 18 },
      { text: 'He smiled!', start: 19, end: 29 },
    ]);
    assertOffsetsMatch(mixedCase, mixedSpans);

    const upperCase = 'MR. Chen left? Yes.';
    const upperSpans = enLanguagePack.splitSentences(upperCase);
    expect(upperSpans).toEqual([
      { text: 'MR. Chen left?', start: 0, end: 14 },
      { text: 'Yes.', start: 15, end: 19 },
    ]);
    assertOffsetsMatch(upperCase, upperSpans);
  });

  it('handles consecutive punctuation, trailing unpunctuated text, and empty input', () => {
    const multi = 'Wait... Really?! Done';
    const multiSpans = enLanguagePack.splitSentences(multi);
    expect(multiSpans).toEqual([
      { text: 'Wait...', start: 0, end: 7 },
      { text: 'Really?!', start: 8, end: 16 },
      { text: 'Done', start: 17, end: 21 },
    ]);
    assertOffsetsMatch(multi, multiSpans);

    const single = '  Plain phrase without period  ';
    const singleSpans = enLanguagePack.splitSentences(single);
    expect(singleSpans).toEqual([{ text: 'Plain phrase without period', start: 2, end: 29 }]);
    assertOffsetsMatch(single, singleSpans);

    expect(enLanguagePack.splitSentences('')).toEqual([]);
    expect(enLanguagePack.splitSentences('   \t\n  ')).toEqual([]);
  });
});

describe('zhLanguagePack.ftsTokens', () => {
  it('segments contiguous Han ideographs into individual unigrams', () => {
    expect(zhLanguagePack.ftsTokens('人工智能')).toEqual(tokens('人 工 智 能'));
  });

  it('preserves mixed Chinese, Latin, diacritic, and digit tokens in order', () => {
    expect(zhLanguagePack.ftsTokens('AI模型 café 2026')).toEqual(tokens('ai 模 型 cafe 2026'));
    expect(zhLanguagePack.ftsTokens('词v3汇')).toEqual(tokens('词 v3 汇'));
  });

  it('strips Chinese and ASCII punctuation and returns empty for blank or symbol input', () => {
    expect(zhLanguagePack.ftsTokens('你好，世界！测试、样本：一, 二。？')).toEqual(
      tokens('你 好 世 界 测 试 样 本 一 二'),
    );
    expect(zhLanguagePack.ftsTokens('')).toEqual([]);
    expect(zhLanguagePack.ftsTokens(' ，。！？、：,. \t\n ')).toEqual([]);
  });
});

describe('zhLanguagePack.contentLemmas', () => {
  it('extracts unique Han unigrams and ignores ASCII, digits, and punctuation', () => {
    expect(zhLanguagePack.contentLemmas('学习，学习! Study 2026 词汇。')).toEqual(
      lemmaSet('学 习 词 汇'),
    );
  });

  it('excludes all core Chinese stop particles while keeping content characters', () => {
    expect(zhLanguagePack.contentLemmas('的了在是和与也都就着这那书')).toEqual(lemmaSet('书'));
  });

  it('returns an empty set for empty, non-Han, or stop-particle-only input', () => {
    expect(zhLanguagePack.contentLemmas('').size).toBe(0);
    expect(zhLanguagePack.contentLemmas('English 123 ，。！？').size).toBe(0);
    expect(zhLanguagePack.contentLemmas('的了在是和与也都就着这那').size).toBe(0);
  });
});

describe('zhLanguagePack.splitSentences', () => {
  it('splits after Chinese sentence punctuation while retaining terminal marks and offsets', () => {
    const text = '今天下雨了。我们回家吧！';
    const spans = zhLanguagePack.splitSentences(text);
    expect(spans).toEqual([
      { text: '今天下雨了。', start: 0, end: 6 },
      { text: '我们回家吧！', start: 6, end: 12 },
    ]);
    assertOffsetsMatch(text, spans);
  });

  it('handles consecutive punctuation, ASCII marks, newlines, and surrounding whitespace', () => {
    const text = '  真的吗？！ 好的!\r\n下一行\n\n结尾？  ';
    const spans = zhLanguagePack.splitSentences(text);
    expect(spans).toEqual([
      { text: '真的吗？！', start: 2, end: 7 },
      { text: '好的!', start: 8, end: 11 },
      { text: '下一行', start: 13, end: 16 },
      { text: '结尾？', start: 18, end: 21 },
    ]);
    assertOffsetsMatch(text, spans);

    const punctuatedNewline = '第一句。\n第二句';
    const punctuatedSpans = zhLanguagePack.splitSentences(punctuatedNewline);
    expect(punctuatedSpans).toEqual([
      { text: '第一句。', start: 0, end: 4 },
      { text: '第二句', start: 5, end: 8 },
    ]);
    assertOffsetsMatch(punctuatedNewline, punctuatedSpans);
  });

  it('handles single unpunctuated sentences and empty or whitespace-only input', () => {
    const single = '  没有标点的句子  ';
    const singleSpans = zhLanguagePack.splitSentences(single);
    expect(singleSpans).toEqual([{ text: '没有标点的句子', start: 2, end: 9 }]);
    assertOffsetsMatch(single, singleSpans);

    expect(zhLanguagePack.splitSentences('')).toEqual([]);
    expect(zhLanguagePack.splitSentences('  \r\n\t  ')).toEqual([]);
  });
});
