// `pnpm live-check <recipe-link>...` drives import, Keep and cook mode with the real AI.
//
// A link after `--button` is opened on its own site and sent with the Send to Julia bookmark, as a
// person does it. `CHROME_PATH` names a Chrome to use, and with a display it is shown there.
// Where a site refuses this server, `LIVE_CHECK_SAVED_PAGE` names a saved copy of the `--button`
// page: the browser is given that copy at the site's address, with none of the site's scripts, and
// the run says so.
//
// Run it before telling the owner to look at a change touching import, review or cook mode,
// with `--from HEAD` while the change is not on `main`.
//
// Production wants the household's Google sign-in, and a preview refuses the real AI. So this
// pushes a temporary branch whose only change lets a secret header through, gives that
// branch's preview the AI key, drives it with Playwright, and deletes all of it again,
// whether the run passed, failed or was stopped. After a kill it could not catch, or a lost
// network, `pnpm live-check --cleanup` does the deleting.
//
// The preview never reports to Sentry, and to Axiom only if its env vars say so; the run prints
// which. After the journeys it runs `pnpm observe --fail-on-errors` over the run's
// window, which reads PRODUCTION: an error logged there during the run fails it.
//
// `--card JUL-n` takes a card's own steps instead of links; scripts/card-run.ts says how. With
// `--before` or `--after` they run on the live site, which needs no preview and no secret.
// `--check <steps file>` runs the checker's own cases there and prints the card's check plan.
//
// The preview and the live site use the household's database, so it neither starts nor goes on
// once the agents' share of the day's free reads is used (scripts/doorway.ts).
//
// It ends 0 when every journey passed, 1 when it did not, and 2 when the file `--report` names
// could not be written.
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { chromium, type Browser, type BrowserContext, type Page, type Route } from 'playwright';

import { asAutomated } from '../lib/automated-browser.ts';
import {
  addLiveTestGate, AI_KEY, blockers, deploymentRequest, describe, envRequest, GATE_KEY, HEADER, JOB_KEY,
  parseArgs, planCleanup, previewEnvs, PROJECT, redact, TEMP_BRANCH, worktreeOfTempBranch,
  writeReport, type Action, type Answer, type Command, type Deployment, type EnvVar, type Observed, type RunReport,
} from './live-check-plan.ts';
import { LIVE, type RunKind } from './card-run-plan.ts';
import { awaitReview, keepReviewed, pasteAndRead, runCard, usable } from './card-run.ts';
import { removeClosedRuns } from './card-runs-clean.ts';
import { markDisposable, useJuliaTmp } from './julia-tmp.ts';
import { previewSignals } from './observe-plan.ts';
import { enterHousehold } from './doorway.ts';
import { password, signIn, signInPage } from './test-session.ts';
import { scratchDir } from './scratch-dir.mjs';

const root = resolve(import.meta.dirname, '..');
const work = join(scratchDir, 'live-check');
const worktree = join(work, 'worktree');
const secrets: string[] = [];
const stop = new AbortController();
/** Ends the watch on the day's reads, once nothing more of this run reads them. */
let endWatch = () => {};
const outcome: RunReport = { journeys: [], failure: null, cleanup: [], production: 'unchecked' };

const say = (line: string) => console.log(redact(line, secrets));
const reason = (error: unknown) => redact(error instanceof Error ? error.message : String(error), secrets);
const stopIfAsked = () => stop.signal.throwIfAborted();

// Its own process group, so that Ctrl-C does not also kill a git push that is cleaning up.
// `spawn` honors `detached`; `execFile` drops it.
function command(name: string, args: string[], cwd = root): Promise<string> {
  return new Promise((done, fail) => {
    const child = spawn(name, args, { cwd, detached: true, stdio: ['ignore', 'pipe', 'pipe'], timeout: 120_000 });
    let out = '';
    let err = '';
    child.stdout.on('data', data => { out += data; });
    child.stderr.on('data', data => { err += data; });
    child.on('error', fail);
    child.on('close', (code, signal) => code === 0 ? done(out.trim()) : fail(new Error(`${name} ${args[0]} ended ${code ?? signal}: ${err.trim()}`)));
  });
}
const git = (...args: string[]) => command('git', args);

