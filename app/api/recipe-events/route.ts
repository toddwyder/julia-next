import { parseRecipeEvent, recordRecipeEvent } from '../../../lib/recipe-events.ts';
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
  const result = await recordRecipeEvent(event, undefined, email);
  console.info(JSON.stringify({ event: 'julia-next.recipe-event', ...event, ...(isTestEmail(email) ? { test: 'yes' } : {}), axiom: result.axiom.status, sentry: result.sentry?.status }));
  return new Response(null, { status: 204 });
}
