// npm run test:coverage — full suite with V8 coverage, including the ExtendScript host (src/jsx/*.ts).
//
// The host code is exercised two ways: tests import some src/jsx modules directly (measured natively by vitest), and
// others run the compiled bundle inside node:vm. To see both, the suite runs twice:
//   pass 1 (coverage/native): normal run, native coverage of everything vitest loads itself;
//   pass 2 (coverage/host):   ALBERT_JSX_COVERAGE=1 swaps the bundle for a source-mapped twin
//                             (scripts/build-jsx-coverage.mjs + tests/jsxCoverageSetup.ts); only the mapped src/jsx counts.
// scripts/coverage-summary.mjs then unions src/jsx per line across the two and prints the totals.
// Extra arguments go to both vitest runs, e.g. `npm run test:coverage -- tests/hostUtils.test.ts`.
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
const extra = process.argv.slice(2);
const vitest = (dir, include, env, exclude = []) =>
  run(
    'npx',
    [
      'vitest',
      'run',
      '--testTimeout=30000',
      '--coverage',
      '--coverage.reporter=json',
      `--coverage.reportsDirectory=${dir}`,
      ...include.map((pattern) => `--coverage.include=${pattern}`),
      ...exclude.map((pattern) => `--coverage.exclude=${pattern}`),
      ...extra,
    ],
    env,
  );

run('node', ['scripts/build-jsx.mjs']);
run('node', ['scripts/build-jsx-coverage.mjs']);
vitest('coverage/native', ['src/**']);
// src/jsx is excluded here so the native entries (a different statement map for the same files) cannot swallow the
// mapped ones; they are already in pass 1.
vitest('coverage/host', ['src/**', 'dist/jsx/albert-ppro.cov.js'], { ALBERT_JSX_COVERAGE: '1' }, ['src/jsx/**']);
run('node', ['scripts/coverage-summary.mjs', 'coverage/native', 'coverage/host']);
