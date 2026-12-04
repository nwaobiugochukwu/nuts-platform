import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { FIRST_BUILD_DONE, lineSplitter, markReady, run } from './compile-watch.mjs';

test('lineSplitter joins a line that arrives in pieces and keeps the tail for later', () => {
  const lines = [];
  const feed = lineSplitter((l) => lines.push(l));
  feed('Found 0 err');
  feed('ors. Watching for file changes.\nnext');
  feed(' line\r\n');
  assert.deepEqual(lines, ['Found 0 errors. Watching for file changes.', 'next line']);
});

test('the ready marker is recognised with or without type errors', () => {
  assert.ok(FIRST_BUILD_DONE.test('Found 0 errors. Watching for file changes.'));
  assert.ok(FIRST_BUILD_DONE.test('Found 3 errors. Watching for file changes.'));
  assert.ok(!FIRST_BUILD_DONE.test('Starting compilation in watch mode...'));
});

test('markReady creates the folder and the file', () => {
  const dir = mkdtempSync(join(tmpdir(), 'compile-watch-'));
  try {
    const file = join(dir, 'dist', '.ready');
    markReady(file);
    assert.ok(existsSync(file));
    assert.match(readFileSync(file, 'utf8'), /^\d{4}-\d{2}-\d{2}T/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('run passes the output through and marks ready once, after the first build', async () => {
  const written = [];
  const readyCalls = [];
  const script =
    "console.log('Starting compilation'); console.log('Found 0 errors. Watching for file changes.'); console.log('Found 0 errors. Watching for file changes.');";
  const child = run({
    command: process.execPath,
    args: ['-e', script],
    readyFile: 'dist/.ready',
    onReady: (f) => readyCalls.push(f),
    out: { write: (s) => written.push(s) },
  });
  await new Promise((resolve) => child.on('close', resolve));
  assert.deepEqual(readyCalls, ['dist/.ready']);
  assert.ok(written.join('').includes('Starting compilation'));
  assert.equal(written.filter((s) => s.includes('first build finished')).length, 1);
});
