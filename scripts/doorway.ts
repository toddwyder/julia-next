// The doorway to the household's project for our scripts, and what keeps them from spending its free
// document reads (50,000 a day). On 30 Dec timing runs against a local build used them up and
// Julia stopped answering until midnight Pacific. The list of jobs that may reach the project is in
// lib/site.ts; scripts/check-doorway.ts fails on code that connects around this.
//
//   A job names itself with `enterHousehold` before it connects. One marked `watched` there is kept
//   to `watchReads`: it does not start once AGENT_DAILY_READS of the day's reads are used, and stops
//   there.
//
//   A script that repeats work (loops, rounds, reloads, timing probes) calls `repeatTarget` before
//   it does anything. It runs only on the emulator or on the test site's own project (JUL-511), and
//   on the test site it counts its reads with `testSiteBudget` and stops at AGENT_DAILY_READS.
//   scripts/doorway.test.ts fails on a repeat script that does not.
//
// Where the reads cannot be read, both refuse. A run stopped or refused, for its reads or because
// its job is not on the list (lib/site.ts), is shown by `pnpm observe` as stage=read-guard
// (JULIA_READ_GUARD_TEST=1 marks the event as a test).
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { sendAxiomEvent } from '../lib/delivery-events.ts';
import { HOUSEHOLD_WEB_CONFIG } from '../lib/firebase-household-config.js';
import { EMULATED } from '../lib/firebase-project.ts';
import { admit, HOUSEHOLD, HOUSEHOLD_JOBS, TEST_SITE_FIREBASE_CONFIG, type Job } from '../lib/site.ts';
import { DAILY_FREE_READS, pacificDay, readsToday } from './firestore-usage.ts';
import { useJuliaTmp } from './julia-tmp.ts';
import { AXIOM_DATASET } from './observe-plan.ts';
import { onePassword } from './observe-read.ts';
import { Refusal } from './safe-error.ts';
import { scratchDir } from './scratch-dir.mjs';

export { HOUSEHOLD };
export const TEST_SITE = TEST_SITE_FIREBASE_CONFIG.projectId;
/**
 * The day's reads of a project, out of 50,000, that agents' work may reach, on either project. It is
 * this high while Todd is not using Julia and goes down again when he starts. The 5,000 left are for
 * the minutes Google's number is late, in which a run goes on reading, and for a run that is going
 * to end cleanly and Julia to keep answering.
 */
export const AGENT_DAILY_READS = 45_000;
const INSTEAD = `Use the emulator, or the test site's own project ${TEST_SITE} (JUL-511).`;

/** The sign-in keys a build can carry, which say whose it is. `demo-key` is every emulator build's. */
const BUILDS: Record<string, string> = {
  [HOUSEHOLD_WEB_CONFIG.apiKey]: HOUSEHOLD,
  [TEST_SITE_FIREBASE_CONFIG.apiKey]: TEST_SITE,
  'demo-key': 'demo-julia',
};

/**
 * Which project the app at `base` is built for, or null. A local build looks like any other from
 * outside, so a browser is given a stale sign-in for each known key, and the key the app then asks
 * to renew says which it carries. Nothing but `base` itself is let through: no request reaches Google.
 */
export async function probeBuild(base: string, wait = 20_000): Promise<string | null> {
  const origin = new URL(base).origin;
  useJuliaTmp();
  const { chromium } = await import('playwright');
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ serviceWorkers: 'block' });
    let heard: (key: string) => void = () => {};
    const asked = new Promise<string>(resolve => { heard = resolve; });
    await context.route('**/*', route => {
      const url = new URL(route.request().url());
      // The emulator's address carries the Google name in its path.
      const signIn = /\/(identitytoolkit|securetoken)\.googleapis\.com\//.test(url.href);
      if (signIn) heard(url.searchParams.get('key') ?? '');
      return !signIn && url.origin === origin ? route.continue() : route.abort();
    });
    const page = await context.newPage();
    const open = async (path: string) => {
      await page.goto(`${origin}${path}`);
      if (new URL(page.url()).origin !== origin) throw new Refusal(`${origin} sends the browser elsewhere`);
    };
    await open('/api/health');
    await page.evaluate(keys => new Promise<void>((done, fail) => {
      const request = indexedDB.open('firebaseLocalStorageDb', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('firebaseLocalStorage', { keyPath: 'fbase_key' });
      request.onerror = () => fail(request.error);
      request.onsuccess = () => {
        const write = request.result.transaction('firebaseLocalStorage', 'readwrite');
        for (const apiKey of keys) {
          write.objectStore('firebaseLocalStorage').put({
            fbase_key: `firebase:authUser:${apiKey}:[DEFAULT]`,
            value: { uid: 'probe', apiKey, appName: '[DEFAULT]', emailVerified: false, isAnonymous: false, stsTokenManager: { refreshToken: 'probe', accessToken: 'probe', expirationTime: 1 } },
          });
        }
        write.oncomplete = () => { request.result.close(); done(); };
        write.onerror = () => fail(write.error);
      };
    }), Object.keys(BUILDS));
    await open('/shopping');
    const key = await Promise.race([asked, new Promise<null>(resolve => setTimeout(resolve, wait, null).unref())]);
    return key === null ? null : BUILDS[key] ?? null;
  } finally {
    await browser.close().catch(() => {});
  }
}

