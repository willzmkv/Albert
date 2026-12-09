import { defineConfig } from 'vitest/config';
import path from 'node:path';

export default defineConfig({
  resolve: {
    alias: {
      '@shared': path.resolve(__dirname, 'src/shared'),
      '@node': path.resolve(__dirname, 'src/node'),
    },
  },
  test: {
    environment: 'node',
    setupFiles: ['tests/isolateUserData.ts', 'tests/jsxCoverageSetup.ts'],
    include: ['tests/**/*.test.{ts,tsx}'],
  },
});
