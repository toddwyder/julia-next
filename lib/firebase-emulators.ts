// The Auth and Firestore emulators for one test run. Every run gets its own free
// ports and its own demo project, so runs from several worktrees of this repository
// do not touch each other. firebase.json keeps its ports for running them by hand.
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:net';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { killProcessGroupNow } from '../scripts/process-group.mjs';
import { scratchDir } from '../scripts/scratch-dir.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
// One record per started run, shared by every worktree on the machine.
const STATE = join(scratchDir, 'emulator-runs');
// Set on the Firebase CLI and inherited by everything it starts. Java runs in its
// own process group, so this is how a run's processes are all found, and only its own.
const MARKER = 'JULIA_EMULATOR_RUN';
const PORT_NAMES = ['auth', 'firestore', 'websocket', 'hub', 'logging'] as const;
// firebase-tools 15 refuses to start the emulators on an older runtime, and some
// machines (CI images included) keep a newer JDK beside the one on PATH.
const MINIMUM_JAVA = 21;

export type Stack = { run: string; projectId: string; ports: Record<(typeof PORT_NAMES)[number], number> };
type RunRecord = { run: string; owner: number; ownerStarted: string | null; config: string };

function javaMajor(home: string | null): number {
  const binary = home ? join(home, 'bin/java') : 'java';
  const result = spawnSync(binary, ['-version'], { encoding: 'utf8' });
  const version = /version "(\d+)/.exec(`${result.stdout}${result.stderr}`);
  return version ? Number(version[1]) : 0;
}

export function supportedJavaHome(): string | null {
  const jvm = '/usr/lib/jvm';
  const candidates = [
    process.env.JAVA_HOME,
    ...Object.entries(process.env).filter(([name]) => name.startsWith('JAVA_HOME_') && name !== 'JAVA_HOME').map(([, value]) => value),
    ...(existsSync(jvm) ? readdirSync(jvm).map(name => join(jvm, name)) : []),
  ].filter((home): home is string => Boolean(home));
  const found = candidates.find(home => existsSync(join(home, 'bin/java')) && javaMajor(home) >= MINIMUM_JAVA);
  if (found) return found;
  return javaMajor(null) >= MINIMUM_JAVA ? 'mine' : null;
}

/** Free ports, held open together while they are chosen so that no two are the same. */
export async function pickStack(): Promise<Stack> {
  const servers = await Promise.all(PORT_NAMES.map(() => new Promise<Server>((resolve, reject) => {
    const server = createServer().once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server));
  })));
  const ports = Object.fromEntries(PORT_NAMES.map((name, index) => {
    const address = servers[index].address();
    if (!address || typeof address === 'string') throw new Error('No port was assigned');
    return [name, address.port];
  })) as Stack['ports'];
  await Promise.all(servers.map(server => new Promise(done => server.close(done))));
  const run = randomBytes(4).toString('hex');
  return { run, projectId: `demo-julia-${run}`, ports };
}

/** What the app, the admin SDK and the tests read to find a run's emulators. */
export function emulatorEnv({ projectId, ports }: Stack) {
  const auth = `127.0.0.1:${ports.auth}`;
  const firestore = `127.0.0.1:${ports.firestore}`;
  return {
    NEXT_PUBLIC_FIREBASE_EMULATOR: '1',
    NEXT_PUBLIC_EMULATOR_PROJECT_ID: projectId,
    NEXT_PUBLIC_AUTH_EMULATOR_HOST: auth,
    NEXT_PUBLIC_FIRESTORE_EMULATOR_HOST: firestore,
    FIREBASE_AUTH_EMULATOR_HOST: auth,
    FIRESTORE_EMULATOR_HOST: firestore,
  };
}

/** When a process started, which tells it apart from a later one given the same id. */
function startedAt(pid: number): string | null {
  try {
    return readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1].split(' ')[19];
  } catch {
    return null;
  }
}

/** The live processes of one run. Linux only; elsewhere the list is empty. */
export function runProcesses(run: string): number[] {
  if (!existsSync('/proc')) return [];
  return readdirSync('/proc').filter(name => /^\d+$/.test(name)).map(Number).filter(pid => {
    if (pid === process.pid) return false;
    try {
      return readFileSync(`/proc/${pid}/environ`, 'utf8').split('\0').includes(`${MARKER}=${run}`);
    } catch {
      return false;
    }
  });
}

