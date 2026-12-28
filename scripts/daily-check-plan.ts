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
  { url: 'https://cooking.nytimes.com/recipes/1015819-chocolate-chip-cookies', refusesJulia: true },
  { url: 'https://www.bonappetit.com/recipe/bas-best-chocolate-chip-cookies', refusesJulia: false },
];

export const EXIT = { passed: 0, failed: 1, couldNotRun: 2, notCleanedUp: 3, skipped: 4 } as const;
export type Exit = (typeof EXIT)[keyof typeof EXIT];

/** Whether `pnpm vercel-cap`'s exit code allows a run; otherwise what the run ends with. */
export function afterCap(code: number | null): { run: true } | { run: false; exit: Exit; why: string } {
  if (code === 0 || code === 3) return { run: true };
  if (code === 4) return { run: false, exit: EXIT.skipped, why: 'Skipped: Vercel’s daily deployment limit is nearly full. No link was driven.' };
  return { run: false, exit: EXIT.couldNotRun, why: 'Could not run: the Vercel deployment count could not be read. No link was driven.' };
}

/** A link whose page is gone, and what said so. */
export type Dead = { url: string; why: string };

/**
 * Whether an import's answer says the page itself is gone. A saved copy may still give the recipe
 * of a removed page, so the reader's "not found" counts whatever came of the import.
 */
export const isGone = ({ status, tried }: { status: string; tried?: string }) =>
  status === 'not-found' || /\breader=page-4(?:04|10)\b/.test(tried ?? '');

export const KEY_REFUSED = 'The reader service refused Julia’s key (out of credit, or a wrong key), so sites that refuse Julia may not import. Add credit at jina.ai or replace JINA_API_KEY.';

/** Live is a page that answered now. A saved copy, or no answer, says nothing about the page. */
export function judge(result: { status: string; via?: string; tried?: string }): 'live' | 'dead' | 'unverified' {
  if (isGone(result)) return 'dead';
  return result.status === 'recipe' && result.via !== 'archive' ? 'live' : 'unverified';
}

/** What `--links-only` ends with. */
export const linksExit = ({ dead, unverified, keyRefused }: { dead: number; unverified: number; keyRefused: boolean }): Exit =>
  dead || keyRefused ? EXIT.failed : unverified ? EXIT.couldNotRun : EXIT.passed;

const firstLine = (text: string) => text.split('\n')[0];

const deadLines = (note: string, { url, why }: Dead) =>
  [`FAILED  ${url}${note}`, `        why: DEAD LINK, the page is not found (${why}). Put a live recipe link in scripts/daily-check-plan.ts.`];

/** What asking the links found wrong, for a run that goes no further: the lines, and the exit it ends with. */
export function foundBefore(dead: readonly Dead[], keyRefused: boolean, otherwise: Exit): { lines: string[]; exit: Exit } {
  const lines = [...dead.flatMap(one => deadLines('', one)), ...(keyRefused ? [KEY_REFUSED] : [])];
  return { lines, exit: lines.length ? EXIT.failed : otherwise };
}

/** `run` is null when live-check ended without writing what happened. */
export function summarize(links: readonly Link[], run: RunReport | null, dead: readonly Dead[] = [], keyRefused = false): { lines: string[]; exit: Exit } {
  if (!run) {
    return {
      // Something may be left behind, which matters more than what was found before the run.
      lines: ['Could not run: live-check ended without a report; its output above says why.', 'If it was killed, run: pnpm live-check --cleanup', ...foundBefore(dead, keyRefused, EXIT.notCleanedUp).lines],
      exit: EXIT.notCleanedUp,
    };
  }
  const lines: string[] = [];
  let failed = 0;
  let unchecked = 0;
  for (const { url, refusesJulia } of links) {
    const journey = run.journeys.find(one => one.link === url);
    const note = refusesJulia ? ' (a site that refuses Julia)' : '';
    const gone = dead.find(one => one.url === url);
    if (gone) {
      failed += 1;
      lines.push(...deadLines(note, gone));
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

  if (keyRefused) lines.push(KEY_REFUSED);

  const exit = run.cleanup.length ? EXIT.notCleanedUp
    : failed || keyRefused || run.production === 'errors' ? EXIT.failed
      : run.failure || unchecked || run.production === 'unchecked' ? EXIT.couldNotRun
        : EXIT.passed;
  return { lines, exit };
}
