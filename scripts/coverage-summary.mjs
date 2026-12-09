// Prints coverage totals from one or more vitest coverage-final.json directories.
// src/jsx files can be covered both natively and through the vm bundle; they are unioned per source line.
// Usage: node scripts/coverage-summary.mjs <dir> [<dir>...]   (add `--top=N` for the N least covered files)
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const dirs = args.filter((a) => !a.startsWith('--'));
const topArg = args.find((a) => a.startsWith('--top='));
const top = topArg ? Number(topArg.slice(6)) : 25;

const norm = (p) => p.replace(/\\/g, '/');
const isHostFile = (p) => /\/src\/jsx\//.test(norm(p));

/** file -> { lines: Map<line, covered>, statements: [count...] } merged across directories */
const files = new Map();
for (const dir of dirs) {
  const raw = JSON.parse(fs.readFileSync(path.join(dir, 'coverage-final.json'), 'utf8'));
  for (const [file, cov] of Object.entries(raw)) {
    const key = norm(file);
    if (/cov\.js$/.test(key)) continue;
    const entry = files.get(key) ?? { host: isHostFile(key), lines: new Map(), statements: [], fnCovered: 0, fnTotal: 0 };
    files.set(key, entry);
    for (const [id, count] of Object.entries(cov.s)) {
      const line = cov.statementMap[id].start.line;
      entry.lines.set(line, Boolean(entry.lines.get(line)) || count > 0);
    }
    if (!entry.host || dirs.length === 1) {
      entry.statements = Object.values(cov.s);
      entry.fnTotal = Object.keys(cov.f).length;
      entry.fnCovered = Object.values(cov.f).filter((c) => c > 0).length;
    }
  }
}

let stmtCovered = 0;
let stmtTotal = 0;
const rows = [];
for (const [file, e] of files) {
  let covered;
  let total;
  if (e.host) {
    total = e.lines.size;
    covered = [...e.lines.values()].filter(Boolean).length;
  } else {
    total = e.statements.length;
    covered = e.statements.filter((c) => c > 0).length;
  }
  stmtCovered += covered;
  stmtTotal += total;
  rows.push({ file: file.replace(/^.*\/(src\/)/, '$1'), covered, total, uncovered: total - covered, host: e.host });
}

const pct = (a, b) => (b === 0 ? '100.0' : ((a / b) * 100).toFixed(1));
const host = rows.filter((r) => r.host);
console.log('\n=== Coverage (src/jsx counted per line across native + vm runs, everything else per statement) ===');
console.log(`TOTAL   ${stmtCovered} / ${stmtTotal}  ${pct(stmtCovered, stmtTotal)}%   files ${rows.length}`);
console.log(
  `src/jsx ${host.reduce((a, r) => a + r.covered, 0)} / ${host.reduce((a, r) => a + r.total, 0)}  ${pct(
    host.reduce((a, r) => a + r.covered, 0),
    host.reduce((a, r) => a + r.total, 0),
  )}%`,
);
console.log(`\nLargest gaps (uncovered):`);
for (const r of rows.sort((a, b) => b.uncovered - a.uncovered).slice(0, top)) {
  console.log(`${String(r.uncovered).padStart(5)} uncovered  ${pct(r.covered, r.total).padStart(5)}%  ${r.file}${r.host ? '  [lines]' : ''}`);
}
