// A card's real case, as steps a browser takes. The builder runs the same steps twice:
//   pnpm live-check --card JUL-n --before       on the live site before the work: it must show the fault
//                                               (for a new feature, fail to do it)
//   pnpm live-check --card JUL-n --from HEAD    on your change, real recipes read by the real AI: it must pass
// After the merge somebody who did not build it writes steps of their own, cases chosen to prove each
// sentence of the done list wrong, in a julia-* folder in /tmp:
//   pnpm live-check --card JUL-n --check <steps file>
// and posts what it prints as the card's "## Check plan", with their own name (scripts/done-plan.ts).
// There `see(sentence, ok, tried, seen)` says what was tried and what was seen.
// `--after` runs the builder's steps on the live site, for a card started before this rule.
//
// The steps are scripts/card-runs/JUL-n/steps.ts, written before the work from the card's done list:
//
//   import type { Steps } from '../../card-run.ts';
//   export default (async ({ page, keep, see }) => {
//     await keep('https://the.recipe/the-card-is-about');   // for a fault, the one Todd had open
//     await see(1, await page.getByText('about 125 g').isVisible());   // sentence 1 of the done list
//   }) satisfies Steps;
//
// The case is a real recipe: a run that opens a practice recipe (smoke's seeds, a demo one) is refused.
// Each `see` is about one sentence of the done list, by its number, and saves a picture. A thing not on
// the screen is `see(number, false)`, never a thrown error: a run that throws could not be made and counts for nothing.
// The steps run signed in as the test household on the live site, which every run shares and never
// empties, and in an empty practice library on the change.
//
// A recipe an earlier run left in the test household under the title being kept is deleted and the new
// one kept (`keepReviewed`).
//
// The first two runs are saved beside the steps; commit them, the pull request check requires them
// (scripts/card-run-plan.ts). A card closes only when the run before the work failed
// (`scripts/close-card.ts` has the one exception); when the fault stays hidden before the work, ask the supervisor and save their answer: pnpm live-check --card JUL-n --before --answered "<their words>".
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Browser, BrowserContext, Locator, Page } from 'playwright';

import { TEST_EMAIL } from '../lib/test-household.ts';
import { LIVE, outcomeOf, practicePages, recordFile, stepsFile, stepsHash, type RunKind, type RunRecord } from './card-run-plan.ts';

export type CardRun = {
  page: Page;
  base: string;
  /** Pastes a link or a recipe's text into Import, waits for the real AI's reading, presses Keep, and leaves the page on the recipe. */
  keep(linkOrText: string): Promise<void>;
  /** Whether the screen shows this sentence of the done list, with a picture. A check says what it tried and saw. */
  see(sentence: number | string, ok: boolean, tried?: string, seen?: string): Promise<void>;
  say(line: string): void;
};
export type Steps = (run: CardRun) => Promise<void>;

const alerts = async (page: Page) => (await page.getByRole('alert').allInnerTexts()).map(text => text.replace(/\s+/g, ' ').trim()).filter(Boolean).join(' / ');

// Signed in, the household's live connection never lets the network go idle.
const settle = (page: Page) => page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => {});

export async function pasteAndRead(page: Page, base: string, linkOrText: string): Promise<void> {
  await page.goto(`${base}/recipes/import`);
  // The box is emptied once the page has loaded, so a link typed before that is lost.
  await settle(page);
  await page.getByLabel('Paste a link, or the recipe’s text').fill(linkOrText);
  await page.getByRole('button', { name: 'Read recipe' }).click();
}

/** Waits for the review screen; throws what Julia said instead. */
export async function awaitReview(page: Page): Promise<void> {
  const reading = page.getByRole('heading', { name: 'How Julia read it' });
  // A recipe kept by an earlier run is read again, so that every run exercises the reading as it is now.
  const again = page.getByRole('button', { name: 'Read the link again anyway' });
  await reading.or(again).or(page.getByTestId('reading-problem')).or(page.locator('#import-problem')).first().waitFor({ timeout: 120_000 });
  if (await again.isVisible()) await again.click();
  await reading.or(page.getByTestId('reading-problem')).or(page.locator('#import-problem')).first().waitFor({ timeout: 120_000 });
  if (!await reading.isVisible()) throw new Error(`Julia did not read it: ${await alerts(page)}`);
}

const KEPT = /\/recipes\/(?!import)[^/]+$/;

/**
 * A run on the live site leaves its recipe in the test household, so the next run of the card is
 * told it has it already. Deletes that copy, in a tab of its own so that the review stays as it is.
 * Only for the test household, and only a copy under exactly the title being kept; says whether it did.
 */
async function deleteEarlierCopy(page: Page, alert: Locator): Promise<boolean> {
  const title = (await page.getByLabel('Title', { exact: true }).inputValue()).trim();
  const footer = new RegExp(`Signed in as ${TEST_EMAIL.replaceAll('.', '\\.')}\\.(?=\\s|$)`);
  if (!await page.getByText(footer).isVisible() || (await alert.locator('p').first().innerText()).trim() !== `You already have this: ${title}`) return false;
  const address = await alert.getByRole('link', { name: 'Open the recipe you have' }).getAttribute('href');
  const other = await page.context().newPage();
  try {
    await other.goto(new URL(address!, page.url()).href);
    const shown = other.getByTestId('recipe-title');
    await shown.waitFor();
    if ((await shown.textContent())!.trim() !== title) return false;
    await other.getByRole('button', { name: 'Delete', exact: true }).click();
    await other.getByRole('button', { name: 'Delete recipe' }).click();
    await other.waitForURL(/\/recipes$/);
    return true;
  } finally {
    await other.close();
  }
}

