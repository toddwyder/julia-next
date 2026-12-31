// The failures `pnpm triage` hands to nobody, and why. This file is the whole list: a failure
// that is not here counts. A failed save or a fault in the recipe reader is also sent to Sentry;
// triage-plan.ts leaves it to Sentry only when the event is really there.
//
// A browser report with a bad or expired sign-in token is turned away with a 401 by
// app/api/recipe-events and leaves no Sentry issue and no Axiom event, so it needs no entry
// (lib/recipe-events-route.test.ts holds the route to that).
//
// A failed `pnpm -s backup` logs nowhere triage reads. The morning check reads its exit code, and
// none but 0 is handled (scripts/backup.ts lists them).

export type Handled = { reason: string } & (
  /** An Axiom event, as the server logs it. */
  | { event: string; outcome: string; action?: string }
  /** A Sentry issue title. */
  | { title: RegExp }
);

const SITE = 'julia-next.recipe-import';
const READING = 'julia-next.recipe-reading';
const REPORTS = 'julia-next.recipes';

export const HANDLED: Handled[] = [
  { event: SITE, outcome: 'blocked', reason: 'The recipe site blocks Julia and no other source had the recipe; the screen says so.' },
  { event: SITE, outcome: 'timeout', reason: 'The recipe site took too long.' },
  { event: SITE, outcome: 'unreachable', reason: 'The recipe site did not answer.' },
  { event: SITE, outcome: 'not-found', reason: 'The pasted address has no page.' },
  { event: SITE, outcome: 'not-a-page', reason: 'The pasted address is not a web page.' },
  { event: SITE, outcome: 'no-recipe', reason: 'The page publishes no recipe data.' },
  { event: SITE, outcome: 'bad-address', reason: 'The pasted address is refused on purpose.' },
  { event: READING, outcome: 'timeout', reason: 'The AI took too long; the screen offers another try.' },
  { event: READING, outcome: 'busy', reason: 'The AI said it is busy, after retries.' },
  { event: READING, outcome: 'cancelled', reason: 'The person left before the AI answered.' },
  { event: READING, outcome: 'daily-limit', reason: 'The day’s reading limit is reached; the screen says so.' },
  { event: READING, action: 'count', outcome: 'uncounted', reason: 'The day’s count could not be kept, so the recipe was read without it.' },
  { event: READING, action: 'refused', outcome: 'turned-away', reason: 'A reading was asked for that Julia refuses (not signed in, not the household, too much text, or one already running).' },
  { event: REPORTS, action: 'sign-in', outcome: 'turned-away', reason: 'Someone outside the household signed in and was turned away.' },
  { event: REPORTS, action: 'import', outcome: 'turned-away', reason: 'A link gave no recipe and the screen said why, or there was no connection and the report was held until it came back.' },
  { event: REPORTS, action: 'save', outcome: 'turned-away', reason: 'Save was pressed on an edit with no connection; the report was held until it came back.' },
  { event: REPORTS, action: 'clip', outcome: 'turned-away', reason: 'The browser button’s page or link gave no recipe, or the button was not this browser’s; the screen says so.' },
  { event: REPORTS, action: 'share', outcome: 'turned-away', reason: 'What was shared had no link or gave no recipe, or there was no connection; the screen says so.' },
  { title: /julia-next: recipe load failed \(dropped\)$/, reason: 'The phone lost its connection to the recipe list for over a minute; the list stayed on screen and caught up. A used-up day of free reads looks the same here: `pnpm observe` shows the reads, and keep-sync’s own failures still reach a builder.' },
  { title: /julia-next: controlled application error proof/, reason: 'Thrown on purpose by app/api/observability-proof.' },
];
