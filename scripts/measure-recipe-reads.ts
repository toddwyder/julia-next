// What opening the recipe list costs in Firestore reads with a big library, before and after the
// one live list (JUL-472), on the test site's own project:
//
//   node scripts/measure-recipe-reads.ts --out <folder> --run old=<address> --run new=<address>
//
// Each address is a build of the test site, one of the code before and one of the change. It puts
// 630 made-up recipes in the test household's collection, takes each address through the same
// steps, and removes exactly those recipes. Each step has minutes of its own, so that Google's
// document/read_count (scripts/firestore-usage.ts) can be told apart by time; it prints each step's
// reads and saves reads.tsv and reads.json. Nothing is kept, and the import and AI requests are
// blocked, so it uses no AI read. Run it alone: any other use of the test site is counted too.
//
// It goes through scripts/repeat-guard.ts, so it refuses the household's project, and it spends at
// most 10,000 reads a day, filling and every run included, and stops itself there. It counts the
// larger of what the plan expects and what Google has counted so far, which runs a few minutes
// behind. The removal is set aside before anything is filled, so a stopped run still cleans up.
// `--remove --base <address>` removes what an interrupted run left.
//
// HOW FAR A FROZEN PAGE STANDS FOR A LOCKED PHONE. The "locked" steps tell the page it is hidden,
// turn Chrome's emulated network off and freeze the page (CDP Page.setWebLifecycleState). The page
// runs no script, as on a locked phone, and on the emulator it did not show a change made meanwhile
// until it was back online. It is not the same in these ways: whether Google still counts its
// listener as connected, and bills what it sends, is not known, where a phone's radio may have
// dropped it; a phone's system may throw the page away, so that unlocking loads it afresh (the reload
// steps stand for that); and nothing here is iPhone Safari.
//
// On the emulator (NEXT_PUBLIC_FIREBASE_EMULATOR=1 and its settings, after `pnpm smoke --setup`),
// `--recipes 5 --minute 1` proves the steps in a couple of minutes; reads are not measured there.
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { chromium, type BrowserContext, type Page } from 'playwright';

import { EMULATED, EMULATOR, FIREBASE_WEB_CONFIG } from '../lib/firebase-project.ts';
import { TEST_SITE_FIREBASE_CONFIG } from '../lib/site.ts';
import { pacificDay, readsByMinute, readsToday } from './firestore-usage.ts';
import { useJuliaTmp } from './julia-tmp.ts';
import { repeatTarget, TEST_SITE, testSiteBudget } from './repeat-guard.ts';
import { Refusal } from './safe-error.ts';
import { scratchDir } from './scratch-dir.mjs';
import { firestoreFields } from './smoke-seed.ts';
import { testSession, type Session } from './test-session.ts';

const CAP = 10_000;
const { values } = parseArgs({ options: {
  out: { type: 'string' }, run: { type: 'string', multiple: true, default: [] }, recipes: { type: 'string', default: '630' },
  // How many seconds a minute of the plan lasts. Less than 60 is for the emulator.
  minute: { type: 'string', default: '60' }, remove: { type: 'boolean', default: false }, base: { type: 'string' },
} });
const COUNT = Number(values.recipes);
const MINUTE = Number(values.minute) * 1000;
const runs = values.run.map(one => {
  const [label, ...address] = one.split('=');
  return { label, base: new URL(address.join('=')).origin };
});
const bases = values.remove ? [new URL(values.base!).origin] : runs.map(run => run.base);
if (!bases.length || !values.remove && !values.out || !Number.isInteger(COUNT) || COUNT < 2 || !(MINUTE > 0)) {
  throw new Error('usage: node scripts/measure-recipe-reads.ts --out <folder> --run old=<address> --run new=<address> [--recipes 630] [--minute 60]\n       node scripts/measure-recipe-reads.ts --remove --base <address> [--recipes 630]');
}

// Before anything is read or signed in to.
let project = '';
for (const base of bases) {
  const built = await repeatTarget({ base }).catch(error => {
    // unreported: a refusal is the answer, said without a stack.
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(2);
  });
  if (project && built !== project) throw new Refusal(`the addresses are built for ${project} and ${built}`);
  project = built;
}
if ((project === TEST_SITE) === EMULATED) throw new Refusal(`NEXT_PUBLIC_FIREBASE_EMULATOR=1 and its emulator settings are for an emulator build, and these are ${EMULATED ? 'the test site\'s' : 'one'}.`);

