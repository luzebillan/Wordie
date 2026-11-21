import { readFileSync } from 'node:fs';
import js from '@eslint/js';
import vitest from '@vitest/eslint-plugin';
import tseslint from 'typescript-eslint';

const readJson = (rel) => JSON.parse(readFileSync(new URL(rel, import.meta.url), 'utf8'));
const thresholds = readJson('./governance/thresholds.json');
const allowlist = readJson('./governance/boundary-allowlist.json');
const ban = (selector, message) => ({ selector, message });
const syntax = (files, ...groups) => ({
  files,
  rules: { 'no-restricted-syntax': ['error', ...groups.flat()] },
});
const anyOf = (k, xs) => `:matches(${xs.map((x) => `[${k}="${x}"]`).join(', ')})`;
const p = (k, v) => `:matches([${k}.name="${v}"], [${k}.value="${v}"])`;
const tsComment = (te) => [
  'error',
  { 'ts-ignore': true, 'ts-nocheck': true, 'ts-check': false, 'ts-expect-error': te },
];
const re = {
  emoji: /[\u{2600}-\u{27BF}\u{1F300}-\u{1FAFF}]/u,
  changelog: /\b(?:FIXED|FIX|UPDATED|CHANGED|NEW):|\b(?:FIXED|CU-\d+)\b/,
  todo: /\b(?:TODO|FIXME)\b/i,
  stepId: /\bS-\d{3}\b/,
  inlineCfg: /^\s*eslint(?:\s|$)/,
  disable: /^\s*eslint-disable(?:-next-line|-line)?(?:\s+([\s\S]*))?$/,
  adr: /\bADR-\d{4}\b/,
  strictDir: /(?:^|\/)src\/(?:domain|main\/services)\//,
};

const rawSources = new Map();
const ruleId = 'wordie/no-eslint-disable';
const checkDisables = (text, file, list) => {
  if (list.some((m) => m.fatal === true)) return [];
  const inStrict = re.strictDir.test(file.replace(/\\/g, '/'));
  const opts = { comment: true, loc: true, jsx: file.endsWith('.tsx') };
  const comments = tseslint.parser.parseForESLint(text, opts).ast.comments ?? [];
  const errs = [];
  for (const c of comments) {
    const dm = c.type === 'Block' && re.inlineCfg.test(c.value) ? 'cfg' : re.disable.exec(c.value);
    if (dm === null) continue;
    const [rules = '', ...rest] = dm === 'cfg' ? [] : (dm[1] ?? '').split('--');
    const message =
      dm === 'cfg'
        ? 'Inline /* eslint ... */ rule config is banned (W14).'
        : inStrict
          ? 'eslint-disable is banned in domain/services (W14).'
          : !rules.trim()
            ? 'Blanket eslint-disable without rule names is banned (W14).'
            : /\bwordie\//.test(rules)
              ? 'Disabling wordie/* rules is banned (W14).'
              : !re.adr.test(rest.join('--'))
                ? 'eslint-disable must cite -- ADR-xxxx (W14).'
                : null;
    if (message === null) continue;
    const { line, column } = c.loc.start;
    errs.push({ ruleId, severity: 2, line, column: column + 1, message });
  }
  return errs;
};

const wordiePlugin = {
  processors: {
    guardDisable: {
      meta: { name: 'wordie/guardDisable' },
      preprocess: (text, file) => (rawSources.set(file, text), [text]),
      postprocess: (msgs, file) => {
        const text = rawSources.get(file) ?? '';
        rawSources.delete(file);
        const list = msgs[0] ?? [];
        return [...list, ...checkDisables(text, file, list)];
      },
      supportsAutofix: true,
    },
  },
  rules: {
    'no-noisy-comments': {
      meta: { type: 'problem', schema: [] },
      create: (ctx) => ({
        Program() {
          for (const c of ctx.sourceCode.getAllComments()) {
            const message = re.emoji.test(c.value)
              ? 'Emoji in comments is banned (W13).'
              : re.changelog.test(c.value)
                ? 'Changelog/plan-ID comment banned (W13).'
                : re.todo.test(c.value) && !re.stepId.test(c.value)
                  ? 'TODO/FIXME must cite step S-xxx (W13).'
                  : null;
            if (message !== null) ctx.report({ loc: c.loc, message });
          }
        },
      }),
    },
  },
};

const catchBans = [
  ban('CatchClause[body.body.length=0]', 'Empty catch block banned (W2).'),
  ...[
    'ArrayExpression"][argument.elements.length=0]',
    'ObjectExpression"][argument.properties.length=0]',
    'Literal"][argument.value=""]',
    'Literal"][argument.value=null]',
  ].map((s) => ban(`CatchClause ReturnStatement[argument.type="${s}`, 'Silent fallback (W2).')),
];
const orBans = [
  'ArrayExpression"][right.elements.length=0]',
  'ObjectExpression"][right.properties.length=0]',
  'Literal"][right.value=""]',
].map((s) => ban(`LogicalExpression[operator="||"][right.type="${s}`, 'Defensive || banned (W1).'));
const tryBans = [
  ban('TryStatement', 'try/catch allowed only in boundaries (ADR-0008).'),
  ban('CallExpression[callee.property.name="catch"]', '.catch() is boundary-only (ADR-0008).'),
];
const jsonBans = [
  ban('CallExpression[callee.object.name="JSON"][callee.property.name="parse"]', 'No JSON.parse.'),
];
const langRe =
  '/\\[a-zA-Z\\]|\\[A-Za-z\\]|\\\\u(?:3400|4dbf|4e00|9fff)|\\\\p\\{Han\\}|Script=Han|sc=Han|[\\u3400-\\u9fff]/i';
