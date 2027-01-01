// `node scripts/sync-timing.ts --out <folder> --base <address>` times how long a shopping-list change
// takes to reach a second browser, signed in as the test household (JUL-513). Run it alone: it
// empties the test household's shopping list.
//
// It repeats work, so it runs only on the test site or the emulator (with
// NEXT_PUBLIC_FIREBASE_EMULATOR=1), never on anything built for the household's project, and on the
// test site it stops itself at the day's read limit (scripts/repeat-guard.ts).
//
// Each sample is one change on one browser: an item typed, a recipe's checklist, a tick or an un-tick.
// It saves `samples.tsv` and `samples.json` with the time from the tap to the other browser showing it,
// split at the time Firestore stored it. A sample over SLOW also saves what both browsers sent and
// heard meanwhile: the Firestore channel, times and status only, never an address or a body, which
// carry the sign-in token.
//
// `--profile <folder>` keeps phone B's browser, its copy of the list and the record of its queries,
// from run to run, and times what a list query asked before does (lib/shopping/fresh-list.ts draws
// one of MARKS). This script chooses the draw, in the browser it drives; the app has no hook for it.
// `--fill n` opens the list n times with a mark not used yet. `--old n` reloads phone B with each
// of those marks once, oldest first, checks that it asks to resume, and adds an item from phone A.
// `--random n` does the same with the app's own draw. A round over SLOW, or one that did not resume
// when it should, stops the run.
//
// `--new n`, `--reload n` and `--back n` are n rounds each of one way a member comes to the list:
// phone B is a browser that has never opened Julia, reloads the list it had open, or comes back to it
// after 8 seconds hidden with no signal. 3 to 12 seconds later (each wait in turn) phone A adds one
// item to the empty list. Every round says how long B took to show it, what the list's second look
// reported (lib/shopping/second-look.ts) and, where that reported, whether the listener then told of
// being slow, and keeps all of B's requests to Firestore in `traffic/`
// (scripts/firestore-traffic.ts). About 25 reads a round: after 5 rounds it waits for Google's count
// to catch up, and stops if the run has read more than twice that. A round waits while the server has
// less than 2.5 GB available.
//
// `--rounds n` repeats the patterns (default 12, over 100 adds); `--idle 90,300` adds one add after
// each of those quiet seconds. Exit 0: every change arrived. 1: one never did, or the run stopped.
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { loadavg } from 'node:os';
import { parseArgs } from 'node:util';
import { chromium, type Page } from 'playwright';

import { EMULATED, EMULATOR, FIREBASE_WEB_CONFIG } from '../lib/firebase-project.ts';
import { TEST_SITE_FIREBASE_CONFIG } from '../lib/site.ts';
import { MARKS } from '../lib/shopping/fresh-list.ts';
import { recordFirestore, type Asked } from './firestore-traffic.ts';
import { readsToday } from './firestore-usage.ts';
import { useJuliaTmp } from './julia-tmp.ts';
import { repeatTarget, TEST_SITE, testSiteBudget } from './repeat-guard.ts';
import { Refusal } from './safe-error.ts';
import { testSession, type Session } from './test-session.ts';

/** Counted against the day's budget, and set high: opening a page, and a change reaching both phones. */
const OPEN_READS = 50;
const CHANGE_READS = 10;
const SLOW = 10_000;
/** A round on an empty list: what phone B, with its four second looks, and the sender read, rules included. */
const NEW_OPEN_READS = 18;
const NEW_CHANGE_READS = 5;
/** After this many of these rounds the reads are compared with Google's, which run minutes behind. */
const CHECKED_ROUNDS = 5;
const GOOGLE_LAG = 6 * 60_000;
/** What a round reads. */
const ROUND_READS = NEW_OPEN_READS + NEW_CHANGE_READS + 2;
/** How long after a second look reported the listener is given to tell of being slow itself. */
const LISTENER_WAIT = 40_000;
/** A round does not start with less memory than this: a short server looks like a slow list. */
const ROOM_MB = 2500;
const available = async () => Math.round(Number(/MemAvailable:\s+(\d+)/.exec(await readFile('/proc/meminfo', 'utf8'))![1]) / 1024);
const pacific = (at = new Date()) => at.toLocaleTimeString('en-GB', { timeZone: 'America/Los_Angeles' });
/** How long a change may take before it counts as never arriving. */
const GIVE_UP = 120_000;
/** The test site's two seed recipes (scripts/smoke-seed.ts), for the checklist. */
const RECIPES = ['smoke-seed-soup', 'smoke-seed-bake'];
const FOODS = ['milk', 'butter', 'eggs', 'bananas', 'bread', 'rice', 'chicken', 'limes', 'onions', 'yogurt', 'coffee', 'oats'];