const { call, password, signIn, signInPage } = testSession(project === TEST_SITE ? TEST_SITE_FIREBASE_CONFIG : FIREBASE_WEB_CONFIG!);
const HOST = EMULATED ? `http://${EMULATOR.firestoreHost}` : 'https://firestore.googleapis.com';
const DOCUMENTS = `projects/${EMULATED ? EMULATOR.projectId : project}/databases/(default)/documents`;
let session: Session;
let signedInAt = 0;
async function signedIn(): Promise<Session> {
  if (Date.now() - signedInAt > 40 * 60_000) [session, signedInAt] = [await signIn(await password(false)), Date.now()];
  return session;
}

const number = (index: number) => String(index).padStart(3, '0');
const id = (index: number) => `measure-${number(index)}`;
const TITLE = 'Made-up recipe';
/** The extra recipe the second device adds, changes and deletes. */
const EXTRA = 'measure-extra';
function madeUp(index: number) {
  return {
    id: id(index), title: `${TITLE} ${number(index)}`, source: `https://example.com/made-up/${id(index)}`,
    ingredients: `${index} cups flour\n2 eggs\n1 teaspoon salt\n1 cup milk`,
    steps: 'Stir everything together.\nLeave it to rest.\nBake until it is golden.',
    createdAt: new Date(Date.UTC(2020, 0, 1) + index * 60_000).toISOString(),
  };
}

/** Writes or deletes as the test account, so firestore.rules hold the script to its own collection. */
async function commit(writes: object[]) {
  for (let at = 0; at < writes.length; at += 100) {
    const { status } = await call(`${HOST}/v1/${DOCUMENTS}:commit`, { method: 'POST', token: (await signedIn()).idToken, body: { writes: writes.slice(at, at + 100) } });
    if (status !== 200) throw new Error(`writing the made-up recipes answered ${status}`);
  }
}
const name = (recipe: string) => `${DOCUMENTS}/testRecipes/${recipe}`;
const remove = () => commit([...Array.from({ length: COUNT }, (_, index) => id(index + 1)), EXTRA].map(recipe => ({ delete: name(recipe) })));

if (values.remove) {
  await remove();
  console.log(`removed the ${COUNT} made-up recipes`);
  process.exit(0);
}

/** The steps every address is taken through, and the reads each is expected to cost. */
const STEPS = [
  { step: 'first load', reads: COUNT + 10 },
  { step: 'reload after 1 minute', reads: 10 },
  { step: 'list, import, review', reads: 10 },
  { step: 'reload after 35 minutes', reads: COUNT + 10 },
  { step: 'locked, reopened after 1 minute', reads: 10 },
  { step: 'locked, reopened after 35 minutes', reads: COUNT + 10 },
  { step: 'a second device adds, edits and deletes one', reads: 20 },
  { step: 'a second browser opens', reads: COUNT + 10 },
] as const;
/** A write costs a read of the member list in firestore.rules, at most one a recipe. */
const FILL = COUNT + 10;

const out = resolve(values.out!);
await mkdir(out, { recursive: true, mode: 0o700 });
useJuliaTmp();
const say = async (line: string) => {
  console.log(line);
  await appendFile(join(out, 'log.txt'), `${line}\n`);
};

const budget = await testSiteBudget(project);
const ledger = join(scratchDir, 'reads', `measure-recipe-reads-${project}-${pacificDay(new Date()).date}.txt`);
let spent = EMULATED ? 0 : await readFile(ledger, 'utf8').then(Number, error => {
  if (error.code === 'ENOENT') return 0;
  throw error;
});
const before = EMULATED ? 0 : await readsToday(project);
/** Throws before the reads would pass the cap. */
async function spend(reads: number) {
  const counted = EMULATED ? 0 : await readsToday(project) - before;
  if (Math.max(spent, counted) + reads > CAP) throw new Refusal(`Stopped: this measurement may spend ${CAP} reads a day, and ${Math.max(spent, counted)} are used.`);
  await budget.spend(reads);
  spent += reads;
  if (EMULATED) return;
  await mkdir(join(scratchDir, 'reads'), { recursive: true, mode: 0o700 });
  await writeFile(ledger, String(spent));
}

