const forbid = (name, from, to) => ({ name, severity: 'error', from, to });
const pkg = (names) => `(?:^|node_modules/)(?:${names})(?:/|$)`;

module.exports = {
  forbidden: [
    forbid('no-circular', {}, { circular: true }),
    forbid(
      'no-node-core-outside-main-preload',
      { path: '^src/(shared|text/lang|domain|renderer)/' },
      { dependencyTypes: ['core'] },
    ),
    forbid(
      'shared-isolation',
      { path: '^src/shared/' },
      { path: `^src/(domain|text|main|preload|renderer)/|${pkg('electron')}` },
    ),
    forbid(
      'text-lang-isolation',
      { path: '^src/text/lang/' },
      { path: `^src/(domain|main|preload|renderer)/|${pkg('electron')}` },
    ),
    forbid(
      'domain-isolation',
      { path: '^src/domain/' },
      {
        path: `^src/(main|preload|renderer)/|${pkg('electron|better-sqlite3|@huggingface/transformers')}`,
      },
    ),
    forbid(
      'main-services-isolation',
      { path: '^src/main/services/' },
      { path: `^src/(preload|renderer)/|${pkg('better-sqlite3')}` },
    ),
    forbid(
      'main-boundary-no-services',
      { path: '^src/main/boundary/', pathNot: '^src/main/boundary/ipc-handlers/' },
      { path: '^src/main/services/' },
    ),
    forbid(
      'main-boundary-no-renderer',
      { path: '^src/main/boundary/' },
      { path: '^src/renderer/' },
    ),
    forbid(
      'preload-isolation',
      { path: '^src/preload/' },
      { path: '^src/(domain|main|renderer|text)/|^src/shared/(?!contracts/)' },
    ),
    forbid(
      'renderer-isolation',
      { path: '^src/renderer/' },
      {
        path: `^src/(main|preload)/|${pkg('electron|better-sqlite3|@huggingface/transformers')}`,
      },
    ),
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    tsPreCompilationDeps: true,
    tsConfig: { fileName: 'tsconfig.json' },
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'require', 'node', 'default'],
    },
  },
};
