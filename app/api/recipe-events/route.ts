import { browserMark } from '../../../lib/automated-browser.ts';
import { parseRecipeEvent, recordRecipeEvent, undelivered } from '../../../lib/recipe-events.ts';
import { isSignedInToken } from '../../../lib/signed-in-token.ts';

/** The server's clock, which two phones' times are laid on (lib/shopping/timing.ts). */
export function GET() {
  return Response.json({ now: Date.now() }, { headers: { 'Cache-Control': 'no-store' } });
}

// Only a browser signed in to Julia's Firebase project can report, and only
// the fields parseRecipeEvent allows.
export async function POST(request: Request) {
  const token = request.headers.get('authorization')?.match(/^Bearer (\S+)$/)?.[1];
  if (!token || !await isSignedInToken(token)) return new Response(null, { status: 401 });
  // unreported: a body that is not JSON is answered 400
  const event = parseRecipeEvent(await request.json().catch(() => null));
  if (!event) return new Response(null, { status: 400 });
  const userAgent = request.headers.get('user-agent');
  const result = await recordRecipeEvent(event, { userAgent });
  console.info(JSON.stringify({ event: 'julia-next.recipe-event', ...event, ...browserMark(userAgent), axiom: result.axiom.status, sentry: result.sentry?.status }));
  // The browser keeps a failure it is not told was delivered, and sends it again.
  return new Response(null, { status: undelivered(result) ? 502 : 204 });
}
