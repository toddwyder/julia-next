// Puts what was said to Google ("Hey Google, add oregano to my shopping list") on Julia's list.
// Google saves it in Google Keep. This reads the open list titled "shopping" or "Shopping list",
// whatever its capitals (scripts/keep/helper.py), about every 90 seconds, puts each unticked line
// on the household's list, and only then deletes it from Keep.
//
// It runs on this server as the systemd user service julia-keep-sync, which `pnpm
// install-keep-sync` sets up from the checkout it is run in. After this file changes, pull that
// checkout and run `pnpm install-keep-sync` again. `pnpm keep-sync --once` does one round.
//
// The Google master token is kept only in a private file on this server (scripts/keep-account.ts).
// The owner signs in once on the site's Voice adding page (lib/keep-sign-in.ts); this takes the
// code it leaves and writes the file, within a minute before the first sign-in and within seconds
// after Google has refused one.
//
// How it shows: the screen reads keepSync/status (lib/shopping/keep.ts) for its two warnings, and
// `pnpm observe` shows `keep-import` (what was added) and `keep-sync` failures, with `why` being
// `never-signed-in` (no sign-in was ever kept), `not-signed-in` (the one kept is gone),
// `rejected` (Google refused the sign-in), `list-not-found`, `failed` or `stale`. Before the first
// sign-in only `never-signed-in` is sent, and no `stale`; `pnpm triage` hands that one to nobody.
// A failure goes to Axiom, where `pnpm triage` reads it, at once and then hourly while it lasts.
// With JULIA_KEEP_TEST=1 the events are marked as tests.
//
// Against emulators (JULIA_KEEP_EMULATOR=host:port, JULIA_KEEP_PROJECT), events are marked as
// tests, and JULIA_KEEP_TOKEN stands in for the file's token.
import { execFileSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';

import { CODE_LASTS } from '../lib/keep-sign-in.ts';
import { keepWarning, type KeepItem, type KeepStatus } from '../lib/shopping/keep.ts';
import { sendAxiomEvent } from '../lib/delivery-events.ts';
import type { RecipeEvent } from '../lib/recipe-events.ts';
import { testTag } from '../lib/test-events.ts';
import { connect, HOUSEHOLD_PROJECT, projectId, type Database } from './backup-firestore.ts';
import { lookEvery, readAccount, writeAccount, type Account } from './keep-account.ts';
import { readSignIn, readStatus, removeSignIn, saveToJulia, writeStatus } from './keep-firestore.ts';
import { askKeep, deviceFor, KeepError } from './keep-helper.ts';
import { dueReport, failureOf, signInWasKept, type Reported } from './keep-report.ts';
import { AXIOM_DATASET } from './observe-plan.ts';
import { onePassword } from './observe-read.ts';

const BETWEEN = 90_000;
/**
 * While a person has to sign in: nothing to ask Google before the first time, and asking often after
 * a refusal would only make it warier.
 */
const WHILE_REFUSED = 15 * 60_000;
const HOUR = 3_600_000;
const emulator = process.env.JULIA_KEEP_EMULATOR;
const project = projectId(process.env.JULIA_KEEP_PROJECT ?? HOUSEHOLD_PROJECT);
const test = Boolean(emulator) || process.env.JULIA_KEEP_TEST === '1';

function account(): Account | undefined {
  if (emulator && process.env.JULIA_KEEP_TOKEN) return { email: 'julia-keep@julia-test.invalid', token: process.env.JULIA_KEEP_TOKEN };
  return readAccount();
}

/** Where events go. Read once; without them the sync still runs and says so in its journal. */
async function eventEnv() {
  const optional = (item: string, field: string) => onePassword(item, field).catch(() => undefined);
  let commit: string | undefined;
  try {
    commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: import.meta.dirname, encoding: 'utf8' }).trim();
  } catch {}
  return {
    AXIOM_TOKEN: await optional('Julia Axiom', 'AXIOM_TOKEN'),
    AXIOM_DATASET,
    VERCEL_GIT_COMMIT_SHA: commit,
    VERCEL_ENV: test ? 'development' : 'production',
  };
}

let env: Awaited<ReturnType<typeof eventEnv>>;
let reported: Reported = {};

async function tell(event: RecipeEvent) {
  const due = dueReport(reported, event, Date.now());
  reported = due.reported;
  if (!due.send) return;
  // `job` tells `pnpm triage` this row from a browser's.
  const axiom = await sendAxiomEvent('julia-next.recipes', ['action', 'outcome', 'code', 'count', 'commit', 'test', 'job'], { ...event, commit: env.VERCEL_GIT_COMMIT_SHA, job: 'server', ...testTag(env) }, { env });
  console.log(JSON.stringify({ ...event, axiom: axiom.status }));
}