type Heard = { at: number; device: string; what: string };
type Listened = { mark: string; resumes: boolean };
type Device = { name: string; browser: { close(): Promise<void> }; page: Page; listened: Listened[] };
type Sample = {
  n: number; kind: string; pattern: string; from: string; item: string; at: string;
  /** Milliseconds from the tap. */
  shown: number; stored: number | null; arrived: number | null;
  /** Rounds of one way to the list: the wait before the tap and how long B had been listening. */
  wait?: number; listening?: number | null;
  /** When the round began, Pacific, and this server's load then. */
  started?: string; load?: number;
  /** The seconds the second look, and the listener itself, reported for this change. */
  saved?: number; heard?: number;
};

const { values } = parseArgs({ options: {
  out: { type: 'string' }, rounds: { type: 'string', default: '12' }, idle: { type: 'string', default: '' },
  // The test site, or a local build of a change for it or for the emulator.
  base: { type: 'string' },
  // Only reload both phones and add one item, over and over: where the slow ones were seen.
  new: { type: 'string', default: '0' }, reload: { type: 'string', default: '0' }, back: { type: 'string', default: '0' }, reloads: { type: 'boolean', default: false }, 'no-quic': { type: 'boolean', default: false },
  profile: { type: 'string' }, fill: { type: 'string', default: '0' }, old: { type: 'string', default: '0' }, random: { type: 'string', default: '0' },
} });
if (!values.out || !values.base) throw new Error('usage: node scripts/sync-timing.ts --out <folder> --base <address> [--rounds 12] [--idle 90,300] [--reloads] [--new n] [--reload n] [--back n] [--no-quic] [--profile <folder> --fill n --old n --random n]');
const BASE = new URL(values.base).origin;
// Before anything is read or signed in to.
const project = await repeatTarget({ base: BASE }).catch(error => {
  // unreported: a refusal is the answer, said without a stack.
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(2);
});
if ((project === TEST_SITE) === EMULATED) throw new Refusal(`NEXT_PUBLIC_FIREBASE_EMULATOR=1 and its emulator settings are for an emulator build, and ${BASE} is ${EMULATED ? 'the test site\'s' : 'one'}.`);
const budget = await testSiteBudget(project);
const config = project === TEST_SITE ? TEST_SITE_FIREBASE_CONFIG : FIREBASE_WEB_CONFIG!;
const { call, password, signIn, signInPage } = testSession(config);
const FIRESTORE = EMULATED ? `http://${EMULATOR.firestoreHost}` : 'https://firestore.googleapis.com';
const DOCUMENTS = `${FIRESTORE}/v1/projects/${EMULATED ? EMULATOR.projectId : project}/databases/(default)/documents`;
const LIST = `${DOCUMENTS}/testShopping`;
const out = resolve(values.out);
await mkdir(out, { recursive: true, mode: 0o700 });
useJuliaTmp();

const heard: Heard[] = [];
const samples: Sample[] = [];
const devices: Device[] = [];
let session: Session = await signIn(await password(false));
let signedInAt = Date.now();

const say = async (line: string) => {
  console.log(line);
  await appendFile(join(out, 'log.txt'), `${line}\n`);
};

async function token() {
  if (Date.now() - signedInAt > 40 * 60_000) [session, signedInAt] = [await signIn(await password(false)), Date.now()];
  return session.idToken;
}

/** How many items the last read of the list found, which is what the next one is likely to cost. */
let held = 0;
async function stored(): Promise<{ path: string; name: string; done: boolean; updated: number }[]> {
  const expected = Math.max(1, held);
  await budget.spend(expected);
  const { status, answer } = await call(`${LIST}?pageSize=300`, { token: await token() });
  if (status !== 200) throw new Error(`reading the test list answered ${status}`);
  held = answer.documents?.length ?? 0;
  if (held > expected) await budget.spend(held - expected);
  return (answer.documents ?? []).map((document: any) => ({
    path: document.name.split('/').pop(), name: document.fields.name?.stringValue ?? '',
    done: Boolean(document.fields.done?.booleanValue), updated: Date.parse(document.updateTime),
  }));
}

