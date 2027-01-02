// `pnpm test:e2e`. The whole household suite runs in parts side by side (JUL-546); a run that
// names a file or a flag or drives an address is one plain `e2e run` with what it was given, and
// the whole demonstration suite is one such run of the files only it can run. A part that runs nothing stops the others.
//
// Each part is a run of its own: its files (suite-parts.ts), its emulators on free ports, its
// server with its own `.next` folder and its results in `.e2e/part-<n>`. The parts share this tree, so a test that writes into
// it is tagged `alone` and runs after them.
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

import { DEMO_ONLY, diedAtStart, divide, partProblem, wholeSuite, type Report } from './suite-parts.ts';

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

/** The part that ran nothing, which the others were stopped for. */
let dead: string | undefined;

/** Runs one part and says why it failed, or null when it passed. */
async function part(name: string, output: string, extra: string[], dist: string, tests?: number): Promise<string | null> {
  const report = join(skill, output, 'report.json');
  const log = `.e2e/logs/${name.replace(' ', '-')}.log`;
  // A report or a server log left by an earlier run must never stand for this one.
  rmSync(report, { force: true });
  rmSync(join(skill, log), { force: true });
  const env: NodeJS.ProcessEnv = { ...process.env, JULIA_VERIFY_DIST_DIR: dist, JULIA_E2E_LOG: log };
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
  if (dead) return `stopped, because ${dead} ran nothing`;
  if (diedAtStart(read)) {
    dead = name;
    console.log(`${name} ran nothing: stopping the other parts. Its error is above.`);
    children.forEach(child => child.kill('SIGTERM'));
  }
  const problem = partProblem(code, read);
  if (problem || tests === undefined) return problem;
  const { selected } = read!.run.summary;
  return selected === tests ? null : `took ${selected} tests of the ${tests} listed for it`;
}

/** Every test the whole suite holds but those that run alone, as `e2e list` collects them. */
function listed(): { file: string }[] {
  const { status, stdout, stderr } = spawnSync('e2e', ['list', '--config', 'e2e.config.ts', '--exclude-tag', 'alone', '--reporter', 'json'], { cwd: skill, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (status === 0) return (JSON.parse(stdout) as { pairs: { file: string }[] }).pairs;
  console.error(`The tests could not be listed.\n${stdout}${stderr}`);
  return process.exit(1);
}

const whole = wholeSuite(args, process.env);
if (whole !== 'household') {
  process.exit(await run(whole === 'demo' ? DEMO_ONLY : [], process.env));
}
const parts = divide(listed(), Number(process.env.JULIA_E2E_PARTS ?? 3));
const names = parts.map((_, at) => `part ${at + 1}`);
const dirs = names.map((_, at) => distDir(at + 1));
parts.forEach(({ files, tests }, at) => console.log(`${names[at]}: ${tests} tests of ${files.join(' ')}`));
const problems = await Promise.all(parts.map(({ files, tests }, at) =>
  part(names[at], `.e2e/part-${at + 1}`, [...files, '--exclude-tag', 'alone'], dirs[at], tests)));
if (!dead) {
  names.push('alone');
  problems.push(await part('alone', '.e2e/alone', ['--tag', 'alone'], dirs[0]));
}

const failed = problems.flatMap((problem, at) => (problem ? [`${names[at]}: ${problem}`] : []));
console.log(failed.length ? `\nFAILED\n${failed.join('\n')}` : `\nEvery part passed: ${names.join(', ')}.`);
process.exit(failed.length ? 1 : 0);
