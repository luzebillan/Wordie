import { builtinModules } from 'node:module';
import { defineConfig } from 'vite';

export default defineConfig({
  build: {
    outDir: 'dist-electron/main',
    emptyOutDir: true,
    lib: {
      entry: 'src/main/index.ts',
      formats: ['es'],
      fileName: () => 'index.js',
    },
    rollupOptions: {
      external: [
        'electron',
        'better-sqlite3',
        'kysely',
        '@huggingface/transformers',
        'electron-updater',
        ...builtinModules,
        /^node:/,
      ],
    },
  },
});