async function onePassword(item: string): Promise<string> {
  const value = await command('op', ['item', 'get', item, '--vault', 'Moneypenny', '--fields', 'credential', '--reveal']);
  if (!value) throw new Error(`1Password item ${item} has no credential`);
  secrets.push(value);
  return value;
}

type Vercel = (method: string, path: string, body?: unknown) => Promise<any>;

function vercel(token: string): Vercel {
  return async (method, path, body) => {
    const url = new URL(path, 'https://api.vercel.com');
    url.searchParams.set('teamId', PROJECT.teamId);
    const response = await fetch(url, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    });
    // Something already gone is what a delete was for.
    if (method === 'DELETE' && response.status === 404) return {};
    const answer: any = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(`Vercel ${method} ${url.pathname} answered ${response.status}: ${answer.error?.message ?? 'no message'}`);
    return answer;
  };
}

const listEnvs = async (api: Vercel): Promise<EnvVar[]> => (await api('GET', `/v9/projects/${PROJECT.id}/env`)).envs;
const listDeployments = async (api: Vercel): Promise<Deployment[]> =>
  (await api('GET', `/v6/deployments?projectId=${PROJECT.id}&branch=${TEMP_BRANCH}&limit=100`)).deployments;

/** Reads each place on its own, so that one that cannot be read does not stop the others being cleaned. */
async function observe(api: Vercel): Promise<{ observed: Observed; unread: string[] }> {
  const unread: string[] = [];
  async function read<T>(what: string, reading: () => Promise<T>, otherwise: T): Promise<T> {
    try { return await reading(); } catch (error) {
      unread.push(`${what} could not be read: ${reason(error)}`);
      return otherwise;
    }
  }
  return {
    observed: {
      envs: await read('Vercel env vars', () => listEnvs(api), []),
      deployments: await read('Vercel deployments', () => listDeployments(api), []),
      remoteBranch: await read('origin', async () => Boolean(await git('ls-remote', '--heads', 'origin', `refs/heads/${TEMP_BRANCH}`)), false),
      worktree: await read('git worktrees', async () => {
        await git('worktree', 'prune');
        return worktreeOfTempBranch(await git('worktree', 'list', '--porcelain'));
      }, null),
      localBranch: await read('local branches', async () => Boolean(await git('branch', '--list', TEMP_BRANCH)), false),
    },
    unread,
  };
}

function act(api: Vercel, action: Action): Promise<unknown> {
  switch (action.kind) {
    case 'delete-env': return api('DELETE', `/v9/projects/${PROJECT.id}/env/${action.id}`);
    case 'delete-deployment': return api('DELETE', `/v13/deployments/${action.id}`);
    case 'delete-remote-branch': return git('push', '--quiet', 'origin', '--delete', TEMP_BRANCH);
    case 'remove-worktree': return git('worktree', 'remove', '--force', action.path);
    case 'delete-local-branch': return git('branch', '--quiet', '-D', TEMP_BRANCH);
  }
}

/** Deletes every leftover, then looks again. Returns what is still wrong. */
async function cleanUp(api: Vercel): Promise<string[]> {
  say('\nCleaning up');
  const before = await observe(api);
  const problems: string[] = [];
  for (const action of planCleanup(before.observed).actions) {
    try {
      await act(api, action);
      say(`  deleted ${describe(action)}`);
    } catch (error) {
      problems.push(`could not delete ${describe(action)}: ${reason(error)}`);
    }
  }
  const after = await observe(api);
  const { actions, refusals } = planCleanup(after.observed);
  problems.push(...after.unread, ...refusals, ...actions.map(action => `still there: ${describe(action)}`));

  try {
    const left = previewEnvs(await listEnvs(api));
    say(left.length
      ? `Env check: STILL SET for preview: ${left.map(env => env.key).join(', ')}`
      : `Env check: the project has no preview-scope ${AI_KEY} or ${GATE_KEY}.`);
  } catch (error) {
    say(`Env check: could not be done: ${reason(error)}`);
    problems.push('the env list was not verified');
  }
  return problems;
}