let database: { held: Database; at: number } | undefined;
async function household(): Promise<Database> {
  // A sign-in token lasts an hour.
  if (!database || Date.now() - database.at > 0.75 * HOUR) database = { held: await connect(project, emulator, 'keep-sync'), at: Date.now() };
  return database.held;
}

let status: KeepStatus | undefined;
/** The sign-in last tried, so that one that fails for another reason waits for the next round. */
let tried: string | undefined;

/** Turns the code the Voice adding page left, if any, into the token. */
async function signInFromPage(db: Database, held: KeepStatus) {
  const waiting = await readSignIn(db);
  if (!waiting) return;
  const { code, email, sentAt, version } = waiting;
  tried = sentAt;
  if (!(Date.now() - Date.parse(sentAt) < CODE_LASTS)) return removeSignIn(db, version);
  try {
    const answer = await askKeep<{ token: string; email?: string }>({ op: 'sign-in', email, code, device: deviceFor(email) });
    writeAccount({ email: answer.email ?? email, token: answer.token });
    // Nobody is needed to sign in now, whatever becomes of the list: a list that is not found must
    // not leave the sync looking for another sign-in.
    Object.assign(held, { codeAt: sentAt, codeRefused: false, needsPerson: false });
  } catch (thrown) {
    // Anything but a refusal may pass, so the code stays for the next round.
    if (!(thrown instanceof KeepError && thrown.problem === 'rejected')) throw thrown;
    Object.assign(held, { codeAt: sentAt, codeRefused: true });
  }
  await removeSignIn(db, version);
}

/** One round. Never throws: what goes wrong is told. */
async function round() {
  let problem: string | undefined;
  let added = 0;
  try {
    const db = await household();
    status ??= await readStatus(db) ?? { startedAt: new Date().toISOString(), needsPerson: false };
    await signInFromPage(db, status);
    const held = account();
    if (!held) throw new KeepError(signInWasKept(status) ? 'not-signed-in' : 'never-signed-in');
    const { email, token } = held;
    const request = { email, token, device: deviceFor(email) };
    const { items } = await askKeep<{ items: KeepItem[] }>({ op: 'list', ...request });
    const saved = await saveToJulia(db, items);
    added = saved.added;
    if (saved.had.length) await askKeep({ op: 'clear', ...request, items: saved.had });
    status = { ...status, lastSyncAt: new Date().toISOString(), needsPerson: false };
  } catch (thrown) {
    const failure = failureOf(thrown);
    problem = failure.problem;
    console.error(`keep sync: ${thrown instanceof Error ? thrown.message : 'failed'}`);
    if (status && failure.needsPerson) status = { ...status, needsPerson: true };
  }
  try {
    if (status) await writeStatus(await household(), status);
  } catch (thrown) {
    // `never-signed-in` is handed to nobody, so it does not stand in for a status that was not saved.
    if (!problem || problem === 'never-signed-in') problem = 'failed';
    console.error(`keep sync: ${(thrown as Error).message}`);
  }
  if (added) await tell({ action: 'keep-import', outcome: 'ok', count: added });
  await tell(problem ? { action: 'keep-sync', outcome: 'failed', code: problem } : { action: 'keep-sync', outcome: 'ok' });
  // A sync that has never had a sign-in has nothing to be behind on.
  if (problem !== 'never-signed-in' && status && keepWarning({ ...status, needsPerson: false }, Date.now()) === 'stale') await tell({ action: 'keep-sync', outcome: 'failed', code: 'stale' });
}

/** Waits for the next round, which a new sign-in brings on at once. */
async function pause() {
  const until = Date.now() + (status?.needsPerson ? WHILE_REFUSED : BETWEEN);
  let held: Account | undefined;
  // A token file that cannot be read was already told by the round, and must not end the sync.
  try { held = account(); } catch {}
  // Looking for a new sign-in asks Google nothing.
  const every = lookEvery(held);
  while (Date.now() < until) {
    await sleep(every);
    if (!status?.needsPerson) continue;
    const waiting = await household().then(readSignIn).catch(() => undefined);
    if (waiting && waiting.sentAt !== tried) return;
  }
}

env = await eventEnv();
await round();
while (!process.argv.includes('--once')) {
  await pause();
  await round();
}
