// Where `pnpm triage` remembers what it handed out.
import { mkdir, readFile, rename, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

import { parseState, type State } from './triage-plan.ts';

export async function readState(file: string): Promise<State> {
  try { return parseState(await readFile(file, 'utf8')); } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { handed: [] };
    throw error;
  }
}

async function writeState(file: string, state: State) {
  await writeFile(`${file}.tmp`, `${JSON.stringify(state, null, 2)}\n`);
  await rename(`${file}.tmp`, file);
}

const BEAT_MS = 5_000;
/** A lock not touched for this long was left by a run that died. */
const STALE_MS = 60_000;
/** Longer than a run takes, with 1Password and both services slow. */
const WAIT_MS = 10 * 60_000;

const code = (error: unknown) => (error as NodeJS.ErrnoException).code;

async function create(file: string): Promise<boolean> {
  try { await writeFile(file, `${process.pid}\n`, { flag: 'wx' }); return true; } catch (error) {
    if (code(error) === 'EEXIST') return false;
    throw error;
  }
}

async function stale(file: string): Promise<boolean> {
  try { return Date.now() - (await stat(file)).mtimeMs > STALE_MS; } catch (error) {
    if (code(error) === 'ENOENT') return false;
    throw error;
  }
}

/** Runs `work` while no other run holds `file`. */
async function locked<T>(file: string, work: () => Promise<T>): Promise<T> {
  const until = Date.now() + WAIT_MS;
  while (!await create(file)) {
    // Only one waiter may remove a dead run's lock, or a second could remove the first one's new lock.
    if (await stale(file) && await create(`${file}.break`)) {
      try { if (await stale(file)) await rm(file, { force: true }); } finally { await rm(`${file}.break`, { force: true }); }
      continue;
    }
    if (await stale(`${file}.break`)) await rm(`${file}.break`, { force: true });
    if (Date.now() > until) throw new Error(`Another triage run holds ${file}`);
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  const beat = setInterval(() => { const now = new Date(); utimes(file, now, now).catch(() => {}); }, BEAT_MS);
  try { return await work(); } finally {
    clearInterval(beat);
    await rm(file, { force: true });
  }
}

/** Reads, decides and writes as one step, one run at a time. No `state` in the answer means nothing is written. */
export async function handOut<T extends { state?: State }>(file: string, decide: (state: State) => Promise<T>): Promise<T> {
  await mkdir(dirname(file), { recursive: true });
  return locked(`${file}.lock`, async () => {
    const decided = await decide(await readState(file));
    if (decided.state) await writeState(file, decided.state);
    return decided;
  });
}
