import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { compare, measureChunks } from './check-bundle-budget.mjs';

const fixture = () => {
  const dir = mkdtempSync(join(tmpdir(), 'bundle-'));
  mkdirSync(join(dir, 'nested'));
  writeFileSync(join(dir, 'a.js'), 'x'.repeat(5000));
  writeFileSync(join(dir, 'nested', 'b.js'), 'abcdefghij'.repeat(2000));
  writeFileSync(join(dir, 'style.css'), 'body{}'.repeat(500));
  return dir;
};

test('measureChunks counts only JavaScript, gzipped, and finds the largest file', () => {
  const dir = fixture();
  try {
    const m = measureChunks(dir);
    assert.equal(m.files, 2);
    assert.ok(m.totalGzip > 0 && m.totalGzip < 40_000);
    assert.equal(m.largestFile.endsWith('b.js') || m.largestFile.endsWith('a.js'), true);
    assert.ok(m.largestGzip <= m.totalGzip);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('compare accepts growth inside the tolerance and reports growth beyond it', () => {
  const baseline = { totalGzip: 1000, largestGzip: 400, largestFile: 'x.js' };
  assert.deepEqual(compare({ totalGzip: 1090, largestGzip: 430, largestFile: 'x.js' }, baseline, 10), []);
  const problems = compare({ totalGzip: 1200, largestGzip: 600, largestFile: 'big.js' }, baseline, 10);
  assert.equal(problems.length, 2);
  assert.match(problems[0], /total JavaScript/);
  assert.match(problems[1], /big\.js/);
});

test('shrinking is never a problem', () => {
  assert.deepEqual(compare({ totalGzip: 10, largestGzip: 5, largestFile: 'x.js' }, { totalGzip: 1000, largestGzip: 400 }), []);
});
