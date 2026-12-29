#!/usr/bin/env node
// Runs browser tests over and over, one run at a time, and says which ones only sometimes fail.
// A test that passes once proves little: run this on a change that touches a browser test, or
// when CI needed a rerun.
//
//   pnpm repeat-e2e                                   the household and decisions suites, 5 times
//   pnpm repeat-e2e --runs 20 tests/household/shopping.e2e.ts
//
// Paths are those `pnpm test:e2e` takes. Each run starts its own server and emulators, so it is
// as cold as CI's. Each run's output is kept in the folder the first line names.
// Exit 0 every run passed, 1 a run failed, 2 the arguments are wrong.
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripVTControlCharacters } from 'node:util';

import { scratchDir } from './scratch-dir.mjs';

const SUITES = ['tests/household', 'tests/decisions'];

/** The tests a run of the line reporter names as failed, without the line number that moves. */
export function failedTests(output: string): string[] {
  const plain = stripVTControlCharacters(output);
  return [...plain.matchAll(/^\s*Failed\s+×\s+\|?web\|?\s+(\S+?)(?::\d+)? > (.+?)\s*$/gm)].map(([, file, title]) => `${file} > ${title}`);
}

/** How many of the runs each test failed in, most first. */
export function tally(runs: string[][]): [string, number][] {
  const counts = new Map<string, number>();
  for (const failed of runs) for (const name of new Set(failed)) counts.set(name, (counts.get(name) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

export function parseArguments(args: string[]): { runs: number; files: string[] } | null {
  let runs = 5;
  const files: string[] = [];
  for (let at = 0; at < args.length; at += 1) {
    if (args[at] === '--runs') runs = Number(args[at += 1]);
    else if (args[at].startsWith('-')) return null;
    else files.push(args[at]);
  }
  return Number.isInteger(runs) && runs > 0 ? { runs, files: files.length ? files : SUITES } : null;
}

function main() {
  const asked = parseArguments(process.argv.slice(2));
  if (!asked) {
    console.error('usage: pnpm repeat-e2e [--runs N] [test files or folders]');
    process.exit(2);
  }
  const logs = join(scratchDir, 'repeat-e2e', new Date().toISOString().replace(/[:.]/g, '-'));
  mkdirSync(logs, { recursive: true });
  console.log(`Logs: ${logs}`);
  const runs: string[][] = [];
  let failedRuns = 0;
  for (let run = 1; run <= asked.runs; run += 1) {
    const started = Date.now();
    const result = spawnSync('pnpm', ['run', 'test:e2e', ...asked.files, '--reporter=line'], {
      cwd: fileURLToPath(new URL('..', import.meta.url)), encoding: 'utf8', maxBuffer: 256 * 1024 * 1024,
    });
    const output = `${result.stdout}${result.stderr}`;
    writeFileSync(join(logs, `run-${run}.log`), output);
    const failed = failedTests(output);
    runs.push(failed);
    const passed = result.status === 0;
    if (!passed) failedRuns += 1;
    console.log(`Run ${run}/${asked.runs}: ${passed ? 'passed' : `FAILED (${failed.length} tests${failed.length ? '' : ', see the log'})`} in ${Math.round((Date.now() - started) / 1000)} s`);
  }
  console.log(`\n${asked.runs - failedRuns} of ${asked.runs} runs passed.`);
  for (const [name, count] of tally(runs)) console.log(`${count}/${asked.runs} failed: ${name}`);
  process.exit(failedRuns ? 1 : 0);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