/** Pushes the temporary branch and returns its commit. */
async function pushTempBranch(): Promise<string> {
  const handler = ['ts', 'js'].map(kind => `lib/recipe-reading/handle-request.${kind}`).find(path => existsSync(join(worktree, path)));
  if (!handler) throw new Error('The recipe-reading handler is not where it was');
  const file = join(worktree, handler);
  await writeFile(file, addLiveTestGate(await readFile(file, 'utf8')));
  await command('git', ['commit', '--quiet', '--all', '--message', 'temp: live-check header gate (never merge)'], worktree);
  stopIfAsked();
  await command('git', ['push', '--quiet', 'origin', `${TEMP_BRANCH}:refs/heads/${TEMP_BRANCH}`], worktree);
  return command('git', ['rev-parse', 'HEAD'], worktree);
}

async function deploy(api: Vercel, sha: string): Promise<string> {
  const made = await api('POST', '/v13/deployments?forceNew=1', deploymentRequest(sha));
  say(`Building preview ${made.id}`);
  for (const until = Date.now() + 10 * 60_000; Date.now() < until;) {
    await sleep(10_000, undefined, { signal: stop.signal });
    const { readyState } = await api('GET', `/v13/deployments/${made.id}`);
    if (readyState === 'READY') return `https://${made.url}`;
    if (readyState === 'ERROR' || readyState === 'CANCELED') throw new Error(`The preview build ended ${readyState}`);
  }
  throw new Error('The preview was not ready in 10 minutes');
}

