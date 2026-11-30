import path from 'node:path';
import { defineConfig } from 'vitest/config';

// Unit tests of the framework-free logic in src/lib (no DOM needed). Browser behaviour is covered
// by Playwright (e2e/) and Storybook.
export default defineConfig({
  resolve: { alias: { '@': path.resolve(__dirname, 'src') } },
  test: { environment: 'node', include: ['src/**/*.test.ts'] },
});