/** firestore.rules lets only a ticked item be deleted. */
async function empty() {
  for (const item of await stored()) {
    const address = `${LIST}/${item.path}`;
    const ticked = await call(`${address}?updateMask.fieldPaths=done&currentDocument.exists=true`, { method: 'PATCH', token: await token(), body: { fields: { done: { booleanValue: true } } } });
    if (ticked.status === 404) continue;
    if (ticked.status !== 200) throw new Error(`ticking a test item answered ${ticked.status}`);
    const gone = await call(address, { method: 'DELETE', token: await token() });
    if (gone.status !== 200) throw new Error(`deleting a test item answered ${gone.status}`);
  }
}

const channel = (url: string) => /\/google\.firestore\.v1\.Firestore\/(\w+)\/channel/.exec(url)?.[1];

/** Writes down what the browser's Firestore channels do, by request. */
async function listenIn(name: string, page: Page, listened: Listened[]) {
  const note = (what: string) => heard.push({ at: Date.now(), device: name, what });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Network.enable');
  const open = new Map<string, string>();
  cdp.on('Network.requestWillBeSent', ({ requestId, request }) => {
    const rpc = channel(request.url);
    if (!rpc) return;
    // Only these of the address: the channel's mode (CI=1 is long polling) and how long it may hold.
    const asked = new URL(request.url).searchParams;
    const mode = ['CI', 'TO', 'TYPE'].filter(key => asked.has(key)).map(key => ` ${key}=${asked.get(key)}`).join('');
    const label = `${rpc} ${request.method}${asked.has('SID') ? '' : ' (opening)'}${mode} #${requestId.split('.').pop()}`;
    open.set(requestId, label);
    // Whether a listen asks to carry on from where this phone's kept copy left off. Never the body itself.
    const resumes = rpc === 'Listen' && /resumeToken|readTime/.test(decodeURIComponent(request.postData ?? ''));
    note(`${label} sent${resumes ? ' (resumes a kept copy)' : ''}`);
    if (rpc !== 'Listen') return;
    // What the list's own query left out and whether it resumed: nothing else of the body is kept.
    for (const [key, value] of new URLSearchParams(request.postData ?? '')) {
      if (!key.endsWith('__data__')) continue;
      const target = JSON.parse(value).addTarget;
      if (target?.query?.structuredQuery.from[0].collectionId !== 'testShopping') continue;
      const mark = target.query.structuredQuery.where?.fieldFilter.value.referenceValue?.split('/').pop() ?? '';
      listened.push({ mark, resumes: Boolean(target.resumeToken || target.readTime) });
    }
  });
  cdp.on('Network.responseReceived', ({ requestId, response }) => {
    if (open.has(requestId)) note(`${open.get(requestId)} answered ${response.status} ${response.protocol}`);
  });
  cdp.on('Network.dataReceived', ({ requestId, dataLength }) => {
    if (open.has(requestId)) note(`${open.get(requestId)} data ${dataLength}B`);
  });
  cdp.on('Network.loadingFinished', ({ requestId }) => {
    if (open.has(requestId)) note(`${open.get(requestId)} ended`);
  });
  cdp.on('Network.loadingFailed', ({ requestId, errorText }) => {
    if (open.has(requestId)) note(`${open.get(requestId)} failed ${errorText}`);
  });
  page.on('console', message => {
    if (/firestore|webchannel/i.test(message.text())) note(`console ${message.type()}: ${message.text().replace(/https?:\/\/\S+/g, '[address]').slice(0, 300)}`);
  });
}