const planned = 2 * FILL + runs.length * STEPS.reduce((sum, one) => sum + one.reads, 0);
await say(`== ${new Date().toISOString()} ${project}, ${COUNT} made-up recipes`);
await say(`Plan, expected reads: fill ${FILL}, remove ${FILL}; for each of ${runs.map(run => run.label).join(', ')}:`);
for (const one of STEPS) await say(`  ${one.step}: ${one.reads}`);
await say(`Expected in all: ${planned} of the ${CAP} this may spend today (${spent} used by earlier runs).`);
if (spent + planned > CAP) throw new Refusal(`Refused: the plan does not fit in what is left of the ${CAP}.`);

type Slot = { run: string; commit: string; step: string; from: string; to: string; reads?: number };
const slots: Slot[] = [];
const pause = (minutes: number) => new Promise(resolve => setTimeout(resolve, minutes * MINUTE));
/** Waits out the minute a step ran in and a quiet one, then starts on a whole minute. */
const nextSlot = async () => {
  await pause(1);
  await new Promise(resolve => setTimeout(resolve, MINUTE - Date.now() % MINUTE));
};

async function rows(page: Page) {
  await page.waitForFunction(({ title, count }) => [...document.querySelectorAll('ul[aria-label="Recipes"] li')]
    .filter(row => row.textContent?.includes(title)).length >= count, { title: TITLE, count: COUNT }, { timeout: 180_000 });
}

async function device(context: BrowserContext, base: string) {
  const page = await context.newPage();
  page.setDefaultTimeout(180_000);
  // No AI read and no import: the checks under test happen before either would be asked for.
  await page.route('**/api/recipe-{reading,import}', route => route.abort());
  await signInPage(page, base, await signedIn());
  return page;
}

const link = (page: Page, text: string) => page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: text }).click();
const shoppingAndBack = async (page: Page) => {
  await link(page, 'Shopping List');
  await page.getByRole('textbox', { name: 'Add an item' }).waitFor();
  await link(page, 'Library');
  await rows(page);
};

/** The import screen's look for the same link, then the review's look for the same words. Nothing is kept. */
async function screens(page: Page) {
  const known = madeUp(1);
  const importWith = async (text: string) => {
    await page.getByRole('link', { name: 'Import', exact: true }).first().click();
    await page.getByLabel('Paste a link, or the recipe’s text').fill(text);
    await page.getByRole('button', { name: 'Read recipe' }).click();
  };
  await importWith(known.source);
  await page.getByRole('button', { name: 'Read the link again anyway' }).waitFor();
  await link(page, 'Library');
  await rows(page);
  await importWith(`${known.title}\nIngredients\n${known.ingredients}\nMethod\n${known.steps}`);
  await page.getByRole('button', { name: 'Keep', exact: true }).click();
  await page.getByRole('button', { name: 'Keep this one too' }).waitFor();
  await page.getByRole('button', { name: 'Discard' }).click();
  await link(page, 'Library');
  await rows(page);
}

async function locked(page: Page, minutes: number) {
  const cdp = await page.context().newCDPSession(page);
  const visibility = (state: string) => page.evaluate(value => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => value });
    document.dispatchEvent(new Event('visibilitychange'));
  }, state);
  await visibility('hidden');
  await page.context().setOffline(true);
  await cdp.send('Page.setWebLifecycleState', { state: 'frozen' });
  await pause(minutes);
  await cdp.send('Page.setWebLifecycleState', { state: 'active' });
  await page.context().setOffline(false);
  await visibility('visible');
  await shoppingAndBack(page);
  await cdp.detach();
}

