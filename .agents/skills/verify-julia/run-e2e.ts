// `pnpm test:e2e`. The whole household suite runs in parts side by side (JUL-546); a run that
// names a file or a flag, drives an address or drives the demonstration library is one plain
// `e2e run` with what it was given.
//
// Each part is a run of its own: its emulators on free ports, its server with its own `.next`
// folder and its results in `.e2e/part-<n>`. The parts share this tree, so a test that writes into
// it is tagged `alone` and runs after them.
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

import { partProblem, wholeSuite, type Report } from './suite-parts.ts';

const skill = import.meta.dirname;
const root = join(skill, '../../..');
const args = process.argv.slice(2);
const children = new Set<ReturnType<typeof spawn>>();
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => children.forEach(child => child.kill(signal)));

/** Runs `e2e run` and gives its exit code, with each line marked when a name is given. */
function run(extra: string[], env: NodeJS.ProcessEnv, name?: string): Promise<number> {
  return new Promise(resolve => {
    const child = spawn('e2e', ['run', '--config', 'e2e.config.ts', ...args, ...extra], { cwd: skill, env, stdio: name ? ['ignore', 'pipe', 'pipe'] : 'inherit' });
    children.add(child);
    for (const stream of name ? [child.stdout!, child.stderr!] : []) createInterface({ input: stream }).on('line', line => console.log(`[${name}] ${line}`));
    child.once('error', error => { console.error(`${name ?? 'e2e'} did not start: ${error.message}`); resolve(1); });
    child.once('close', code => { children.delete(child); resolve(code ?? 1); });
  });
}

/** The tsconfig a part's server is given: Next leaves one that extends another alone. */
function distDir(part: number): string {
  const folder = join('.next', 'e2e-parts', String(part));
  mkdirSync(join(root, folder), { recursive: true });
  writeFileSync(join(root, folder, 'tsconfig.json'), JSON.stringify({ extends: '../../../tsconfig.json' }));
  return join(folder, 'dist');
}

/** Runs one part and says why it failed, or null when it passed. */
async function part(name: string, output: string, extra: string[], dist: string): Promise<string | null> {
  const report = join(skill, output, 'report.json');
  // A report left by an earlier run must never stand for this one.
  rmSync(report, { force: true });
  const env: NodeJS.ProcessEnv = { ...process.env, JULIA_VERIFY_DIST_DIR: dist };
  // Each part chooses its own ports.
  delete env.JULIA_EMULATOR_STACK;
  const started = Date.now();
  const code = await run([...extra, '--output', output], env, name);
  let read: Report | null = null;
  try {
    read = JSON.parse(readFileSync(report, 'utf8')) as Report;
  } catch {
    // unreported: a missing report is the part's failure, said below
  }
  console.log(`${name}: exit ${code} after ${Math.round((Date.now() - started) / 1000)} s, ${JSON.stringify(read?.run.summary ?? 'no report')}`);
  return partProblem(code, read);
}

if (!wholeSuite(args, process.env)) {
  process.exit(await run([], process.env));
}
const count = Number(process.env.JULIA_E2E_PARTS ?? 2);
const names = Array.from({ length: count }, (_, at) => `part ${at + 1}`);
const dirs = names.map((_, at) => distDir(at + 1));
const problems = await Promise.all(names.map((name, at) =>
  part(name, `.e2e/part-${at + 1}`, ['--shard', `${at + 1}/${count}`, '--exclude-tag', 'alone'], dirs[at])));
names.push('alone');
problems.push(await part('alone', '.e2e/alone', ['--tag', 'alone'], dirs[0]));

const failed = problems.flatMap((problem, at) => (problem ? [`${names[at]}: ${problem}`] : []));
console.log(failed.length ? `\nFAILED\n${failed.join('\n')}` : `\nEvery part passed: ${names.join(', ')}.`);
process.exit(failed.length ? 1 : 0);