export async function keepReviewed(page: Page): Promise<void> {
  const keep = page.getByRole('button', { name: 'Keep', exact: true });
  await keep.click();
  const already = page.getByRole('alert').filter({ has: page.getByRole('button', { name: 'Keep this one too' }) });
  await Promise.race([page.waitForURL(KEPT, { timeout: 30_000 }), already.waitFor({ timeout: 30_000 })]).catch(() => {});
  if (await already.isVisible() && await deleteEarlierCopy(page, already)) await keep.click();
  await page.waitForURL(KEPT, { timeout: 30_000 })
    .catch(async () => { throw new Error(`Keep did not open the recipe: ${await alerts(page)}`); });
  await page.reload();
  await page.getByTestId('recipe-title').waitFor();
  await settle(page);
}

export const afterFile = (card: string) => join(homedir(), '.local/state/julia-proof', card, 'after.json');
const tilde = (path: string) => path.startsWith(`${homedir()}/`) ? `~${path.slice(homedir().length)}` : path;

export type Run = {
  card: string;
  run: RunKind;
  root: string;
  base: string;
  /** The commit of the app the run sees. */
  commit: string;
  answered?: string;
  /** A checker's own steps, in place of the card's. */
  file?: string;
  browser: Browser;
  /** Signs in, or lets a preview's reading through. */
  prepare(context: BrowserContext, page: Page): Promise<void>;
  say(line: string): void;
  /** Takes the secrets out of an error before it is saved. */
  redact(text: string): string;
};

/** Runs the card's steps, saves the record and returns it. */
export async function runCard({ card, run, root, base, commit, answered, file: own, browser, prepare, say, redact }: Run): Promise<RunRecord> {
  const source = resolve(root, own ?? stepsFile(card));
  if (!existsSync(source)) throw new Error(`Write the steps first: ${own ?? stepsFile(card)} (scripts/card-run.ts says how)`);
  const text = await readFile(source, 'utf8');
  const steps: Steps = (await import(pathToFileURL(source).href)).default;
  const folder = join(homedir(), '.local/state/julia-proof', card, `${run}-${new Date().toISOString().replace(/[:.]/g, '-')}`);
  await mkdir(folder, { recursive: true, mode: 0o700 });
  const seen: RunRecord['seen'] = [];
  const cases: string[] = [];
  // One case to a line, and "|" parts its fields.
  const flat = (words: string) => words.replace(/[|\s]+/g, ' ').trim();
  const context = await browser.newContext({ viewport: { width: 1000, height: 900 } });
  const page = await context.newPage();
  const pages = new Set<string>();
  // Also the app's own page changes, which load nothing.
  page.on('framenavigated', frame => { if (frame === page.mainFrame()) pages.add(frame.url()); });
  const shoot = async (name: string) => {
    const path = join(folder, `${name}.png`);
    await page.screenshot({ path, fullPage: true });
    say(`  screenshot ${path}`);
    return tilde(path);
  };
  let failure: string | null = null;
  try {
    await prepare(context, page);
    await steps({
      page, base, say,
      async keep(linkOrText) {
        await pasteAndRead(page, base, linkOrText);
        await awaitReview(page);
        await keepReviewed(page);
      },
      async see(sentence, ok, tried, saw) {
        const line = String(sentence);
        if (run === 'check' && !(tried?.trim() && saw?.trim())) throw new Error('A check says what it tried and what it saw: see(sentence, ok, tried, seen)');
        seen.push({ line, ok, picture: await shoot(String(seen.length + 1).padStart(2, '0')) });
        if (run === 'check') cases.push(`${line} | ${ok ? 'held' : 'broke'} | ${flat(tried!)} | ${flat(saw!)} | ${seen.at(-1)!.picture} | ${commit.slice(0, 8)}`);
        say(`  ${ok ? 'SEEN    ' : 'NOT SEEN'} ${line}  (${page.url()} ${commit.slice(0, 8)})`);
      },
    });
  } catch (error) {
    failure = redact(error instanceof Error ? error.message.split('\n')[0] : String(error));
    say(`  COULD NOT RUN: ${failure}`);
    await shoot('failure').catch(() => {});
  } finally {
    await context.close().catch(() => {});
  }
  const record: RunRecord = {
    card, run, site: run === 'branch' ? base : LIVE, commit, at: new Date().toISOString(), steps: stepsHash(text),
    outcome: outcomeOf(seen, failure), seen, failure: failure ?? (seen.length ? null : 'the steps saw nothing'),
    pages: [...pages],
    ...(answered ? { answered } : {}),
  };
  const file = run === 'check' ? join(folder, 'check.md') : run === 'after' ? afterFile(card) : resolve(root, recordFile(card, run));
  await mkdir(dirname(file), { recursive: true });
  const plan = ['## Check plan', 'Checked by <your name>, who did not build it.', ...cases].join('\n');
  await writeFile(file, run === 'check' ? `${plan}\n` : `${JSON.stringify(record, null, 2)}\n`);
  say(`\n${card} ${run} run ${record.outcome.toUpperCase()}, saved in ${file}`);
  if (run === 'check') say(`\n${plan}`);
  const practice = practicePages(record.pages);
  if (practice.length) say(`REFUSED: it ran on a practice recipe (${practice.join(', ')}). Use real recipes.`);
  if (run === 'before' && record.outcome === 'passed') say('The fault stayed hidden, so its cause is unknown. Ask the supervisor before you fix anything; scripts/close-card.ts says when such a card can close.');
  return record;
}

/** Whether a run did what its place in the work asks of it. A check that found a broken case did its job. */
export const usable = (record: RunRecord) => !practicePages(record.pages).length && (record.run === 'before'
  ? record.outcome === 'failed' || (record.outcome === 'passed' && !!record.answered)
  : record.run === 'check' ? record.outcome !== 'broke' : record.outcome === 'passed');
