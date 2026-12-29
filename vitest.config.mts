import path from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { alias: { '@': path.resolve(import.meta.dirname) } },
  test: { testTimeout: 60_000, hookTimeout: 120_000, env: { DATA_FOLDER: path.resolve(import.meta.dirname, 'tests/data') } },
});