/** A phone of its own: nothing kept on it from before, unless `profile` names a folder to keep it in. */
async function open(name: string, profile?: string): Promise<Device> {
  const args = values['no-quic'] ? ['--disable-quic'] : [];
  const shape = { viewport: { width: 420, height: 900 }, hasTouch: true };
  const browser = profile
    ? await chromium.launchPersistentContext(profile, { channel: 'chromium', args, ...shape })
    : await chromium.launch({ channel: 'chromium', args });
  const context = 'newContext' in browser ? await browser.newContext(shape) : browser;
  const page = await context.newPage();
  page.setDefaultTimeout(GIVE_UP);
  const listened: Listened[] = [];
  await listenIn(name, page, listened);
  await token();
  await signInPage(page, BASE, session);
  return { name, browser, page, listened };
}

/** A page that reads, counted before it is opened. */
async function load(page: Page, path?: string, reads = OPEN_READS) {
  await budget.spend(reads);
  await (path ? page.goto(`${BASE}${path}`) : page.reload());
}

async function list({ page }: Device, reads?: number) {
  if (page.url() !== `${BASE}/shopping`) await load(page, '/shopping', reads);
  await page.getByRole('textbox', { name: 'Add an item' }).and(page.locator(':enabled')).waitFor();
  await page.getByText('Opening the shopping list...').waitFor({ state: 'detached' });
}

/** The browser's own clock when the condition first holds. */
async function when(page: Page, condition: { row?: string; ticked?: boolean; rows?: number }): Promise<number> {
  const found = await page.waitForFunction(({ row, ticked, rows }) => {
    const boxes = [...document.querySelectorAll<HTMLInputElement>('main li > label > input[type=checkbox]')];
    if (rows !== undefined) return boxes.length >= rows ? Date.now() : null;
    const box = boxes.find(one => one.nextElementSibling?.textContent === row);
    return box && (ticked === undefined || box.checked === ticked) ? Date.now() : null;
  }, condition, { polling: 'raf', timeout: GIVE_UP });
  return await found.jsonValue() as number;
}

/** One change: `act` taps on the sender, then both sides are timed until `condition` holds. */
async function sample(kind: string, pattern: string, from: Device, to: Device, item: string, condition: Parameters<typeof when>[1], act: () => Promise<void>, timeStored = true, fresh?: { wait: number; asked: Asked[]; started: string; load: number }) {
  await budget.spend(fresh ? NEW_CHANGE_READS : CHANGE_READS);
  const n = samples.length + 1;
  // The tap's own time, taken in the sender's page as it lands.
  await from.page.evaluate(() => {
    window.addEventListener('click', () => { (window as any).tapped = Date.now(); }, { capture: true, once: true });
  });
  const before = Date.now();
  await act();
  const tapped = await from.page.evaluate(() => (window as any).tapped as number | undefined) ?? before;
  // unreported: a change that never shows is recorded as never arriving
  const arrival = when(to.page, condition).catch(() => null);
  const [shown, arrived] = await Promise.all([when(from.page, condition), arrival]);
  // When Firestore stored it. A checklist is many documents: the last of them.
  let commit: number | null = null;
  for (let tries = 0; timeStored && tries < 10 && commit === null; tries += 1) {
    const found = (await stored()).filter(one => condition.rows !== undefined || one.name === item && (condition.ticked === undefined || one.done === condition.ticked));
    if (found.length) commit = Math.max(...found.map(one => one.updated));
    else await from.page.waitForTimeout(1000);
  }
  const record: Sample = {
    n, kind, pattern, from: from.name, item, at: new Date(tapped).toISOString(),
    shown: shown - tapped, stored: commit === null ? null : commit - tapped, arrived: arrived === null ? null : arrived - tapped,
  };
  if (fresh) {
    const listen = fresh.asked.find(one => one.what.startsWith('Listen '));
    Object.assign(record, { wait: fresh.wait, started: fresh.started, load: fresh.load, listening: listen ? tapped - listen.sent : null });
  }
  samples.push(record);
  await say(`${String(n).padStart(3)} ${record.at} ${kind.padEnd(9)} ${pattern.padEnd(14)} ${from.name} shown ${record.shown} stored ${record.stored} arrived ${record.arrived}`);
  if (record.arrived === null || record.arrived > SLOW) {
    await writeFile(join(out, `slow-${n}.txt`), heard.filter(one => one.at >= tapped - 30_000 && one.at <= (arrived ?? Date.now()) + 2000)
      .map(one => `${new Date(one.at).toISOString()} ${one.at - tapped} ${one.device} ${one.what}`).join('\n') + '\n');
  }
  await save();
}