export type Target = { project?: string; config?: { projectId?: string }; base?: string };

/**
 * The project a repeating script may work on: the emulator's or the test site's. It throws for the
 * household's, named by any of the three, and for anything it cannot tell.
 */
export async function repeatTarget({ project, config, base }: Target, probe = probeBuild, report = reportGuard): Promise<string> {
  const named = [project, config?.projectId].filter((one): one is string => one !== undefined);
  if (base !== undefined && !named.includes(HOUSEHOLD)) {
    const built = await probe(base);
    if (!built) throw new Refusal(`Refused: it cannot be told which project ${new URL(base).origin} is built for. ${INSTEAD}`);
    named.push(built);
  }
  if (named.includes(HOUSEHOLD)) {
    await report('not-allowed');
    throw new Refusal(`Refused: this script repeats work, and ${base ? `${new URL(base).origin} is` : 'its target is'} the household's project ${HOUSEHOLD}. ${INSTEAD}`);
  }
  const [first] = named;
  const same = (one: string) => one === first || (one.startsWith('demo-') && first.startsWith('demo-'));
  if (!first || !named.every(same) || !(first === TEST_SITE || first.startsWith('demo-'))) {
    throw new Refusal(`Refused: the target is ${named.join(' and ') || 'not named'}. ${INSTEAD}`);
  }
  return first;
}

/** Tells `pnpm observe` that a run was refused or stopped for its reads. It never throws. */
export async function reportGuard(code: 'unread' | 'over-limit' | 'not-allowed'): Promise<void> {
  try {
    const env = { AXIOM_TOKEN: await onePassword('Julia Axiom', 'AXIOM_TOKEN'), AXIOM_DATASET };
    const test = process.env.JULIA_READ_GUARD_TEST === '1' ? 'yes' : undefined;
    const sent = await sendAxiomEvent('julia-next.delivery', ['stage', 'outcome', 'code', 'test'], { stage: 'read-guard', outcome: 'failed', code, test }, { env });
    if (sent.status !== 'sent') throw new Error(sent.status);
  } catch {
    console.error('Could not send the failure to Axiom');
  }
}

type Deps = { read?: (project: string) => Promise<number>; report?: typeof reportGuard; now?: () => Date };

const why = (error: unknown) => error instanceof Error ? error.message : String(error);
const count = (value: number) => value.toLocaleString('en-US');

async function readOrRefuse(project: string, { read = readsToday, report = reportGuard }: Deps): Promise<number> {
  try {
    return await read(project);
  } catch (error) {
    await report('unread');
    throw new Refusal(`Refused: the day's reads of ${project} could not be read (${why(error)}), and repeat work does not run on a guess.`);
  }
}

/**
 * A repeating script's count of its own reads on the test site, at most AGENT_DAILY_READS a day
 * between all runs. It starts from the larger of Google's number and the count kept on this server,
 * because Google's runs a few minutes behind. `spend` is called before the work that reads, and
 * throws instead of going over. The emulator has no allowance.
 */
