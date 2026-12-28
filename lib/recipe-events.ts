import { captureApplicationError, sendAxiomEvent } from './delivery-events.ts';
import { testTag } from './test-events.ts';
import { isTestEmail } from './test-household.ts';

export type RecipeEvent = { action: string; outcome: 'ok' | 'turned-away' | 'failed'; code?: string; count?: number };
// The delivery helpers are JavaScript; a test hands them its own env, fetch and Sentry.
type Options = any;

// What the browser may report about sign-in, saving, importing, the browser button, the move and the
// shopping list. Nothing else is accepted, so no recipe text, item name or email address can reach
// Sentry or Axiom. `smoke` is the live smoke run saying which of its steps failed.
const ACTIONS = new Set(['sign-in', 'sign-out', 'save', 'import', 'move', 'clip', 'smoke',
  'shopping-add', 'shopping-tick', 'shopping-undo', 'shopping-clear', 'shopping-sync', 'shopping-offline']);
const OUTCOMES = new Set(['ok', 'turned-away', 'failed']);

export function parseRecipeEvent(body: unknown): RecipeEvent | null {
  if (!body || typeof body !== 'object') return null;
  const { action, outcome, code, count } = body as Record<string, unknown>;
  if (typeof action !== 'string' || typeof outcome !== 'string' || !ACTIONS.has(action) || !OUTCOMES.has(outcome)) return null;
  if (code !== undefined && !(typeof code === 'string' && /^[a-z][a-z/-]{0,59}$/.test(code))) return null;
  if (count !== undefined && !(typeof count === 'number' && Number.isInteger(count) && count >= 0 && count <= 100000)) return null;
  return { action, outcome: outcome as RecipeEvent['outcome'], ...(code === undefined ? {} : { code }), ...(count === undefined ? {} : { count }) };
}

/**
 * Every event goes to Axiom; a failure also goes to Sentry. The test household's are tagged and
 * stay out of Sentry, where a test failure would be handed to a builder; the smoke run reports it.
 */
export async function recordRecipeEvent(event: RecipeEvent, options?: Options, email?: string, run?: string) {
  const env = options?.env ?? process.env;
  const axiom = await sendAxiomEvent('julia-next.recipes', ['action', 'outcome', 'code', 'count', 'commit', 'test', 'run'], { ...event, commit: env.VERCEL_GIT_COMMIT_SHA, ...testTag(env, email), ...(run ? { run } : {}) }, options);
  if (event.outcome !== 'failed' || isTestEmail(email)) return { axiom };
  const error = new Error(`julia-next: recipe ${event.action} failed (${event.code ?? 'unknown'})`);
  const sentry = await captureApplicationError(error, { routePath: '/api/recipe-events', routeType: 'route' }, options);
  return { axiom, sentry };
}

/** Whether either place that should have the event did not take it, so the browser must keep it. */
export const undelivered = (result: { axiom: { status: string }; sentry?: { status: string } }) =>
  result.axiom.status === 'failed' || result.sentry?.status === 'failed';
