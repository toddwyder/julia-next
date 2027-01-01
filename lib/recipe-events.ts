import { browserMark } from './automated-browser.ts';
import { captureApplicationError, sendAxiomEvent } from './delivery-events.ts';
import { parseTiming, TIMING_FIELDS, type TimingHalf } from './shopping/timing-report.ts';
import { testTag } from './test-events.ts';

/** `page`, `jsonld` and `found` say what a press of the browser button brought. */
export type RecipeEvent = { action: string; outcome: 'ok' | 'turned-away' | 'failed'; code?: string; count?: number; page?: number; jsonld?: number; found?: 'yes' | 'no'; timing?: TimingHalf[] };
// The delivery helpers are JavaScript; a test hands them its own env, fetch and Sentry.
type Options = any;

// What the browser may report about sign-in, saving, importing, the browser button, the Share menu, the move, the
// shopping list, voice adding, holding the screen awake, cook mode's voice control, reading recipes
// out of the library, the AI's reading, a screen that crashed and a failed disk clean on the server. Nothing else is accepted, so no
// recipe text, item name or email address can reach Sentry or Axiom.
const ACTIONS = new Set(['sign-in', 'sign-out', 'save', 'delete', 'import', 'move', 'clip', 'share',
  'shopping-add', 'shopping-tick', 'shopping-undo', 'shopping-clear', 'shopping-edit', 'shopping-remove', 'shopping-sync', 'shopping-offline', 'shopping-staples', 'shopping-aisle', 'shopping-aisle-order', 'shopping-slow', 'shopping-guard', 'shopping-timing', 'keep-sync', 'keep-import', 'wake-lock', 'voice', 'load', 'reading', 'screen', 'clean-server']);
const OUTCOMES = new Set(['ok', 'turned-away', 'failed']);

export function parseRecipeEvent(body: unknown): RecipeEvent | null {
  if (!body || typeof body !== 'object') return null;
  const { action, outcome, code, count, page, jsonld, found } = body as Record<string, unknown>;
  if (typeof action !== 'string' || typeof outcome !== 'string' || !ACTIONS.has(action) || !OUTCOMES.has(outcome)) return null;
  if (code !== undefined && !(typeof code === 'string' && /^[a-z][a-z/-]{0,59}$/.test(code))) return null;
  if (count !== undefined && !(typeof count === 'number' && Number.isInteger(count) && count >= 0 && count <= 100000)) return null;
  const size = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 100_000_000;
  if ((page !== undefined && !size(page)) || (jsonld !== undefined && !size(jsonld)) || (found !== undefined && found !== 'yes' && found !== 'no')) return null;
  // The timing's report carries its halves; a failure of the timing is an ordinary one.
  const timing = action === 'shopping-timing' && outcome === 'ok' ? parseTiming((body as Record<string, unknown>).timing) : undefined;
  if (timing === null) return null;
  return {
    ...(timing ? { timing } : {}),
    action, outcome: outcome as RecipeEvent['outcome'], ...(code === undefined ? {} : { code }), ...(count === undefined ? {} : { count }),
    ...(size(page) ? { page } : {}), ...(size(jsonld) ? { jsonld } : {}), ...(found === 'yes' || found === 'no' ? { found } : {}),
  };
}

/**
 * Every event goes to Axiom; a failure also goes to Sentry, as one issue for each action and
 * reason. A headless browser's refused wake lock is marked as a test and goes to Axiom alone.
 */
export async function recordRecipeEvent(event: RecipeEvent, options?: Options) {
  const env = options?.env ?? process.env;
  const mark = browserMark(options?.userAgent);
  // A headless browser refuses every wake lock, so that one failure is no fault of Julia's.
  const ownWakeLock = event.action === 'wake-lock' && mark.browser !== undefined;
  const { timing, ...said } = event;
  const fields = { ...said, commit: env.VERCEL_GIT_COMMIT_SHA, ...mark, ...(ownWakeLock ? { test: 'headless' } : {}) };
  // One line in Axiom for each half of a change.
  const axiom = await sendAxiomEvent('julia-next.recipes', ['action', 'outcome', 'code', 'count', 'page', 'jsonld', 'found', 'commit', 'test', 'browser', ...TIMING_FIELDS], (timing ?? [{}]).map(half => ({ ...half, ...fields, ...testTag(env) })), options);
  if (event.outcome !== 'failed' || ownWakeLock) return { axiom };
  const error = new Error(`julia-next: recipe ${event.action} failed (${event.code ?? 'unknown'})`);
  const sentry = await captureApplicationError(error, {
    routePath: '/api/recipe-events', routeType: 'route', fingerprint: ['julia-next.recipes', event.action, event.code ?? 'unknown'], ...mark,
  }, options);
  return { axiom, sentry };
}

/** Whether either place that should have the event did not take it, so the browser must keep it. */
export const undelivered = (result: { axiom: { status: string }; sentry?: { status: string } }) =>
  result.axiom.status === 'failed' || result.sentry?.status === 'failed';
