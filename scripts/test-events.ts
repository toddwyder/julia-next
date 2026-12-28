// Which rows of production's dataset are tests, so that `pnpm observe` and `pnpm triage` leave them
// out. Events carry `test` when a server other than production sent them (lib/test-events.ts).

type Row = { _time?: unknown; event?: unknown; action?: unknown; test?: unknown };

/**
 * Two proof runs of the browser button wrote these before events carried the tag, from a local
 * server holding production's token. Axiom keeps what it was sent, so each row is named here by
 * its time, event and action. Nothing else around them is left out.
 */
export const UNTAGGED_TEST_ROWS: [at: string, event: string, action: string][] = [
  ['2026-12-28T03:32:12.721Z', 'julia-next.recipes', 'sign-in'],
  ['2026-12-28T03:32:14.652Z', 'julia-next.recipe-import', ''],
  ['2026-12-28T03:32:14.690Z', 'julia-next.recipes', 'clip'],
  ['2026-12-28T03:32:24.206Z', 'julia-next.recipes', 'clip'],
  ['2026-12-28T03:36:43.021Z', 'julia-next.recipes', 'sign-in'],
  ['2026-12-28T03:36:45.045Z', 'julia-next.recipe-import', ''],
  ['2026-12-28T03:36:45.085Z', 'julia-next.recipes', 'clip'],
  ['2026-12-28T03:36:54.795Z', 'julia-next.recipes', 'clip'],
];

// A row without the field reads as null there, not as "", so an absent action is asked for by name.
const actionIs = (action: string) => (action ? `column_ifexists("action", "") == "${action}"` : 'isempty(column_ifexists("action", ""))');

// Each way of being a test, said once for the query and once for a row, side by side.
const WAYS: { apl: string; is: (row: Row) => boolean }[] = [
  { apl: 'isnotempty(column_ifexists("test", ""))', is: row => Boolean(row.test) },
  ...UNTAGGED_TEST_ROWS.map(([at, event, action]) => ({
    apl: `(_time == datetime(${at}) and event == "${event}" and ${actionIs(action)})`,
    is: (row: Row) => Date.parse(String(row._time)) === Date.parse(at) && row.event === event && (row.action ?? '') === action,
  })),
];

export const isTestRow = (row: Row) => WAYS.some(way => way.is(row));

/**
 * The APL steps that drop test rows. They go right after the dataset. Which rows are tests is
 * worked out as a column first, because Axiom refuses a `where` that negates a time.
 */
export const REAL_ONLY = `| extend is_test = ${WAYS.map(way => way.apl).join(' or ')} | where not(is_test)`;
