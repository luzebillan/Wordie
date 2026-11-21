export default {
  testRunner: 'vitest',
  vitest: { configFile: 'vitest.config.ts' },
  mutate: [
    'src/domain/**/*.ts',
    'src/text/lang/**/*.ts',
    'src/main/services/rewrite-service.ts',
    'src/main/services/migration-service.ts',
    '!src/**/*.test.ts',
    '!src/**/*.d.ts',
  ],
  thresholds: { high: 80, low: 70, break: 70 },
  tempDirName: 'reports/stryker-tmp',
  reporters: ['clear-text', 'json', 'html'],
  htmlReporter: { fileName: 'reports/mutation/mutation.html' },
  jsonReporter: { fileName: 'reports/mutation/mutation.json' },
};
