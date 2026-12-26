// Proves that e2e runs from two checkouts work at the same time and leave nothing
// behind. Linux only: it reads /proc and uses ss.
//
//   node scripts/prove-parallel-e2e.ts <checkout> <other checkout>
import { spawn, execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createWriteStream, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { scratchDir } from './scratch-dir.mjs';

const MARKER = 'JULIA_PARALLEL_PROOF';
const id = randomUUID();
const directories = process.argv.slice(2).map(path => resolve(path));
if (directories.length !== 2 || directories[0] === directories[1]) {
  console.error('usage: node scripts/prove-parallel-e2e.ts <checkout> <other checkout>');
  process.exit(2);
}

/** Every process either run started, however far down, inherits the marker. */
function marked(pid: number): boolean {
  try {
    return readFileSync(`/proc/${pid}/environ`, 'utf8').split('\0').includes(`${MARKER}=${id}`);
  } catch {
    return false;
  }
}

const listeners = () => execFileSync('ss', ['-ltnpH'], { encoding: 'utf8' }).split('\n').filter(Boolean).flatMap(line => {
  const port = Number(line.split(/\s+/)[3]?.split(':').pop());
  return [...line.matchAll(/pid=(\d+)/g)].map(([, pid]) => ({ port, pid: Number(pid) }));
});

const out = join(scratchDir, 'parallel-proof', id.slice(0, 8));
mkdirSync(out, { recursive: true });
const ports = [new Set<number>(), new Set<number>()];
const groups: number[] = [];

const runs = directories.map((directory, index) => {
  const log = createWriteStream(join(out, `run-${index + 1}.log`));
  const started = Date.now();
  const child = spawn('pnpm', ['run', 'test:e2e', '--reporter=line'], {
    cwd: directory, detached: true, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, [MARKER]: id, JULIA_PARALLEL_RUN: String(index) },
  });
  groups.push(child.pid!);
  child.stdout.pipe(log, { end: false });
  child.stderr.pipe(log, { end: false });
  return new Promise<{ directory: string; exitCode: number | null; started: number; ended: number; log: string }>(done =>
    child.once('close', exitCode => done({ directory, exitCode, started, ended: Date.now(), log: join(out, `run-${index + 1}.log`) })));
});

const sample = setInterval(() => {
  for (const { port, pid } of listeners()) {
    if (!marked(pid)) continue;
    const environment = readFileSync(`/proc/${pid}/environ`, 'utf8').split('\0');
    ports[environment.includes('JULIA_PARALLEL_RUN=1') ? 1 : 0].add(port);
  }
}, 1000);

for (const name of ['SIGINT', 'SIGTERM'] as const) {
  process.once(name, () => {
    for (const group of groups) try { process.kill(-group, name); } catch {}
  });
}

const results = await Promise.all(runs);
clearInterval(sample);
await new Promise(done => setTimeout(done, 3000));

const survivors = readdirSync('/proc').filter(name => /^\d+$/.test(name)).map(Number).filter(pid => pid !== process.pid && marked(pid));
const used = new Set([...ports[0], ...ports[1]]);
const stillListening = [...new Set(listeners().map(entry => entry.port).filter(port => used.has(port)))];
const overlapSeconds = Math.round((Math.min(...results.map(r => r.ended)) - Math.max(...results.map(r => r.started))) / 1000);
const report = {
  runs: results.map((result, index) => ({
    directory: result.directory, exitCode: result.exitCode, seconds: Math.round((result.ended - result.started) / 1000),
    listenedOn: [...ports[index]].sort((a, b) => a - b), log: result.log,
  })),
  overlapSeconds,
  processesLeft: survivors,
  portsStillListening: stillListening,
};
const pass = results.every(result => result.exitCode === 0) && ports.every(set => set.size >= 3)
  && ![...ports[0]].some(port => ports[1].has(port)) && !survivors.length && !stillListening.length;
console.log(JSON.stringify({ pass, ...report }, null, 2));
process.exitCode = pass ? 0 : 1;
