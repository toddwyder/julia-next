import { after } from 'next/server.js';

import { handleRecipeReading, logReading } from '../../../lib/recipe-reading/handle-request.ts';

export const maxDuration = 60;

// Has an AI read a recipe's words for someone checking it before they keep it.
// The log holds the outcome, counts and the time taken, never the recipe's words.
export async function POST(request: Request) {
  const { response, event, uncounted } = await handleRecipeReading(request, { env: process.env });
  if (event) {
    // `after` can throw too, and the answer is already made.
    try { after(() => logReading(event)); } catch {}
  }
  if (uncounted) {
    try { after(() => logReading({ action: 'count', outcome: 'uncounted' })); } catch {}
  }
  return response;
}