/** Opens the recipe on its own site and presses the bookmark there. Returns Julia's tab. */
async function pressButton(context: BrowserContext, base: string, link: string, shoot: (on: Page, name: string) => Promise<void>): Promise<Page> {
  const settings = await context.newPage();
  await settings.goto(`${base}/settings/browser-button`);
  const bookmark = await settings.locator('main a[href^="javascript:"]').getAttribute('href');
  if (!bookmark) throw new Error('Settings has no Send to Julia button');
  await settings.close();
  const site = await context.newPage();
  const saved = process.env.LIVE_CHECK_SAVED_PAGE;
  if (saved) {
    const body = await readFile(saved, 'utf8');
    await site.route('**/*', route => route.request().url() === link
      // The one header that decides whether the two tabs can talk, as Serious Eats sent it.
      ? route.fulfill({ body, contentType: 'text/html; charset=utf-8', headers: { 'Cross-Origin-Opener-Policy': 'same-origin-allow-popups' } })
      : route.abort());
    say(`  NOT the live site: a saved copy of the page is served at its address (${saved}), with no scripts run from elsewhere`);
  }
  const answer = await site.goto(link, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await site.locator('script[type="application/ld+json"]').first().waitFor({ state: 'attached', timeout: 30_000 }).catch(() => {});
  say(`  the site answered ${answer?.status()}: "${await site.title()}"`);
  await shoot(site, '0-site');
  const code = decodeURIComponent(bookmark.slice('javascript:'.length));
  const [julia] = await Promise.all([context.waitForEvent('page'), site.evaluate(run => { setTimeout(run); }, code)]);
  return julia;
}

// The secret goes to the reading route and nowhere else, not to every host the page calls. The preview
// asks nobody to sign in, so the test household's token goes with it: the reading is counted in
// today's AI reads by it, and an uncounted one is refused.
async function letThrough(context: BrowserContext, base: string, gate: string): Promise<void> {
  const secret = await password(false);
  secrets.push(secret);
  const { idToken } = await signIn(secret);
  secrets.push(idToken);
  const added = { [HEADER]: gate, authorization: `Bearer ${idToken}` };
  // With a display the window is visible, so Julia alone is told that it is automated (JUL-533).
  const sent = (route: Route) => {
    const headers = route.request().headers();
    return process.env.DISPLAY ? { ...headers, 'user-agent': asAutomated(headers['user-agent'] ?? '') } : headers;
  };
  if (process.env.DISPLAY) await context.route(`${base}/**`, route => route.continue({ headers: sent(route) }));
  await context.route(`${base}/api/recipe-reading`, route => route.continue({ headers: { ...sent(route), ...added } }));
}

/** What one journey saw, filled in as it goes so that a failed one still has it. */
type Seen = { title?: string; answer?: Answer };

/** Returns the review's line saying where the recipe came from. */
async function journey(browser: Browser, base: string, gate: string, link: string, shots: string, button: boolean, seen: Seen): Promise<string | null> {
  const context = await browser.newContext({ viewport: { width: 1000, height: 900 } });
  await letThrough(context, base, gate);
  // What the Import screen sent the server, and how it reported a press of the button.
  context.on('request', request => {
    if (request.url() === `${base}/api/recipe-import`) {
      const sent = JSON.parse(request.postData() ?? '{}') as { url?: string; html?: string };
      say(`  Julia sent the server ${sent.html ? `the page from the browser (${sent.html.length} characters)` : 'the link alone'}: ${sent.url}`);
    }
    if (request.url() === `${base}/api/recipe-events`) say(`  report: ${request.postData()}`);
  });
  let answered: Promise<void> | undefined;
  context.on('response', response => {
    if (response.url() !== `${base}/api/recipe-import`) return;
    answered = response.json().then(({ status, tried }: Answer) => {
      seen.answer = { status, tried };
      say(`  the server answered: ${status}${tried ? ` (${tried})` : ''}`);
    }, () => {});
  });
  await mkdir(shots, { recursive: true });
  let opened: Page | undefined;
  const shoot = async (on: Page, name: string) => {
    const path = join(shots, `${name}.png`);
    await on.screenshot({ path, fullPage: true });
    say(`  screenshot ${path}`);
  };
  const shot = (name: string) => shoot(opened!, name);
  try {
    const page = opened = button ? await pressButton(context, base, link, shoot) : await context.newPage();
    if (!button) {
      await pasteAndRead(page, base, link);
    }
    await awaitReview(page);
    seen.title = await page.getByLabel('Title').inputValue();
    say(`  review of "${seen.title}": ${await page.getByTestId('reading').locator('img[src^="/icons/"]').count()} icons`);
    const [line] = await page.locator('form p', { hasText: /^From / }).allInnerTexts();
    const from = line?.replace('(opens in a new tab)', '').replace(/\s+/g, ' ').trim() ?? null;
    if (from) say(`  ${from}`);
    await shot('1-review');

    await keepReviewed(page);
    say(`  recipe after reload: "${await page.getByTestId('recipe-title').innerText()}", ${await page.locator('img[src^="/icons/"]').count()} icons, ${await page.locator('img[src*="basket"]').count()} baskets`);
    await shot('2-recipe');

    await page.getByRole('button', { name: 'Start cooking', exact: true }).click();
    const next = page.getByRole('button', { name: 'Next', exact: true });
    const step = page.locator('[aria-current="step"]');
    for (let number = 1; ; number += 1) {
      stopIfAsked();
      await step.waitFor();
      say(`  step ${number}: ${(await step.innerText()).replace(/\s*\n\s*/g, ' | ')}`);
      await shot(`3-cook-step-${String(number).padStart(2, '0')}`);
      if (await next.isDisabled()) break;
      await next.click();
      await page.getByRole('group', { name: 'Cook mode' }).getByText(`Step ${number + 1} of`).waitFor();
    }
    return from;
  } catch (error) {
    if (opened) await shot('failure').catch(() => {});
    throw error;
  } finally {
    await answered;
    await context.close().catch(() => {});
  }
}

// Long enough for Sentry to have filed an error raised at the end of the run.
const SETTLE_MS = 30_000;

/** Whether production logged no error since `started`. A check that could not run is not a pass. */
async function productionIsQuiet(started: number): Promise<boolean> {
  say(`\nProduction errors during this run (waiting ${SETTLE_MS / 1000}s for them to arrive)`);
  await sleep(SETTLE_MS, undefined, { signal: stop.signal });
  const since = `${Math.ceil((Date.now() - started) / 1000)}s`;
  const code = await new Promise<number | null>((done, fail) => {
    const child = spawn(process.execPath, ['scripts/observe.ts', '--since', since, '--fail-on-errors'], { cwd: root, stdio: 'inherit', timeout: 120_000 });
    child.on('error', fail);
    child.on('close', done);
  });
  outcome.production = code === 0 ? 'quiet' : code === 1 ? 'errors' : 'unchecked';
  if (code !== 0) say(code === 1 ? 'Failed: production logged an error during this run.' : 'Failed: production’s errors could not be checked.');
  return code === 0;
}

/** Returns the links whose journey failed. */
async function check(api: Vercel, links: string[], button: string[], from: string, card?: string): Promise<string[]> {
  const aiKey = await onePassword('gemini-api');
  const gate = randomBytes(24).toString('hex');
  secrets.push(gate);
  stopIfAsked();

  const sha = await pushTempBranch();
  say(`Pushed ${TEMP_BRANCH} (${from} plus the header gate)`);
  for (const [key, value] of [[AI_KEY, aiKey], [GATE_KEY, gate], [JOB_KEY, 'live-check']] as const) {
    stopIfAsked();
    await api('POST', `/v10/projects/${PROJECT.id}/env`, envRequest(key, value));
  }
  stopIfAsked();
  const base = await deploy(api, sha);
  const health: any = await (await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(30_000) })).json();
  if (health.commit !== sha) throw new Error(`The preview serves ${health.commit}, not ${sha}`);
  say(`Preview ready: ${base} at ${sha.slice(0, 8)}`);

  const shots = join(work, new Date().toISOString().replace(/[:.]/g, '-'));
  // Ctrl-C is ours to handle: Playwright's own handler would exit before anything is deleted.
  useJuliaTmp();
  const browser = await chromium.launch({
    handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false,
    executablePath: process.env.CHROME_PATH || undefined, headless: !process.env.DISPLAY,
  });
  say(`Browser: ${process.env.CHROME_PATH ? 'Google Chrome' : 'Chromium'} ${browser.version()}`);
  const close = () => void browser.close().catch(() => {});
  stop.signal.addEventListener('abort', close);
  const failed: string[] = [];
  try {
    if (card) {
      const record = await runCard({
        card, run: 'branch', root, base, commit: await git('rev-parse', `${from}^{commit}`), browser, say,
        prepare: context => letThrough(context, base, gate), redact: text => redact(text, secrets),
      });
      if (!usable(record)) failed.push(card);
      await removeClosedRuns(root, card, say);
    }
    for (const [index, link] of links.entries()) {
      stopIfAsked();
      say(`\n${link}`);
      const folder = join(shots, String(index + 1));
      const seen: Seen = {};
      try {
        const source = await journey(browser, base, gate, link, folder, button.includes(link), seen);
        outcome.journeys.push({ link, failure: null, from: source, shots: folder, ...seen });
      } catch (error) {
        stopIfAsked();
        say(`  FAILED: ${reason(error)}`);
        failed.push(link);
        outcome.journeys.push({ link, failure: reason(error), from: null, shots: folder, ...seen });
      }
    }
  } finally {
    stop.signal.removeEventListener('abort', close);
    await browser.close().catch(() => {});
    endWatch();
  }
  return failed;
}

