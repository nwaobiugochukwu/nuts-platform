#!/usr/bin/env node
// A size budget for the web app's JavaScript, so it cannot grow unnoticed.
//
//   npm run build --prefix apps/web                  # needs about 3 GB of free memory
//   node scripts/check-bundle-budget.mjs --record    # writes the current sizes as the baseline
//   node scripts/check-bundle-budget.mjs             # later: fails if they grew past the tolerance
//
// It measures every JavaScript file the browser can download (`.next/static/chunks`), gzipped, and
// compares the total and the largest file with `scripts/bundle-budget.json`. Options: --dir <path>
// (default apps/web/.next/static/chunks), --tolerance <percent> (default 10), --baseline <file>.
import { gzipSync } from 'node:zlib';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

/** Every .js file under `dir`, with its gzipped size in bytes. */
export function measureChunks(dir) {
  const files = [];
  const walk = (current) => {
    for (const name of readdirSync(current)) {
      const full = join(current, name);
      if (statSync(full).isDirectory()) walk(full);
      else if (name.endsWith('.js')) files.push({ file: full.slice(dir.length + 1), gzip: gzipSync(readFileSync(full)).length });
    }
  };
  walk(dir);
  files.sort((a, b) => b.gzip - a.gzip);
  return {
    files: files.length,
    totalGzip: files.reduce((sum, f) => sum + f.gzip, 0),
    largestGzip: files[0]?.gzip ?? 0,
    largestFile: files[0]?.file ?? '',
  };
}

/** What grew past the allowed percentage compared with the baseline. */
export function compare(measured, baseline, tolerancePercent = 10) {
  const limit = (value) => Math.round(value * (1 + tolerancePercent / 100));
  const problems = [];
  if (measured.totalGzip > limit(baseline.totalGzip)) {
    problems.push(`total JavaScript is ${measured.totalGzip} bytes gzipped, over the limit of ${limit(baseline.totalGzip)} (baseline ${baseline.totalGzip})`);
  }
  if (measured.largestGzip > limit(baseline.largestGzip)) {
    problems.push(`the largest file (${measured.largestFile}) is ${measured.largestGzip} bytes gzipped, over the limit of ${limit(baseline.largestGzip)} (baseline ${baseline.largestGzip})`);
  }
  return problems;
}

const kb = (bytes) => `${(bytes / 1024).toFixed(0)} KB`;

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const args = process.argv.slice(2);
  const opt = (name, fallback) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : fallback; };
  const dir = opt('--dir', 'apps/web/.next/static/chunks');
  const baselinePath = opt('--baseline', 'scripts/bundle-budget.json');
  if (!existsSync(dir)) {
    console.error(`No build found at ${dir}. Run: npm run build --prefix apps/web`);
    process.exit(2);
  }
  const measured = measureChunks(dir);
  console.log(`${measured.files} files, ${kb(measured.totalGzip)} gzipped in total; largest ${kb(measured.largestGzip)} (${measured.largestFile})`);
  if (args.includes('--record')) {
    writeFileSync(baselinePath, `${JSON.stringify({ recordedAt: new Date().toISOString(), ...measured }, null, 2)}\n`);
    console.log(`Baseline written to ${baselinePath}`);
    process.exit(0);
  }
  if (!existsSync(baselinePath)) {
    console.error(`No baseline at ${baselinePath}. Record one with --record after a build you are happy with.`);
    process.exit(2);
  }
  const problems = compare(measured, JSON.parse(readFileSync(baselinePath, 'utf8')), Number(opt('--tolerance', 10)));
  if (problems.length) {
    problems.forEach((p) => console.error(`Over budget: ${p}`));
    process.exit(1);
  }
  console.log('Within the bundle budget.');
}
