// The parts of `pnpm daily-check` that need no network: the links it reads, the exit code a
// run ends with, and the report.
import { rm, rmdir } from 'node:fs/promises';
import { dirname } from 'node:path';

import type { Journey, RunReport } from './live-check-plan.ts';

const SERIOUS_EATS = 'https://www.seriouseats.com/the-best-roast-potatoes-ever-recipe';

/**
 * The links whose site is known to turn Julia's server away, each with the words its recipe's
 * title must hold, all of them, so that another potato recipe does not pass. Julia gets such a page only from the Internet Archive, so it is skipped, not failed, when
 * the archive gives no copy. Every other link must be read.
 */
export const REFUSES_JULIA: ReadonlyMap<string, readonly string[]> = new Map([[SERIOUS_EATS, ['best', 'roast', 'potatoes', 'ever']]]);

// Sites that answer Julia herself, and the ones above.
export const LINKS: readonly string[] = [
  'https://www.recipetineats.com/chicken-fajitas/',
  'https://www.budgetbytes.com/creamy-tomato-and-spinach-pasta/',
  'https://www.bbcgoodfood.com/recipes/best-spaghetti-bolognese-recipe',
  'https://www.kingarthurbaking.com/recipes/banana-bread-recipe',
  'https://cooking.nytimes.com/recipes/1015819-chocolate-chip-cookies',
  'https://www.bonappetit.com/recipe/bas-best-chocolate-chip-cookies',
  SERIOUS_EATS,
];

export const EXIT = { passed: 0, failed: 1, couldNotRun: 2, notCleanedUp: 3, skipped: 4 } as const;
export type Exit = (typeof EXIT)[keyof typeof EXIT];

/** Whether `pnpm vercel-cap`'s exit code allows a run; otherwise what the run ends with. */
export function afterCap(code: number | null): { run: true } | { run: false; exit: Exit; why: string } {
  if (code === 0 || code === 3) return { run: true };
  if (code === 4) return { run: false, exit: EXIT.skipped, why: 'Skipped: Vercel’s daily deployment limit is nearly full. No link was checked.' };
  return { run: false, exit: EXIT.couldNotRun, why: 'Could not run: the Vercel deployment count could not be read. No link was checked.' };
}

const firstLine = (text: string) => text.split('\n')[0];

/** Whether there is no page at `url`. A site that answers 403 is not counted as dead. */
export async function isDead(url: string, fetchImpl: typeof fetch = fetch): Promise<boolean> {
  try {
    const response = await fetchImpl(url, { signal: AbortSignal.timeout(30_000) });
    await response.body?.cancel();
    return response.status === 404 || response.status === 410;
  } catch {
    return false;
  }
}

// The archive's side of a refusal: no copy of the page, or one it did not hand over. Of its
// answers to a listed copy, only those that decline it count: a 400 or the like says Julia asked
// wrongly, and that is a failure.
const NO_USABLE_COPY: readonly [RegExp, string][] = [
  [/^no-copy$/, 'has no saved copy of this page'],
  [/^index-(no-answer|refused-(429|5\d\d))$/, 'did not answer'],
  [/^copy-(no-answer|refused-(403|404|410|429|451|5\d\d))$/, 'lists a copy but did not serve it'],
];

// What went wrong between Julia and the archive, for a failed link's `why`.
const ARCHIVE_FAULTS: readonly [RegExp, string][] = [
  [/^index-garbled$/, 'Julia could not make sense of the Internet Archive’s list of copies'],
  [/^index-error$/, 'the Internet Archive answered with an error, twice'],
  [/^index-other-page$/, 'the Internet Archive listed a copy of a different page'],
  [/^(index|copy)-unreadable$/, 'the Internet Archive’s answer broke off and could not be read'],
  [/^(index|copy)-refused-\d+$/, 'the Internet Archive refused what Julia asked for'],
  [/^other-page$/, 'the Internet Archive served a different page'],
  [/^no-recipe$/, 'Julia could not read a recipe in the Internet Archive’s copy'],
];

/**
 * What the archive's answer makes of a failed journey, in plain words: `skip` when it is not
 * Julia's failure, `why` when it is. Null when the failure is something else. Only for a link that
 * refuses her, when the screen named the site and the server gave the archive's reason.
 */