/** The card's steps on the live site, signed in as the test household. */
async function liveRun(card: string, run: RunKind, answered?: string, steps?: string): Promise<boolean> {
  const secret = await password(false);
  secrets.push(secret);
  const session = await signIn(secret);
  secrets.push(session.idToken, session.refreshToken);
  const health: any = await (await fetch(`${LIVE}/api/health`, { signal: AbortSignal.timeout(30_000) })).json();
  useJuliaTmp();
  // The browser loads whatever the live site serves, so it is handed nothing from this shell.
  const browser = await chromium.launch({ env: { PATH: process.env.PATH!, HOME: process.env.HOME! } });
  const close = () => void browser.close().catch(() => {});
  stop.signal.addEventListener('abort', close);
  try {
    const record = await runCard({
      card, run, root, base: LIVE, commit: health.commit, answered, file: steps, browser, say,
      prepare: async (_, page) => { await signInPage(page, LIVE, session); },
      redact: text => redact(text, secrets),
    });
    return usable(record);
  } finally {
    stop.signal.removeEventListener('abort', close);
    await browser.close().catch(() => {});
    endWatch();
  }
}

async function main(args: Command): Promise<boolean> {
  // Before anything is made. Cleaning up reads nothing from the database, so it is never refused.
  if (!args.cleanup) {
    endWatch = await enterHousehold('live-check', { say, onStop: why => { say(`\n${why}`); stop.abort(new Error(why)); } });
  }
  if (!args.cleanup && args.live) return liveRun(args.card!, args.live, args.answered, args.steps);
  const api = vercel(await onePassword('Vercel Personal Access Token'));
  if (args.cleanup) return report(await cleanUp(api));

  const { observed, unread } = await observe(api);
  const found = [...unread, ...blockers(observed)];
  if (found.length) {
    outcome.failure = `Not starting. Left by an earlier run, or a run still going: ${found.join('; ')}. Once no run is going: pnpm live-check --cleanup`;
    say(outcome.failure);
    outcome.cleanup = found;
    return false;
  }
  await git('fetch', '--quiet', 'origin', 'main');
  stopIfAsked();
  await mkdir(work, { recursive: true });
  markDisposable(work);
  const signals = previewSignals(await listEnvs(api), TEMP_BRANCH);
  signals.forEach(say);
  const started = Date.now();
  // Making the branch also claims the run: a second one stops here, before it could clean up ours.
  await git('worktree', 'add', '--quiet', '--no-track', '-b', TEMP_BRANCH, worktree, args.from);

  let passed = false;
  try {
    const failed = await check(api, args.links, args.button, args.from, args.card);
    passed = !failed.length;
    say(passed ? '\nEvery journey finished.' : `\nFailed: ${failed.join(', ')}`);
  } catch (error) {
    const stopped = stop.signal.reason?.name === 'AbortError' ? 'The run was stopped.' : reason(stop.signal.reason);
    outcome.failure = stop.signal.aborted ? stopped : reason(error);
    say(stop.signal.aborted ? `\n${stopped}` : `\nFailed: ${reason(error)}`);
  } finally {
    passed = report(await cleanUp(api)) && passed;
  }
  if (!stop.signal.aborted) passed = await productionIsQuiet(started) && passed;
  return passed;
}

function report(problems: string[]): boolean {
  outcome.cleanup = problems;
  say(problems.length
    ? `Cleanup is NOT complete:\n  ${problems.join('\n  ')}\nRun: pnpm live-check --cleanup`
    : 'Cleanup complete: nothing left.');
  return !problems.length;
}

// A closed pipe must not end the process with things still to delete.
process.stdout.on('error', () => {});
process.stderr.on('error', () => {});
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
  process.on(signal, () => {
    if (stop.signal.aborted) return;
    say(`\n${signal}: stopping and cleaning up. Please wait.`);
    stop.abort();
  });
}

let args: Command | undefined;
try {
  args = parseArgs(process.argv.slice(2));
  process.exitCode = await main(args) && !stop.signal.aborted ? 0 : 1;
} catch (error) {
  outcome.failure = reason(error);
  console.error(outcome.failure);
  process.exitCode = 1;
}
if (args && !args.cleanup && args.report) {
  const problem = await writeReport(args.report, outcome);
  if (problem) {
    console.error(redact(problem, secrets));
    process.exitCode = 2;
  }
}