const ciAlpha = '/\\[a-z\\]|\\[A-Z\\]/';
const regCtor = ':matches(NewExpression, CallExpression)[callee.name="RegExp"]';
const langBans = [
  ban(`Literal[regex.pattern=${langRe}]`, 'Language regexes belong in src/text/lang/** (W4).'),
  ban(`Literal[regex.flags=/i/][regex.pattern=${ciAlpha}]`, 'Language regex (W4).'),
  ban(`${regCtor} > Literal:matches([value=${langRe}], [raw=${langRe}])`, 'Language regex (W4).'),
  ban(
    `${regCtor} > TemplateLiteral > TemplateElement:matches([value.raw=${langRe}], [value.cooked=${langRe}])`,
    'Language regex (W4).',
  ),
  ban(
    `${regCtor}[arguments.1.value=/i/] > :matches(Literal[value=${ciAlpha}], TemplateLiteral > TemplateElement[value.raw=${ciAlpha}])`,
    'Language regex (W4).',
  ),
];
const testBranchBans = [
  ban(`BinaryExpression${p('left.property', 'NODE_ENV')}[right.value="test"]`, 'No test branch.'),
  ban(`BinaryExpression${p('right.property', 'NODE_ENV')}[left.value="test"]`, 'No test branch.'),
  ban(`MemberExpression${p('object.property', 'env')}${p('property', 'VITEST')}`, 'No VITEST.'),
  ban('MemberExpression[object.type="MetaProperty"][property.name="vitest"]', 'No vitest branch.'),
];
const hosts = ['globalThis', 'global', 'window'];
const fetchObj = anyOf('object.name', hosts);
const fetchProp = p('property', 'fetch');
const fetchBans = [
  ban('CallExpression[callee.name="fetch"]', 'fetch() allowed only in llm-gateway/http-sketch.'),
  ban(`MemberExpression${fetchObj}${fetchProp}`, 'fetch allowed only in llm-gateway/http-sketch.'),
];
const vi = 'CallExpression[callee.object.name="vi"]';
const viMock = `${vi}${anyOf('callee.property.name', ['mock', 'doMock'])}`;
const rel = '/^(\\.|src\\/)/';
const mockBans = [
  ban(`AssignmentExpression > MemberExpression.left${fetchObj}${fetchProp}`, 'No fetch mock (W6).'),
  ban(
    `${vi}[callee.property.name="spyOn"][arguments.1.value="fetch"]${anyOf('arguments.0.name', hosts)}`,
    'No spy.',
  ),
  ban(`${vi}[callee.property.name="stubGlobal"][arguments.0.value="fetch"]`, 'No fetch stub (W6).'),
  ban(`${viMock}[arguments.0.value=${rel}]`, 'No internal vi.mock/doMock (W6).'),
  ban(
    `${viMock}[arguments.0.type="ImportExpression"][arguments.0.source.value=${rel}]`,
    'No mock.',
  ),
];
const srcBase = [...catchBans, ...orBans, ...tryBans, ...jsonBans, ...testBranchBans, ...fetchBans];
const ignores =
  'dist/**,dist-electron/**,node_modules/**,coverage/**,reports/**,docs/**,eval/**,spike/**,scripts/**,*.cjs,*.mjs'.split(
    ',',
  );

export default tseslint.config(
  { ignores },
  js.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  {
    files: ['**/*.{ts,tsx}'],
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    linterOptions: { reportUnusedDisableDirectives: 'error' },
    plugins: { wordie: wordiePlugin },
    processor: 'wordie/guardDisable',
    rules: {
      '@typescript-eslint/strict-boolean-expressions': 'error',
      '@typescript-eslint/prefer-nullish-coalescing': 'error',
      '@typescript-eslint/no-unnecessary-condition': 'error',
      '@typescript-eslint/no-unnecessary-type-assertion': 'error',
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/ban-ts-comment': tsComment({ descriptionFormat: '^: ADR-\\d{4}' }),
      'no-console': 'error',
      'no-empty': ['error', { allowEmptyCatch: false }],
      'max-lines': ['error', { max: thresholds.fileLinesMax }],
      'max-lines-per-function': ['error', { max: thresholds.functionLinesMax }],
      complexity: ['error', { max: thresholds.cyclomaticComplexityMax }],
      'max-depth': ['error', { max: thresholds.nestingDepthMax }],
      'wordie/no-noisy-comments': 'error',
      'no-restricted-syntax': ['error', ...srcBase, ...langBans],
    },
  },
  {
    files: ['src/domain/**', 'src/main/services/**'],
    linterOptions: { noInlineConfig: true },
    rules: { '@typescript-eslint/ban-ts-comment': tsComment(true) },
  },
  {
    files: ['src/renderer/{pages,components}/**/*.tsx', 'src/renderer/App.tsx'],
    rules: { 'max-lines': ['error', { max: thresholds.uiComponentLinesMax }] },
  },
  { files: allowlist.consoleAllowed, rules: { 'no-console': 'off' } },
  syntax(allowlist.languageRegexAllowed, srcBase),
  ...allowlist.boundaries.map((g) =>
    syntax(
      [g],
      catchBans,
      langBans,
      testBranchBans,
      allowlist.jsonParseAllowed.includes(g) ? [] : jsonBans,
      allowlist.fetchAllowed.includes(g) ? [] : fetchBans,
    ),
  ),
  syntax(['test/**/*.{ts,tsx}'], catchBans, orBans, jsonBans, langBans, mockBans),
  syntax(allowlist.testHarnessAllowed, catchBans, orBans, langBans),
  {
    files: ['test/**/*.test.{ts,tsx}'],
    plugins: { vitest },
    rules: {
      'vitest/expect-expect': 'error',
      'vitest/no-disabled-tests': 'error',
      'vitest/no-focused-tests': 'error',
    },
  },
);
