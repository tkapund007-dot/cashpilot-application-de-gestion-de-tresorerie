import { defineConfig } from 'vitest/config';
import path from 'path';
export default defineConfig({
  resolve: { alias: { '@': path.resolve(import.meta.dirname, 'src') } },
  test: { environment: 'node', testTimeout: 60000, hookTimeout: 60000, include: ['tests/**/*.test.ts'] },
});