function killRun(run: string): void {
  for (const pid of runProcesses(run)) {
    try { process.kill(pid, 'SIGKILL'); } catch {}
  }
}

function ownerAlive({ owner, ownerStarted }: RunRecord): boolean {
  if (ownerStarted !== null) return startedAt(owner) === ownerStarted;
  try {
    process.kill(owner, 0);
    return true;
  } catch {
    return false;
  }
}

function forget({ run, config }: RunRecord): void {
  rmSync(config, { force: true });
  rmSync(join(STATE, `${run}.json`), { force: true });
}

/** Kills what runs left behind when their owner died without stopping them. A live owner's run is never touched. */
export function reapOrphans(): string[] {
  if (!existsSync(STATE)) return [];
  const reaped: string[] = [];
  for (const name of readdirSync(STATE).filter(name => name.endsWith('.json'))) {
    let record: RunRecord;
    try { record = JSON.parse(readFileSync(join(STATE, name), 'utf8')); } catch { continue; }
    if (ownerAlive(record)) continue;
    killRun(record.run);
    forget(record);
    reaped.push(record.run);
  }
  return reaped;
}

function writeRun(stack: Stack): RunRecord {
  const { ports } = stack;
  const config = join(ROOT, `.emulators-${stack.run}.json`);
  const record: RunRecord = { run: stack.run, owner: process.pid, ownerStarted: startedAt(process.pid), config };
  mkdirSync(STATE, { recursive: true });
  const draft = join(STATE, `${stack.run}.tmp`);
  writeFileSync(draft, JSON.stringify(record));
  renameSync(draft, join(STATE, `${stack.run}.json`));
  const { firestore } = JSON.parse(readFileSync(join(ROOT, 'firebase.json'), 'utf8'));
  const at = (port: number) => ({ host: '127.0.0.1', port });
  writeFileSync(config, JSON.stringify({
    firestore,
    emulators: {
      auth: at(ports.auth),
      firestore: { ...at(ports.firestore), websocketPort: ports.websocket },
      hub: at(ports.hub),
      logging: at(ports.logging),
      ui: { enabled: false },
      singleProjectMode: true,
    },
  }));
  return record;
}

async function reachable(port: number): Promise<boolean> {
  try {
    await fetch(`http://127.0.0.1:${port}/`);
    return true;
  } catch {
    return false;
  }
}

// A fresh Firestore emulator has taken over 3 s to answer the first request its rules judge,
// which is longer than the app waits to count a day's AI reading (lib/recipe-reading/daily-cap.ts).
// So a run's first test failed, only sometimes. This asks for that work before anything waits on it:
// a read and a write by a signed-in stranger, which the rules refuse, so nothing is stored.
export async function warmUp({ projectId, ports }: Stack): Promise<void> {
  const documents = `projects/${projectId}/databases/(default)/documents`;
  const api = `http://127.0.0.1:${ports.firestore}/v1/`;
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const claims = { iss: `https://securetoken.google.com/${projectId}`, aud: projectId, sub: 'warm-up', user_id: 'warm-up', iat: now, auth_time: now, exp: now + 60, email: 'warm-up@nowhere.test', email_verified: true, firebase: { identities: {}, sign_in_provider: 'google.com' } };
  const headers = { Authorization: `Bearer ${encode({ alg: 'none', typ: 'JWT' })}.${encode(claims)}.`, 'Content-Type': 'application/json' };
  const name = `${documents}/usage/warm-up`;
  const signal = AbortSignal.timeout(30_000);
  await (await fetch(`${api}${name}`, { headers, signal })).arrayBuffer();
  const writes = [{ update: { name, fields: { count: { integerValue: '1' } } }, currentDocument: { exists: false } }];
  await (await fetch(`${api}${documents}:commit`, { method: 'POST', headers, signal, body: JSON.stringify({ writes }) })).arrayBuffer();
}

type Options = { stack?: Stack; timeoutMs?: number; signal?: AbortSignal };