async function save() {
  await writeFile(join(out, 'samples.json'), JSON.stringify(samples, null, 1));
  const head = ['n', 'at', 'kind', 'pattern', 'from', 'item', 'shown_ms', 'stored_ms', 'arrived_ms', 'wait_s', 'listening_ms', 'started_pacific', 'load', 'second_look_s', 'listener_slow_s'];
  await writeFile(join(out, 'samples.tsv'), [head, ...samples.map(one => [one.n, one.at, one.kind, one.pattern, one.from, one.item, one.shown, one.stored ?? '', one.arrived ?? 'never', one.wait ?? '', one.listening ?? '', one.started ?? '', one.load ?? '', one.saved ?? '', one.heard ?? ''])]
    .map(row => row.join('\t')).join('\n') + '\n');
}

async function type(device: Device, item: string) {
  await device.page.getByRole('textbox', { name: 'Add an item' }).fill(item);
  return () => device.page.getByRole('button', { name: 'Add', exact: true }).click();
}

async function add(pattern: string, from: Device, to: Device, item: string) {
  await sample('add', pattern, from, to, item, { row: item }, await type(from, item));
}

const box = ({ page }: Device, item: string) => page.locator('main li > label').filter({ has: page.getByText(item, { exact: true }) }).locator('input');

async function fresh() {
  for (const device of devices.splice(0)) await device.browser.close();
  devices.push(await open('phoneA'));
  devices.push(await open('phoneB'));
  for (const device of devices) await list(device);
  return devices as [Device, Device];
}

/**
 * Loads the list with the draw chosen, or with the app's own when `mark` is null, and says what the
 * list's query left out and whether it asked to resume.
 */
async function drawn({ page, listened }: Device, mark: number | null): Promise<Listened> {
  await page.evaluate(mark => mark === null ? localStorage.removeItem('julia-timing-mark') : localStorage.setItem('julia-timing-mark', String(mark)), mark);
  listened.length = 0;
  await load(page, '/shopping');
  await list({ page } as Device);
  for (let tries = 0; !listened.length && tries < 100; tries += 1) await page.waitForTimeout(100);
  // The app's own draws again, once the query is made.
  await page.evaluate(() => { const real = (window as any).realRandom; if (real) Math.random = real; });
  const sent = listened[0];
  if (!sent) throw new Refusal('the list sent no query that could be read');
  if (mark !== null && sent.mark !== `julia-list-${mark}`) throw new Refusal(`the list asked with ${sent.mark}, not the mark chosen, julia-list-${mark}`);
  return sent;
}

async function marked(profile: string) {
  const kept = join(profile, 'marks.json');
  const marks: { filled: number[]; reused: number } = await readFile(kept, 'utf8').then(JSON.parse, error => {
    if (error.code === 'ENOENT') return { filled: [], reused: 0 };
    throw error;
  });
  const keep = () => writeFile(kept, JSON.stringify(marks));
  const receiver = await open('phoneB', join(profile, 'browser'));
  devices.push(receiver);
  await receiver.page.addInitScript(count => {
    const mark = localStorage.getItem('julia-timing-mark');
    if (mark === null) return;
    const real = Math.random;
    (window as any).realRandom = real;
    Math.random = () => (Number(mark) + real()) / count;
  }, MARKS);
  await empty();
  for (let i = 0; i < Number(values.fill); i += 1) {
    const mark = marks.filled.length;
    const sent = await drawn(receiver, mark);
    // Long enough for the device to keep where the query got to.
    await receiver.page.waitForTimeout(3000);
    marks.filled.push(Date.now());
    await keep();
    await say(`fill ${String(mark).padStart(3)} ${new Date().toISOString()} resumed ${sent.resumes}`);
  }
  const rounds = Number(values.old) + Number(values.random);
  if (!rounds) return;
  const sender = await open('phoneA');
  devices.push(sender);
  await list(sender);
  for (let round = 0; round < rounds; round += 1) {
    const old = round < Number(values.old);
    if (old && marks.reused >= marks.filled.length) throw new Refusal(`all ${marks.filled.length} filled marks have been reused; --fill more`);
    if (round % 5 === 4) await empty();
    const mark = old ? marks.reused : null;
    const age = mark === null ? null : Math.round((Date.now() - marks.filled[mark]) / 60_000);
    const sent = await drawn(receiver, mark);
    if (old) {
      marks.reused += 1;
      await keep();
    }
    await say(`round ${round + 1} ${old ? 'old' : 'random'} ${sent.mark} resumed ${sent.resumes}${age === null ? '' : ` copy ${age} min old`}`);
    if (old && !sent.resumes) throw new Refusal(`round ${round + 1} did not ask to resume`);
    await add(`${old ? 'old' : 'random'}${sent.resumes ? '-resumed' : '-new'}`, sender, receiver, next());
    const { arrived } = samples.at(-1)!;
    if (arrived === null || arrived > SLOW) throw new Refusal(`round ${round + 1} took over ${SLOW} ms (${arrived ?? 'never arrived'}); the run stops here`);
  }
}

