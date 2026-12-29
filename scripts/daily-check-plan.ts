// The parts of `pnpm daily-check` that need no network: the links it reads, the exit code a
// run ends with, and the report.
import type { Journey, RunReport } from './live-check-plan.ts';

const SERIOUS_EATS = 'https://www.seriouseats.com/the-best-roast-potatoes-ever-recipe';

/**
 * The links whose site is known to turn Julia's server away, each with what its recipe's title
 * holds. Julia gets such a page only from the Internet Archive, so it is skipped, not failed, when
 * the archive gives no copy. Every other link must be read.
 */
export const REFUSES_JULIA: ReadonlyMap<string, RegExp> = new Map([[SERIOUS_EATS, /potato/i]]);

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

// The archive's side of a refusal: no copy of the page, or one it did not hand over. A refused
// search (400, 404) or a copy Julia could not read may be Julia's own fault, so neither is here.
const NO_USABLE_COPY: readonly [RegExp, string][] = [
  [/^no-copy$/, 'has no saved copy of this page'],
  [/^index-(no-answer|refused-(429|5\d\d))$/, 'did not answer'],
  [/^copy-(no-answer|refused-\d{3})$/, 'lists a copy but did not serve it'],
];

/**
 * Why a failed journey is not Julia's failure, in plain words, or null when it is. Only for a
 * link that refuses her, when the screen named the site and the server gave the archive's reason.
 */
function skipped({ link, failure, answer }: Journey): string | null {
  if (!REFUSES_JULIA.has(link) || answer?.status !== 'blocked') return null;
  const site = new URL(link).hostname.replace(/^www\./, '');
  const archive = /^site=\S+ archive=(\S+)$/.exec(answer.tried ?? '')?.[1];
  const says = archive && NO_USABLE_COPY.find(([found]) => found.test(archive))?.[1];
  if (!says || !failure?.includes(`${site} blocks links.`)) return null;
  return `${site} refused Julia and the Internet Archive ${says} (${answer.tried})`;
}

/** A journey that finished with another recipe than the link's is a failure too. */
function judged(journey: Journey): Journey {
  const expected = REFUSES_JULIA.get(journey.link);
  if (journey.failure !== null || !expected || expected.test(journey.title ?? '')) return journey;
  return { ...journey, failure: `wrong recipe: Julia read "${journey.title ?? ''}"` };
}

/** `run` is null when live-check ended without writing what happened. */
export function summarize(links: readonly string[], run: RunReport | null, dead: ReadonlySet<string> = new Set()): { lines: string[]; exit: Exit } {
  if (!run) {
    return {
      lines: ['Could not run: live-check ended without a report; its output above says why.', 'If it was killed, run: pnpm live-check --cleanup'],
      exit: EXIT.notCleanedUp,
    };
  }
  const lines: string[] = [];
  let failed = 0;
  let unchecked = 0;
  let skips = 0;
  for (const url of links) {
    const found = run.journeys.find(one => one.link === url);
    const journey = found && judged(found);
    const skip = journey && skipped(journey);
    if (journey?.failure != null && dead.has(url)) {
      unchecked += 1;
      lines.push(`LINK DEAD  ${url}`, '        link is dead, replace it in scripts/daily-check-plan.ts (inconclusive, not a failure of Julia)');
    } else if (!journey) {
      unchecked += 1;
      lines.push(`NOT CHECKED  ${url}`);
    } else if (skip) {
      skips += 1;
      lines.push(`SKIPPED  ${url}`, `        ${skip}`, '        Its import was not checked. A person brings it in with the Send to Julia button.');
    } else if (journey.failure !== null) {
      failed += 1;
      lines.push(`FAILED  ${url}`, `        why: ${firstLine(journey.failure)}`, `        screenshots: ${journey.shots}`);
    } else {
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
  return { lines, exit };
}
