// The parts of `pnpm daily-check` that need no network: the links it reads, the exit code a
// run ends with, and the report.
import type { RunReport } from './live-check-plan.ts';

export type Link = { url: string; refusesJulia: boolean };

// A site that refuses Julia is read through the other sources in `lib/other-sources.ts`.
export const LINKS: readonly Link[] = [
  { url: 'https://www.recipetineats.com/chicken-fajitas/', refusesJulia: false },
  { url: 'https://www.budgetbytes.com/creamy-tomato-and-spinach-pasta/', refusesJulia: false },
  { url: 'https://www.bbcgoodfood.com/recipes/best-spaghetti-bolognese-recipe', refusesJulia: false },
  { url: 'https://www.kingarthurbaking.com/recipes/banana-bread-recipe', refusesJulia: false },
  { url: 'https://www.allrecipes.com/recipe/10813/best-chocolate-chip-cookies/', refusesJulia: true },
  { url: 'https://www.seriouseats.com/the-food-lab-best-chocolate-chip-cookie-recipe', refusesJulia: true },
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

/**
 * Whether there is no page at `url`. A site that refuses robots answers 403 for a page that is
 * not there too, so the reader service is asked what the site told it.
 */
export async function isDead(url: string, readerKey: string | null, fetchImpl: typeof fetch = fetch): Promise<boolean> {
  const gone = (status: number) => status === 404 || status === 410;
  try {
    const direct = await fetchImpl(url, { signal: AbortSignal.timeout(30_000) });
    await direct.body?.cancel();
    if (direct.ok) return false;
    if (gone(direct.status)) return true;
    if (!readerKey) return false;
    const read = await fetchImpl(`https://r.jina.ai/${url}`, { headers: { Authorization: `Bearer ${readerKey}` }, signal: AbortSignal.timeout(60_000) });
    return /^Warning: Target URL returned error (404|410)\b/m.test(await read.text());
  } catch {
    return false;
  }
}

/** `run` is null when live-check ended without writing what happened. */
export function summarize(links: readonly Link[], run: RunReport | null, dead: ReadonlySet<string> = new Set()): { lines: string[]; exit: Exit } {
  if (!run) {
    return {
      lines: ['Could not run: live-check ended without a report; its output above says why.', 'If it was killed, run: pnpm live-check --cleanup'],
      exit: EXIT.notCleanedUp,
    };
  }
  const lines: string[] = [];
  let failed = 0;
  let unchecked = 0;
  for (const { url, refusesJulia } of links) {
    const journey = run.journeys.find(one => one.link === url);
    const note = refusesJulia ? ' (a site that refuses Julia)' : '';
    if (journey?.failure != null && dead.has(url)) {
      unchecked += 1;
      lines.push(`LINK DEAD  ${url}${note}`, '        link is dead, replace it in scripts/daily-check-plan.ts (inconclusive, not a failure of Julia)');
    } else if (!journey) {
      unchecked += 1;
      lines.push(`NOT CHECKED  ${url}${note}`);
    } else if (journey.failure !== null) {
      failed += 1;
      lines.push(`FAILED  ${url}${note}`, `        why: ${firstLine(journey.failure)}`, `        screenshots: ${journey.shots}`);
    } else {
      lines.push(`PASSED  ${url}${note}`, ...(journey.from ? [`        ${journey.from}`] : []));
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