/** The reports the page sends the server from here on, by what they say. */
function reportsOf(page: Page) {
  const sent: { action: string; code?: string; count?: number; at: number }[] = [];
  page.on('request', request => {
    if (request.url() === `${BASE}/api/recipe-events`) sent.push({ ...request.postDataJSON(), at: Date.now() });
  });
  return sent;
}

/** Hides the page and takes its signal for 8 seconds, then gives both back, as a phone put away does. */
async function awayAndBack({ page }: Device) {
  const visibility = (state: string) => page.evaluate(state => {
    Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  }, state);
  await visibility('hidden');
  await page.context().setOffline(true);
  await page.waitForTimeout(8000);
  await page.context().setOffline(false);
  await visibility('visible');
}

type Way = 'new' | 'reload' | 'back';

async function openings(way: Way, rounds: number, counted: number | null, before: number) {
  await mkdir(join(out, 'traffic'), { recursive: true, mode: 0o700 });
  await empty();
  const sender = await open('phoneA');
  devices.push(sender);
  await list(sender, NEW_OPEN_READS);
  let kept: { device: Device; asked: Asked[]; reports: ReturnType<typeof reportsOf> } | undefined;
  const receiving = async () => {
    const device = await open('phoneB');
    devices.push(device);
    const made = { device, asked: await recordFirestore(device.page, FIRESTORE), reports: reportsOf(device.page) };
    await list(device, NEW_OPEN_READS);
    return made;
  };
  const gone = async () => {
    // Closed before the list is emptied, so that it reads none of that.
    await kept?.device.browser.close();
    if (kept) devices.splice(devices.indexOf(kept.device), 1);
    kept = undefined;
  };
  for (let round = 0; round < rounds; round += 1) {
    const n = before + round + 1;
    // 3 to 12 seconds, each once in every ten rounds.
    const wait = 3 + (round * 3) % 10;
    let taken: Sample | null = null;
    let asked: Asked[] = [];
    if (await available() < ROOM_MB) await say(`round ${n} waits for ${ROOM_MB} MB of memory`);
    while (await available() < ROOM_MB) await sleep(30_000);
    const started = pacific();
    const busy = Number(loadavg()[0].toFixed(2));
    await say(`round ${n} (${way}) starts ${started} Pacific, load ${busy}, ${await available()} MB available, waits ${wait} s`);
    try {
      await empty();
      // The first round of the other two ways opens the list it then reloads or comes back to.
      if (way !== 'new') kept ??= await receiving();
      const from = kept?.asked.length ?? 0;
      if (way === 'new') kept = await receiving();
      else if (way === 'reload') {
        await load(kept!.device.page);
        await list(kept!.device);
      } else {
        await budget.spend(NEW_OPEN_READS);
        await awayAndBack(kept!.device);
      }
      const { device, reports } = kept!;
      const already = reports.length;
      await device.page.waitForTimeout(wait * 1000);
      const item = next();
      await sample('add', `${way}-${wait}s`, sender, device, item, { row: item }, await type(sender, item), true, { wait, asked: kept!.asked.slice(from), started, load: busy });
      taken = samples.at(-1)!;
      const said = (action: string) => reports.slice(already).find(one => one.action === action);
      const saved = said('shopping-guard');
      if (saved) {
        taken.saved = saved.count;
        for (let left = LISTENER_WAIT; left > 0 && !said('shopping-slow'); left -= 1000) await device.page.waitForTimeout(1000);
        taken.heard = said('shopping-slow')?.count;
        await say(`      the second look added it after ${taken.saved} s; the listener ${taken.heard === undefined ? 'told of no delay' : `brought it after ${taken.heard} s`}`);
        await save();
      }
      asked = kept!.asked.slice(from);
    } catch (error) {
      if (error instanceof Refusal) throw error;
      broken += 1;
      await say(`round ${n} could not be run: ${error instanceof Error ? error.message.split('\n')[0] : error}`);
      await gone();
    }
    await writeFile(join(out, 'traffic', `round-${String(n).padStart(3, '0')}.json`), JSON.stringify({ sample: taken, asked }, null, 1));
    if (way === 'new') await gone();
    // The sender's page may have been what failed.
    await list(sender, NEW_OPEN_READS);
    if (counted !== null && n === CHECKED_ROUNDS) {
      const expected = NEW_OPEN_READS + CHECKED_ROUNDS * ROUND_READS;
      await say(`waiting ${GOOGLE_LAG / 60_000} minutes for Google's count of the first ${CHECKED_ROUNDS} rounds`);
      await sleep(GOOGLE_LAG);
      const used = await readsToday(project) - counted;
      await say(`== reads after ${CHECKED_ROUNDS} rounds: Google counts ${used}, expected about ${expected} (${(used / CHECKED_ROUNDS).toFixed(0)} a round)`);
      if (used > 2 * expected) throw new Refusal('more than twice the expected reads');
    }
  }
  await gone();
  await sender.browser.close();
  devices.splice(devices.indexOf(sender), 1);
  const done = samples.filter(one => one.pattern.startsWith(`${way}-`));
  const slow = done.filter(one => one.arrived === null || one.arrived > SLOW);
  const slowest = done.map(one => one.arrived ?? GIVE_UP).sort((x, y) => y - x).slice(0, 5);
  await say(`== ${way}: ${done.length} rounds, ${slow.length} over ${SLOW} ms (${slow.map(one => one.arrived ?? 'never').join(', ') || 'none'}); slowest ${slowest.join(', ')}; added by the second look ${done.filter(one => one.saved !== undefined).length}, of which the listener then told of a delay ${done.filter(one => one.heard !== undefined).length}`);
}

