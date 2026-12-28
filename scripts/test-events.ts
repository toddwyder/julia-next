// Which rows of production's dataset are tests, so that `pnpm observe` and `pnpm triage` leave them
// out. Events carry `test` when a server other than production sent them (lib/test-events.ts).

/**
 * Two proof runs of the browser button wrote these before events carried the tag, from a local
 * server holding production's token. Axiom keeps what it was sent, so they are named here: a
 * sign-in, a recipe-import and two clip rows each.
 */
export const UNTAGGED_TEST_RUNS = [
  ['2026-12-28T03:32:12Z', '2026-12-28T03:32:25Z'],
  ['2026-12-28T03:36:40Z', '2026-12-28T03:36:55Z'],
];

const untagged = UNTAGGED_TEST_RUNS.map(([from, to]) => `_time between (datetime(${from}) .. datetime(${to}))`).join(' or ');

/** The APL step that drops test rows. It goes right after the dataset. */
export const REAL_ONLY = `| where isempty(column_ifexists("test", "")) and not(event in ("julia-next.recipes", "julia-next.recipe-import") and (${untagged}))`;
