import { after } from 'next/server.js';

import { handleRecipeReading, loggedEvent, logReading } from '../../../lib/recipe-reading/handle-request.ts';
import { claimedEmail } from '../../../lib/test-household.ts';

export const maxDuration = 60;

// Has an AI read a recipe's words for someone checking it before they keep it.
// The log holds the outcome, counts and the time taken, never the recipe's words.
export async function POST(request: Request) {
  const answer = await handleRecipeReading(request, { env: process.env });
  const { response, uncounted } = answer;
  const logged = loggedEvent(answer);
  const email = claimedEmail(request);
  if (logged) {
    // `after` can throw too, and the answer is already made.
    try { after(() => logReading(logged, email)); } catch {}
  }
  if (uncounted) {
    try { after(() => logReading({ action: 'count', outcome: 'uncounted' }, email)); } catch {}
  }
  return response;
}