let counter = 0;
let broken = 0;
const next = () => `${FOODS[counter % FOODS.length]} ${String(++counter).padStart(3, '0')}`;

try {
  const commit = (await (await fetch(`${BASE}/api/health`)).json() as { commit: string }).commit;
  await say(`== ${new Date().toISOString()} ${BASE} commit ${commit}, Chrome ${chromium.executablePath().split('/').at(-3)}`);
  if (values.profile) {
    await mkdir(values.profile, { recursive: true, mode: 0o700 });
    await marked(resolve(values.profile));
  }
  const ways = (['new', 'reload', 'back'] as const).filter(way => Number(values[way]));
  if (ways.length) {
    const counted = EMULATED ? null : await readsToday(project);
    let before = 0;
    for (const way of ways) {
      await openings(way, Number(values[way]), counted, before);
      before += Number(values[way]);
    }
    if (counted !== null) await say(`== Google counts ${await readsToday(project) - counted} reads for this run so far (it runs minutes behind); this script counted ${budget.spent()} for the day`);
  }
  if (values.reloads) {
    await empty();
    const [a, b] = await fresh();
    for (let round = 0; round < Number(values.rounds); round += 1) {
      if (round % 5 === 4) await empty();
      for (const device of [a, b]) await load(device.page);
      for (const device of [a, b]) await list(device);
      await add('first-reload', ...(round % 2 ? [b, a] : [a, b]) as [Device, Device], next());
    }
  }
  for (let round = 0; !values.reloads && !values.profile && !ways.length && round < Number(values.rounds); round += 1) {
    // A step of the run that could not be made is said, and the next round starts afresh.
    try {
      await empty();
      // Both phones new, then both reloaded: the first change after opening the list, each way.
      let [a, b] = await fresh();
      if (round % 2) [a, b] = [b, a];
      await add('first-new', a, b, next());
      await add('second', a, b, next());
      await add('reply', b, a, next());
      for (const device of [a, b]) await load(device.page);
      for (const device of [a, b]) await list(device);
      const item = next();
      await add('first-reload', b, a, item);
      // Ticked and taken back with Undo; then ticked, left, and un-ticked from Done.
      await sample('tick', 'row', a, b, item, { row: item, ticked: true }, () => box(a, item).click(), false);
      await sample('untick', 'undo', a, b, item, { row: item, ticked: false }, () => a.page.getByRole('button', { name: `Undo ticking ${item}` }).click());
      await sample('tick', 'row', b, a, item, { row: item, ticked: true }, () => box(b, item).click());
      await b.page.getByRole('button', { name: `Undo ticking ${item}` }).waitFor({ state: 'detached' });
      await b.page.locator('main details > summary').click();
      await sample('untick', 'from-done', b, a, item, { row: item, ticked: false }, () => box(b, item).click());
      for (let i = 0; i < 3; i += 1) await add('back-to-back', a, b, next());
      // A phone that lost its signal and got it back, sending and then receiving.
      for (const [quiet, pattern] of [[a, 'sender-back'], [b, 'receiver-back']] as const) {
        await quiet.page.context().setOffline(true);
        await quiet.page.waitForTimeout(8000);
        await quiet.page.context().setOffline(false);
        await add(pattern, a, b, next());
      }
      // A recipe's checklist, with the other phone on the list.
      await empty();
      await load(a.page, `/recipes/${RECIPES[round % RECIPES.length]}`);
      await a.page.getByRole('button', { name: 'Add to shopping list' }).click();
      const confirm = a.page.getByRole('dialog').getByRole('button', { name: /^Add \d+ items?$/ }).and(a.page.locator(':enabled'));
      const rows = Number(/\d+/.exec(await confirm.innerText())![0]);
      const [tapped, arrived] = await (async () => {
        await a.page.evaluate(() => window.addEventListener('click', () => { (window as any).tapped = Date.now(); }, { capture: true, once: true }));
        await budget.spend(rows * 3);
        const waiting = when(b.page, { rows });
        await confirm.click();
        return [await a.page.evaluate(() => (window as any).tapped as number), await waiting.catch(() => null)] as const; // unreported: recorded as never arriving
      })();
      const documents = await stored();
      samples.push({
        n: samples.length + 1, kind: 'checklist', pattern: `${rows} rows`, from: a.name, item: RECIPES[round % RECIPES.length], at: new Date(tapped).toISOString(),
        shown: 0, stored: documents.length ? Math.max(...documents.map(one => one.updated)) - tapped : null, arrived: arrived === null ? null : arrived - tapped,
      });
      await say(`${String(samples.length).padStart(3)} ${new Date(tapped).toISOString()} checklist ${rows} rows ${a.name} stored ${samples.at(-1)!.stored} arrived ${samples.at(-1)!.arrived}`);
      await save();
      await load(a.page, '/shopping');
      await list(a);
      await add('after-recipe', a, b, next());
    } catch (error) {
      if (error instanceof Refusal) throw error;
      broken += 1;
      await say(`round ${round + 1} could not be run: ${error instanceof Error ? error.message.split('\n')[0] : error}`);
    }
  }
  // Phones left open and quiet: the channel closes and is opened again by the next change.
  const quiet = values.idle.split(',').filter(Boolean).map(Number);
  if (quiet.length) {
    await empty();
    const [a, b] = await fresh();
    await add('first-new', a, b, next());
    for (const [index, seconds] of quiet.entries()) {
      await a.page.waitForTimeout(seconds * 1000);
      await add(`idle-${seconds}s`, ...(index % 2 ? [b, a] : [a, b]) as [Device, Device], next());
    }
  }
  await empty();
  if (broken || samples.some(one => one.arrived === null)) process.exitCode = 1;
  const times = samples.map(one => one.arrived ?? GIVE_UP).sort((x, y) => x - y);
  const at = (share: number) => times[Math.min(times.length - 1, Math.floor(times.length * share))];
  if (samples.length) await say(`== ${samples.length} changes, ${samples.filter(one => one.kind === 'add' || one.kind === 'checklist').length} adds; arrived median ${at(0.5)} ms, p95 ${at(0.95)} ms, worst ${times.at(-1)} ms, over ${SLOW} ms: ${times.filter(t => t > SLOW).length}`);
} finally {
  for (const device of devices) await device.browser.close();
}
