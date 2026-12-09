// npm run test:coverage — full suite with V8 coverage, including the ExtendScript host (src/jsx/*.ts).
// The host tests run the compiled bundle in node:vm; this builds a source-mapped twin of that bundle and tells
// tests/jsxCoverageSetup.ts to use it, so host coverage lands on the TypeScript sources.
// Extra arguments are passed to vitest, e.g. `npm run test:coverage -- tests/effectsHost.test.ts`.
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const run = (command, args, env = {}) => {
  const res = spawnSync(command, args, {
    cwd: root,
    stdio: 'inherit',
    shell: process.platform === 'win32',
    env: { ...process.env, ...env },
  });
  if (res.status !== 0) process.exit(res.status ?? 1);
};

run('node', ['scripts/build-jsx.mjs']);
run('node', ['scripts/build-jsx-coverage.mjs']);
run(
  'npx',
  [
    'vitest',
    'run',
    '--testTimeout=30000',
    '--coverage',
    '--coverage.reporter=text-summary',
    '--coverage.reporter=json',
    '--coverage.include=src/**',
    // the source-mapped host bundle is reported as the src/jsx files it maps to; the src/jsx placeholders for
    // "never loaded" files would clash with those entries, so they are excluded from the untested-files pass
    '--coverage.include=dist/jsx/albert-ppro.cov.js',
    '--coverage.exclude=src/jsx/**',
    ...process.argv.slice(2),
  ],
  { ALBERT_JSX_COVERAGE: '1' },
);
