// The parts of `pnpm daily-check` that need no network: the links it reads, the exit code a
// run ends with, and the report.
import type { RunReport } from './live-check-plan.ts';

// Sites that answer Julia herself, and one that does not: Serious Eats turns her server away, so its
// link passes only while the Internet Archive serves a saved copy.
export const LINKS: readonly string[] = [
  'https://www.recipetineats.com/chicken-fajitas/',
  'https://www.budgetbytes.com/creamy-tomato-and-spinach-pasta/',
  'https://www.bbcgoodfood.com/recipes/best-spaghetti-bolognese-recipe',
  'https://www.kingarthurbaking.com/recipes/banana-bread-recipe',
  'https://cooking.nytimes.com/recipes/1015819-chocolate-chip-cookies',
  'https://www.bonappetit.com/recipe/bas-best-chocolate-chip-cookies',
  'https://www.seriouseats.com/the-best-roast-potatoes-ever-recipe',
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
  for (const url of links) {
    const journey = run.journeys.find(one => one.link === url);
    if (journey?.failure != null && dead.has(url)) {
      unchecked += 1;
      lines.push(`LINK DEAD  ${url}`, '        link is dead, replace it in scripts/daily-check-plan.ts (inconclusive, not a failure of Julia)');
    } else if (!journey) {
      unchecked += 1;
      lines.push(`NOT CHECKED  ${url}`);
    } else if (journey.failure !== null) {
      failed += 1;
      lines.push(`FAILED  ${url}`, `        why: ${firstLine(journey.failure)}`, `        screenshots: ${journey.shots}`);
    } else {
      lines.push(`PASSED  ${url}`, ...(journey.from ? [`        ${journey.from}`] : []));
    }
  }
  lines.push('', `${links.length - failed - unchecked} of ${links.length} links passed, ${failed} failed, ${unchecked} not checked.`);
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
