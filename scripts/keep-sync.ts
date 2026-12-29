// Puts what was said to Google ("Hey Google, add oregano to my shopping list") on Julia's list.
// Google saves it in the Google Keep list "Shopping list"; this reads that list about every 90
// seconds, puts each unticked line on the household's list, and only then deletes it from Keep.
//
// It runs on this server as the systemd user service julia-keep-sync, which `pnpm
// install-keep-sync` sets up from the checkout it is run in. After this file changes, pull that
// checkout and run `pnpm install-keep-sync` again. `pnpm keep-sync --once` does one round.
//
// The Google master token is kept only in the 1Password item "Google Keep" (Moneypenny). It is
// read into memory at start, and again no more than hourly while Google refuses it: 1Password
// limits how often it can be read. `pnpm keep-sign-in` puts it there.
//
// How it shows: the screen reads keepSync/status (lib/shopping/keep.ts) for its two warnings, and
// `pnpm observe` shows `keep-import` (what was added) and `keep-sync` failures, with `why` being
// `rejected`, `list-not-found`, `failed` or `stale`. A failure also goes to Sentry, at once and then
// hourly while it lasts. With JULIA_KEEP_TEST=1 the events are marked as tests.
//
// Against emulators (JULIA_KEEP_EMULATOR=host:port, JULIA_KEEP_PROJECT), events are marked as
// tests, and JULIA_KEEP_TOKEN stands in for 1Password's token.
import { execFileSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';

import { keepWarning, type KeepItem, type KeepStatus } from '../lib/shopping/keep.ts';
import { recordRecipeEvent, type RecipeEvent } from '../lib/recipe-events.ts';
import { connect, HOUSEHOLD_PROJECT, projectId, type Database } from './backup-firestore.ts';
import { readStatus, saveToJulia, writeStatus } from './keep-firestore.ts';
import { askKeep, deviceFor, KeepError } from './keep-helper.ts';
import { dueReport, type Reported } from './keep-report.ts';
import { AXIOM_DATASET } from './observe-plan.ts';
import { onePassword } from './observe-read.ts';

const BETWEEN = 90_000;
/** While Google refuses the sign-in, asking often would only make it warier. */
const WHILE_REFUSED = 15 * 60_000;
const HOUR = 3_600_000;
const emulator = process.env.JULIA_KEEP_EMULATOR;
const project = projectId(process.env.JULIA_KEEP_PROJECT ?? HOUSEHOLD_PROJECT);
const test = Boolean(emulator) || process.env.JULIA_KEEP_TEST === '1';

type Account = { email: string; token: string };

async function account(): Promise<Account> {
  if (emulator && process.env.JULIA_KEEP_TOKEN) return { email: 'julia-keep@julia-test.invalid', token: process.env.JULIA_KEEP_TOKEN };
  return { email: await onePassword('Google Keep', 'email'), token: await onePassword('Google Keep', 'master_token') };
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
    NEXT_PUBLIC_SENTRY_DSN: await optional('Julia Sentry', 'NEXT_PUBLIC_SENTRY_DSN'),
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
  const result = await recordRecipeEvent(event, { env });
  console.log(JSON.stringify({ ...event, axiom: result.axiom.status, sentry: result.sentry?.status }));
}

let database: { held: Database; at: number } | undefined;
async function household(): Promise<Database> {
  // A sign-in token lasts an hour.
  if (!database || Date.now() - database.at > 0.75 * HOUR) database = { held: await connect(project, emulator), at: Date.now() };
  return database.held;
}

let status: KeepStatus | undefined;
let signedIn: (Account & { at: number }) | undefined;

/** One round. Never throws: what goes wrong is told. */
async function round() {
  let problem: string | undefined;
  let added = 0;
  try {
    const db = await household();
    status ??= await readStatus(db) ?? { startedAt: new Date().toISOString(), needsPerson: false };
    if (!signedIn || status.needsPerson && Date.now() - signedIn.at > HOUR) signedIn = { ...await account(), at: Date.now() };
    const request = { email: signedIn.email, token: signedIn.token, device: deviceFor(signedIn.email) };
    const { items } = await askKeep<{ items: KeepItem[] }>({ op: 'list', ...request });
    const saved = await saveToJulia(db, items);
    added = saved.added;
    if (saved.had.length) await askKeep({ op: 'clear', ...request, items: saved.had });
    status = { ...status, lastSyncAt: new Date().toISOString(), needsPerson: false };
  } catch (thrown) {
    problem = thrown instanceof KeepError ? thrown.problem : 'failed';
    console.error(`keep sync: ${thrown instanceof Error ? thrown.message : 'failed'}`);
    if (status && problem === 'rejected') status = { ...status, needsPerson: true };
  }
  try {
    if (status) await writeStatus(await household(), status);
  } catch (thrown) {
    problem ??= 'failed';
    console.error(`keep sync: ${(thrown as Error).message}`);
  }
  if (added) await tell({ action: 'keep-import', outcome: 'ok', count: added });
  await tell(problem ? { action: 'keep-sync', outcome: 'failed', code: problem } : { action: 'keep-sync', outcome: 'ok' });
  if (status && keepWarning({ ...status, needsPerson: false }, Date.now()) === 'stale') await tell({ action: 'keep-sync', outcome: 'failed', code: 'stale' });
}

env = await eventEnv();
await round();
while (!process.argv.includes('--once')) {
  await sleep(status?.needsPerson ? WHILE_REFUSED : BETWEEN);
  await round();
}