export async function testSiteBudget(project: string, { folder = join(scratchDir, 'reads'), ...deps }: Deps & { folder?: string } = {}) {
  let spent = 0;
  if (project.startsWith('demo-')) return { spend: async (_reads: number) => {}, spent: () => spent };
  if (project !== TEST_SITE) throw new Refusal(`Refused: repeat work has no read budget on ${project}. ${INSTEAD}`);
  const file = join(folder, `${project}-${pacificDay((deps.now ?? (() => new Date()))()).date}.txt`);
  const kept = await readFile(file, 'utf8').then(Number, error => {
    if (error.code === 'ENOENT') return 0;
    throw error;
  });
  if (!Number.isFinite(kept)) throw new Refusal(`Refused: ${file} does not hold a count`);
  spent = Math.max(kept, await readOrRefuse(project, deps));
  const spend = async (reads: number) => {
    if (spent + reads > AGENT_DAILY_READS) {
      await (deps.report ?? reportGuard)('over-limit');
      throw new Refusal(`Stopped: ${count(spent)} reads of ${project} are used today, and this script's budget is ${count(AGENT_DAILY_READS)} a day.`);
    }
    spent += reads;
    await mkdir(folder, { recursive: true, mode: 0o700 });
    await writeFile(file, String(spent));
  };
  await spend(0);
  return { spend, spent: () => spent };
}

/** Failed reads in a row that stop a run already going: one lost answer is not a reason. */
const UNREAD_IN_A_ROW = 3;

/**
 * For a run that reads the household's project. Google's number is up to 4 minutes behind and is
 * looked at every minute, so a run can go on reading for about 5 minutes after AGENT_DAILY_READS
 * are used; what is left of the allowance above that number is for this. There is no count of our
 * own beside it. Throws when AGENT_DAILY_READS are used, or they cannot be
 * read. Calls `onStop` once when they are reached, or stop being readable.
 * Returns the end of the watch.
 */
export async function watchReads({ onStop, say = console.log, every = 60_000, project = HOUSEHOLD, ...deps }:
  Deps & { onStop: (reason: string) => void; say?: (line: string) => void; every?: number; project?: string }): Promise<() => void> {
  const { read = readsToday, report = reportGuard } = deps;
  const resets = () => `They start again at midnight Pacific, ${pacificDay((deps.now ?? (() => new Date()))()).resets.toISOString().slice(0, 16)}Z.`;
  const used = await readOrRefuse(project, deps);
  if (used >= AGENT_DAILY_READS) {
    await report('over-limit');
    throw new Refusal(`Refused: ${count(used)} of ${count(DAILY_FREE_READS)} reads of ${project} are used today, and a run does not start once ${count(AGENT_DAILY_READS)} are used. ${resets()}`);
  }
  say(`Reads of ${project} used today: ${count(used)}. This run stops at ${count(AGENT_DAILY_READS)}.`);
  let unread = 0;
  let ended = false;
  let timer: NodeJS.Timeout;
  const end = () => { ended = true; clearTimeout(timer); };
  const stop = async (code: 'unread' | 'over-limit', reason: string) => {
    end();
    // Reported first: onStop may end the process.
    await report(code);
    onStop(reason);
  };
  const look = async () => {
    try {
      const reads = await read(project);
      unread = 0;
      if (!ended && reads >= AGENT_DAILY_READS) return await stop('over-limit', `Stopped: ${count(reads)} reads of ${project} are used today, and a run stops at ${count(AGENT_DAILY_READS)}. ${resets()}`);
    } catch (error) {
      unread += 1;
      if (!ended && unread >= UNREAD_IN_A_ROW) return await stop('unread', `Stopped: the day's reads of ${project} can no longer be read (${why(error)}).`);
    }
    if (!ended) timer = setTimeout(look, every).unref();
  };
  timer = setTimeout(look, every).unref();
  return end;
}

/**
 * Lets a listed job at the household's project and, for a `watched` one, keeps it to the day's free
 * reads. Any other is refused. Returns the end of the watch. An emulator run has no allowance.
 */
export async function enterHousehold(job: Job, { onStop = stopProcess, say, emulated = EMULATED, ...deps }:
  Deps & { onStop?: (reason: string) => void; say?: (line: string) => void; emulated?: boolean } = {}): Promise<() => void> {
  try {
    admit(job);
  } catch (error) {
    await (deps.report ?? reportGuard)('not-allowed');
    throw new Refusal(why(error));
  }
  return HOUSEHOLD_JOBS[job].watched && !emulated ? watchReads({ ...deps, say, onStop }) : () => {};
}

function stopProcess(reason: string): void {
  console.error(reason);
  process.exit(1);
}