/**
 * Starts one run's emulators with nothing in them, and stops them when this
 * process ends. An aborted `signal` stops them even while they are still starting.
 */
export async function startEmulators({ stack: chosen, timeoutMs = 120_000, signal }: Options = {}) {
  reapOrphans();
  const stack = chosen ?? await pickStack();
  const record = writeRun(stack);
  const javaHome = supportedJavaHome();
  const env: NodeJS.ProcessEnv = { ...process.env, [MARKER]: stack.run };
  if (javaHome && javaHome !== 'mine') {
    env.JAVA_HOME = javaHome;
    env.PATH = `${join(javaHome, 'bin')}${delimiter}${process.env.PATH}`;
  }
  const child = spawn('npx', ['--no-install', 'firebase', 'emulators:start', '--only', 'auth,firestore', '--project', stack.projectId, '--config', record.config], {
    cwd: ROOT,
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: process.platform !== 'win32',
    env,
  });
  let output = '';
  child.stdout.on('data', chunk => { output += chunk; });
  child.stderr.on('data', chunk => { output += chunk; });
  const exited = new Promise(resolve => child.once('exit', resolve));
  const running = () => child.exitCode === null && child.signalCode === null;

  const killNow = () => {
    if (running()) killProcessGroupNow(child.pid, 'SIGKILL');
    killRun(stack.run);
    forget(record);
  };
  // Exits only when nobody else is handling the signal. A test runner that is
  // must be left to stop its own dev server first.
  const onSignal = (name: NodeJS.Signals) => {
    const alone = process.listenerCount(name) === 1;
    void stop().finally(() => {
      if (alone) process.exit(name === 'SIGINT' ? 130 : 143);
    });
  };
  // Also runs after an uncaught error. It cannot wait, so it kills outright.
  process.on('exit', killNow);
  process.on('SIGINT', onSignal);
  process.on('SIGTERM', onSignal);
  let stopping: Promise<void> | undefined;
  function stop() {
    stopping ??= (async () => {
      if (running()) {
        killProcessGroupNow(child.pid, 'SIGTERM');
        // Only the CLI's own shutdown stops Java cleanly; that can take ~30 s
        // if it is still starting.
        const timer = setTimeout(() => killProcessGroupNow(child.pid, 'SIGKILL'), 45_000);
        await exited;
        clearTimeout(timer);
      }
      killNow();
      process.off('exit', killNow);
      process.off('SIGINT', onSignal);
      process.off('SIGTERM', onSignal);
    })();
    return stopping;
  }
  // A CLI that dies on its own leaves Java behind.
  void exited.then(stop);
  signal?.addEventListener('abort', () => void stop(), { once: true });

  const fail = (message: string) => {
    killNow();
    return new Error(`${message}:\n${output}`);
  };
  const deadline = Date.now() + timeoutMs;
  while (!output.includes('All emulators ready')) {
    if (!running()) throw fail('Firebase emulators exited early');
    if (Date.now() > deadline) throw fail(`Firebase emulators did not start in ${timeoutMs} ms`);
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  if (!(await reachable(stack.ports.firestore)) || !(await reachable(stack.ports.auth))) {
    throw fail('Firebase emulators reported ready but are not reachable');
  }
  await warmUp(stack).catch(thrown => { throw fail(`Firestore did not answer its first request (${thrown})`); });
  return { stack, env: emulatorEnv(stack), stop };
}

// `node lib/firebase-emulators.ts` holds one run open until it is signalled.
// JULIA_EMULATOR_STACK names the ports when the caller has already chosen them.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const shutdown = new AbortController();
  for (const name of ['SIGINT', 'SIGTERM'] as const) {
    process.once(name, () => {
      shutdown.abort();
      setTimeout(() => process.exit(0), 46_000).unref();
    });
  }
  const stack: Stack | undefined = process.env.JULIA_EMULATOR_STACK ? JSON.parse(process.env.JULIA_EMULATOR_STACK) : undefined;
  const started = await startEmulators({ stack, signal: shutdown.signal });
  console.log(`Firebase emulators ready: ${JSON.stringify(started.env)}`);
}
