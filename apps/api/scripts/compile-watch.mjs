#!/usr/bin/env node
/**
 * The one TypeScript compiler of the development stack.
 *
 * The api, events and workflows containers used to run a compiler each, three copies of the same
 * watch build holding about 1.9 GB between them. Now this runs once (the `compile` container),
 * writes `dist/` to a volume the three share, and they only run what it builds.
 *
 *   node scripts/compile-watch.mjs
 *
 * After the first build finishes (with or without type errors; `dist/` is still written) it
 * creates `dist/.ready`, which the other containers wait for (scripts/wait-for-dist.mjs), and it
 * keeps compiling on every change. Compiler output is passed through unchanged.
 */
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { pathToFileURL } from 'node:url';

export const READY_FILE = 'dist/.ready';
export const FIRST_BUILD_DONE = /Watching for file changes/;

/** Splits a stream of text chunks into lines, keeping a partial line for the next chunk. */
export function lineSplitter(onLine) {
  let rest = '';
  return (chunk) => {
    rest += chunk;
    const lines = rest.split(/\r?\n/);
    rest = lines.pop() ?? '';
    for (const line of lines) onLine(line);
  };
}

export function markReady(file = READY_FILE) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${new Date().toISOString()}\n`);
}

export function run({ command, args, readyFile = READY_FILE, onReady = markReady, out = process.stdout }) {
  let ready = false;
  const child = spawn(command, args, { stdio: ['inherit', 'pipe', 'pipe'] });
  const handle = lineSplitter((line) => {
    out.write(`${line}\n`);
    if (!ready && FIRST_BUILD_DONE.test(line)) {
      ready = true;
      onReady(readyFile);
      out.write(`[compile] first build finished; wrote ${readyFile}\n`);
    }
  });
  child.stdout.setEncoding('utf8').on('data', handle);
  child.stderr.setEncoding('utf8').on('data', handle);
  return child;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const child = run({
    command: process.execPath,
    args: [
      '../../node_modules/@typescript/native/lib/tsc.js',
      '-p',
      'tsconfig.build.json',
      '--watch',
      '--preserveWatchOutput',
      '--incremental',
      'false',
    ],
  });
  for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => child.kill(signal));
  child.on('exit', (code) => process.exit(code ?? 1));
}
