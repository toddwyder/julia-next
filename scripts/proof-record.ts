// A run record says which command ran at which commit, what it printed and which files it wrote.
// `pnpm proof-run` writes one; `pnpm close-card` takes no other kind of evidence.
//   pnpm proof-run [--out <folder>] [--file <file or folder the command writes>]... -- <command>
// The command is a package.json script (`pnpm smoke`) or a repository script (`node scripts/x.ts`,
// `node --test lib/x.test.ts`), and the checkout must be clean, so that the commit says what ran.
// A record shows that nothing was edited afterwards. It cannot show that nobody wrote one by hand.
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { redact } from './observe-plan.ts';

export type RunRecord = {
  record: 'julia-proof-run/1';
  head: string;
  command: string[];
  startedAt: string;
  exit: number;
  output: string;
  outputSha256: string;
  files: { path: string; sha256: string }[];
};

export const RECORD_SUFFIX = '.run.json';
export const sha256 = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');

const REPOSITORY_FILE = /^(?!\/)(?!.*\.\.)[\w./[\]-]+\.(ts|mjs|js)$/;

/** The repository file a command runs or the package.json script it names; null when it is neither. */
export function producer(command: string[]): { script: string } | { file: string } | null {
  const [program, ...rest] = command;
  if (program === 'pnpm') {
    const words = rest.filter(arg => !arg.startsWith('-'));
    const script = words[0] === 'run' ? words[1] : words[0];
    return script && !['exec', 'dlx', 'node'].includes(script) ? { script } : null;
  }
  if (program !== 'node' || rest.some(arg => /^(-e|-p|--eval|--print)\b/.test(arg))) return null;
  const file = rest.find(arg => !arg.startsWith('-'));
  return file && REPOSITORY_FILE.test(file) ? { file } : null;
}

export function parseRecord(text: string): RunRecord | string {
  let found: Partial<RunRecord>;
  try { found = JSON.parse(text); } catch { return 'is not a run record (not JSON)'; }
  if (found?.record !== 'julia-proof-run/1' || !Array.isArray(found.command) || !Array.isArray(found.files) || typeof found.output !== 'string' || typeof found.head !== 'string') return 'is not a run record';
  if (sha256(found.output) !== found.outputSha256) return 'was changed after the run: its output does not match its hash';
  return found as RunRecord;
}

/**
 * Node's own tracing prints what a child process is given, passwords included. Node reads these
 * before the first line of a script runs, so deleting them there does nothing: refuse to start.
 */
export function tracingProblem(env: NodeJS.ProcessEnv = process.env): string | null {
  const set = ['NODE_DEBUG', 'NODE_DEBUG_NATIVE'].filter(name => env[name]);
  if (/--(trace|inspect|debug)/.test(env.NODE_OPTIONS ?? '')) set.push('NODE_OPTIONS');
  return set.length ? `${set.join(' and ')} would print what is passed to other programs; unset it and run again` : null;
}

export async function record(command: string[], { out, files, cwd = process.cwd() }: { out: string; files: string[]; cwd?: string }): Promise<{ path: string; exit: number }> {
  const tracing = tracingProblem();
  if (tracing) throw new Error(tracing);
  if (!producer(command)) throw new Error('the command must be a package.json script or a repository script run with node');
  const git = (...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
  if (git('status', '--porcelain')) throw new Error('the checkout has uncommitted changes, so no commit says what would run');
  const head = git('rev-parse', 'HEAD');
  const started = Date.now();
  let output = '';
  const exit = await new Promise<number>((done, fail) => {
    // Debug logging in the child prints credentials.
    const env = { ...process.env };
    for (const name of ['DEBUG', 'DEBUG_FILE', 'PWDEBUG']) delete env[name];
    const child = spawn(command[0], command.slice(1), { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
    // Shown a whole line at a time, so that nothing is printed before it is redacted.
    const shown = [child.stdout, child.stderr].map(stream => {
      let rest = '';
      stream.on('data', (chunk: Buffer) => {
        output += chunk;
        const lines = (rest + chunk).split('\n');
        rest = lines.pop()!;
        if (lines.length) process.stdout.write(`${redact(lines.join('\n'))}\n`);
      });
      return () => { if (rest) process.stdout.write(redact(rest)); };
    });
    child.on('error', fail);
    child.on('close', code => { for (const flush of shown) flush(); done(code ?? 1); });
  });
  const written = [];
  for (const target of files.map(path => resolve(cwd, path))) {
    // A folder stands for the files this run wrote in it, for a command that names them by time.
    const folder = (await stat(target)).isDirectory();
    const found = folder ? (await readdir(target, { recursive: true, withFileTypes: true })).filter(entry => entry.isFile()).map(entry => join(entry.parentPath, entry.name)) : [target];
    let made = 0;
    for (const file of found) {
      // A file left from earlier was not made by this run.
      if ((await stat(file)).mtimeMs < started - 1000) {
        if (folder) continue;
        throw new Error(`${file} was not written by this run`);
      }
      written.push({ path: file, sha256: sha256(await readFile(file)) });
      made += 1;
    }
    if (!made) throw new Error(`${target} holds no file written by this run`);
  }
  output = redact(output).slice(-2_000_000);
  const made: RunRecord = { record: 'julia-proof-run/1', head, command, startedAt: new Date(started).toISOString(), exit, output, outputSha256: sha256(output), files: written };
  await mkdir(out, { recursive: true, mode: 0o700 });
  const path = join(out, `${head.slice(0, 8)}-${command.slice(0, 3).join('-').replace(/[^\w.-]+/g, '_')}-${started}${RECORD_SUFFIX}`);
  // What a run printed is for its owner to read.
  await writeFile(path, JSON.stringify(made, null, 1), { mode: 0o600 });
  return { path, exit };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const split = args.indexOf('--');
  const options = args.slice(0, split < 0 ? 0 : split);
  let out = join(homedir(), '.local/state/julia-proof/runs');
  const files: string[] = [];
  try {
    for (let index = 0; index < options.length; index += 2) {
      if (!options[index + 1]) throw new Error('usage');
      if (options[index] === '--out') out = options[index + 1];
      else if (options[index] === '--file') files.push(options[index + 1]);
      else throw new Error('usage');
    }
    if (split < 0 || args.length === split + 1) throw new Error('usage');
    const made = await record(args.slice(split + 1), { out, files });
    console.log(`\nrun record: ${made.path}`);
    process.exitCode = made.exit;
  } catch (error) {
    const message = (error as Error).message;
    console.error(message === 'usage' ? 'usage: pnpm proof-run [--out <folder>] [--file <path>]... -- <command>' : `NOT RECORDED: ${message}`);
    process.exitCode = 2;
  }
}
