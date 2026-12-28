import { parseRecipeEvent, recordRecipeEvent } from '../../../lib/recipe-events.ts';
import { isSignedInToken } from '../../../lib/signed-in-token.ts';

// Only a browser signed in to Julia's Firebase project can report, and only
// the fields parseRecipeEvent allows.
export async function POST(request: Request) {
  const token = request.headers.get('authorization')?.match(/^Bearer (\S+)$/)?.[1];
  if (!token || !await isSignedInToken(token)) return new Response(null, { status: 401 });
  const event = parseRecipeEvent(await request.json().catch(() => null));
  if (!event) return new Response(null, { status: 400 });
  const result = await recordRecipeEvent(event);
  console.info(JSON.stringify({ event: 'julia-next.recipe-event', ...event, axiom: result.axiom.status, sentry: result.sentry?.status }));
  // The browser keeps a failure it is not told was delivered, and sends it again.
  const undelivered = result.axiom.status === 'failed' || result.sentry?.status === 'failed';
  return new Response(null, { status: undelivered ? 502 : 204 });
}