function archiveSaid({ link, failure, answer }: Journey): { skip: string } | { why: string } | null {
  if (!REFUSES_JULIA.has(link) || answer?.status !== 'blocked') return null;
  const site = new URL(link).hostname.replace(/^www\./, '');
  const archive = /^site=\S+ archive=(\S+)$/.exec(answer.tried ?? '')?.[1];
  if (!archive || !failure?.includes(`${site} blocks links.`)) return null;
  const none = NO_USABLE_COPY.find(([found]) => found.test(archive))?.[1];
  if (none) return { skip: `${site} refused Julia and the Internet Archive ${none} (${answer.tried})` };
  const fault = ARCHIVE_FAULTS.find(([found]) => found.test(archive))?.[1];
  return fault ? { why: `${fault} (${answer.tried})` } : null;
}

/** A journey that finished with another recipe than the link's is a failure too. */
function judged(journey: Journey): Journey {
  const words = REFUSES_JULIA.get(journey.link);
  const title = journey.title ?? '';
  if (journey.failure !== null || !words || words.every(word => new RegExp(`\\b${word}\\b`, 'i').test(title))) return journey;
  return { ...journey, failure: `wrong recipe: Julia read "${title}"` };
}

/** `run` is null when live-check ended without writing what happened. */
export function summarize(links: readonly string[], run: RunReport | null, dead: ReadonlySet<string> = new Set()): { lines: string[]; exit: Exit; discard: string[] } {
  if (!run) {
    return {
      lines: ['Could not run: live-check ended without a report; its output above says why.', 'If it was killed, run: pnpm live-check --cleanup'],
      exit: EXIT.notCleanedUp,
      discard: [],
    };
  }
  const lines: string[] = [];
  // The screenshots of links that passed every check, and those of them a run-wide check keeps.
  const passed: string[] = [];
  let failed = 0;
  let unchecked = 0;
  let skips = 0;
  for (const url of links) {
    const found = run.journeys.find(one => one.link === url);
    const journey = found && judged(found);
    const archive = journey && archiveSaid(journey);
    if (journey?.failure != null && dead.has(url)) {
      unchecked += 1;
      lines.push(`LINK DEAD  ${url}`, '        link is dead, replace it in scripts/daily-check-plan.ts (inconclusive, not a failure of Julia)');
    } else if (!journey) {
      unchecked += 1;
      lines.push(`NOT CHECKED  ${url}`);
    } else if (archive && 'skip' in archive) {
      skips += 1;
      lines.push(`SKIPPED  ${url}`, `        ${archive.skip}`, '        Its import was not checked. A person brings it in with the Send to Julia button.');
    } else if (journey.failure !== null) {
      failed += 1;
      lines.push(`FAILED  ${url}`, `        why: ${archive ? archive.why : firstLine(journey.failure)}`, `        screenshots: ${journey.shots}`);
    } else {
      passed.push(journey.shots);
      lines.push(`PASSED  ${url}`, ...(journey.from ? [`        ${journey.from}`] : []));
    }
  }
  lines.push('', `${links.length - failed - unchecked - skips} of ${links.length} links passed, ${failed} failed, ${unchecked} not checked${skips ? `, ${skips} skipped` : ''}.`);
  if (run.failure) lines.push(`The run did not finish: ${firstLine(run.failure)}`);
  if (run.production === 'errors') lines.push('Production logged an error during the run: pnpm observe --since 1h --fail-on-errors');
  if (run.production === 'unchecked' && !run.failure) lines.push('Production’s errors could not be checked.');
  if (run.cleanup.length) lines.push('Cleanup is NOT complete, run: pnpm live-check --cleanup', ...run.cleanup.map(problem => `  ${problem}`));

  const exit = run.cleanup.length ? EXIT.notCleanedUp
    : failed || run.production === 'errors' ? EXIT.failed
      : run.failure || unchecked || run.production === 'unchecked' ? EXIT.couldNotRun
        : EXIT.passed;
  // Production's log is read for the whole run, so an error there may be any link's.
  const quiet = run.production === 'quiet';
  if (!quiet && passed.length) lines.push(`screenshots kept: ${[...new Set(passed.map(shots => dirname(shots)))].join(', ')}`);
  return { lines, exit, discard: quiet ? passed : [] };
}

/** Judges the run, and only then deletes the screenshots no failed check needs. */
export async function settle(links: readonly string[], run: RunReport | null, dead: ReadonlySet<string> = new Set()): Promise<{ lines: string[]; exit: Exit }> {
  const { lines, exit, discard } = summarize(links, run, dead);
  for (const shots of discard) await rm(shots, { recursive: true, force: true });
  // The run's own folder goes too once it is empty.
  const first = run?.journeys[0];
  if (first) await rmdir(dirname(first.shots)).catch(() => {});
  return { lines, exit };
}
