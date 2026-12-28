import { parseRecipeEvent, recordRecipeEvent, undelivered } from '../../../lib/recipe-events.ts';
import { signedInEmail } from '../../../lib/signed-in-token.ts';
import { isTestEmail } from '../../../lib/test-household.ts';

// Only a browser signed in to Julia's Firebase project can report, and only
// the fields parseRecipeEvent allows.
export async function POST(request: Request) {
  const token = request.headers.get('authorization')?.match(/^Bearer (\S+)$/)?.[1];
  const email = token && await signedInEmail(token);
  if (!email) return new Response(null, { status: 401 });
  const event = parseRecipeEvent(await request.json().catch(() => null));
  if (!event) return new Response(null, { status: 400 });
  // A smoke run names itself, so that it can find its own events. Nobody else's is taken.
  const named = request.headers.get('x-julia-run') ?? '';
  const run = isTestEmail(email) && /^smoke-[a-z0-9-]{1,60}$/.test(named) ? named : undefined;
  const result = await recordRecipeEvent(event, undefined, email, run);
  console.info(JSON.stringify({ event: 'julia-next.recipe-event', ...event, ...(isTestEmail(email) ? { test: 'yes' } : {}), ...(run ? { run } : {}), axiom: result.axiom.status, sentry: result.sentry?.status }));
  // The browser keeps a failure it is not told was delivered, and sends it again.
  return new Response(null, { status: undelivered(result) ? 502 : 204 });
}