async function secondDevice(page: Page) {
  const token = async () => (await signedIn()).idToken;
  const extra = { ...madeUp(1), id: EXTRA, title: 'Extra recipe', createdAt: new Date().toISOString() };
  const shown = (title: string, there: boolean) => page.waitForFunction(({ title, there }) =>
    [...document.querySelectorAll('ul[aria-label="Recipes"] li')].some(row => row.textContent?.includes(title)) === there, { title, there });
  /** The list on screen follows by itself in the new code; the old one asks again when it is opened. */
  const look = async (title: string, there: boolean) => {
    await shoppingAndBack(page);
    await shown(title, there);
  };
  await commit([{ update: { name: name(EXTRA), fields: firestoreFields(extra) } }]);
  await look('Extra recipe', true);
  const changed = await call(`${HOST}/v1/${name(EXTRA)}?updateMask.fieldPaths=title&currentDocument.exists=true`, { method: 'PATCH', token: await token(), body: { fields: firestoreFields({ title: 'Extra recipe, changed' }) } });
  if (changed.status !== 200) throw new Error(`changing the extra recipe answered ${changed.status}`);
  await look('Extra recipe, changed', true);
  await commit([{ delete: name(EXTRA) }]);
  await look('Extra recipe', false);
}

await signedIn();
await spend(FILL);
// Set aside now, so that a run stopped at the cap can still take its recipes away.
await spend(FILL);
const browser = await chromium.launch({ channel: 'chromium' });
let failed = false;
try {
  await commit(Array.from({ length: COUNT }, (_, index) => ({ update: { name: name(id(index + 1)), fields: firestoreFields(madeUp(index + 1)) } })));
  await say(`filled ${COUNT}`);
  for (const run of runs) {
    const commitId = (await (await fetch(`${run.base}/api/health`)).json() as { commit?: string }).commit ?? 'unknown';
    const first = await browser.newContext();
    const second = await browser.newContext();
    let page!: Page;
    const actions: Record<(typeof STEPS)[number]['step'], () => Promise<void>> = {
      'first load': async () => {
        page = await device(first, run.base);
        await page.goto(`${run.base}/recipes`);
        await rows(page);
      },
      'reload after 1 minute': async () => { await page.reload(); await rows(page); },
      'list, import, review': () => screens(page),
      'reload after 35 minutes': async () => { await page.reload(); await rows(page); },
      'locked, reopened after 1 minute': () => locked(page, 1),
      'locked, reopened after 35 minutes': () => locked(page, 35),
      'a second device adds, edits and deletes one': () => secondDevice(page),
      'a second browser opens': async () => {
        const other = await device(second, run.base);
        await other.goto(`${run.base}/recipes`);
        await rows(other);
      },
    };
    const waits: Partial<Record<(typeof STEPS)[number]['step'], number>> = { 'reload after 1 minute': 1, 'reload after 35 minutes': 35 };
    for (const { step, reads } of STEPS) {
      await nextSlot();
      await pause(waits[step] ?? 0);
      await spend(reads);
      const from = new Date();
      await actions[step]();
      // What the step set going has time to be counted within its own minutes.
      await pause(1);
      slots.push({ run: run.label, commit: commitId, step, from: from.toISOString(), to: new Date().toISOString() });
      await say(`${from.toISOString()} ${run.label} ${step}: done`);
    }
    await first.close();
    await second.close();
  }
} catch (error) {
  failed = true;
  await say(`STOPPED: ${error instanceof Error ? error.message.split('\n')[0] : error}`);
} finally {
  await browser.close();
  await remove();
  await say(`removed the ${COUNT} made-up recipes`);
}

if (!EMULATED && slots.length) {
  await say('waiting 6 minutes for Google to count the last step');
  await pause(6);
  const points = await readsByMinute(project, new Date(slots[0].from), new Date());
  for (const slot of slots) {
    // A minute's point is stamped at its end.
    slot.reads = points.filter(point => point.end > new Date(slot.from) && point.end.getTime() <= new Date(slot.to).getTime() + MINUTE).reduce((sum, point) => sum + point.reads, 0);
  }
}
await writeFile(join(out, 'reads.json'), JSON.stringify(slots, null, 1));
await writeFile(join(out, 'reads.tsv'), [['run', 'commit', 'step', 'from', 'to', 'reads'], ...slots.map(slot => [slot.run, slot.commit, slot.step, slot.from, slot.to, slot.reads ?? 'not measured'])]
  .map(row => row.join('\t')).join('\n') + '\n');
for (const slot of slots) await say(`${slot.run.padEnd(6)} ${slot.step.padEnd(46)} ${slot.reads ?? 'not measured'}`);
if (failed) process.exitCode = 1;
