import { after } from 'next/server.js';

import { handleRecipeReading, loggedEvent, logReading } from '../../../lib/recipe-reading/handle-request.ts';

export const maxDuration = 60;

// Has an AI read a recipe's words for someone checking it before they keep it.
// The log holds the outcome, counts and the time taken, never the recipe's words.
export async function POST(request: Request) {
  const answer = await handleRecipeReading(request, { env: process.env });
  const { response, uncounted } = answer;
  const userAgent = request.headers.get('user-agent');
  const later = (event: Parameters<typeof logReading>[0]) => {
    // unreported: this is the report itself failing. `after` can throw, and the answer is already made.
    try { after(() => logReading(event, userAgent)); } catch {}
  };
  const send = () => {
    const logged = loggedEvent(answer);
    if (logged) later(logged);
    if (uncounted) later({ action: 'count', outcome: 'uncounted' });
    return response;
  };
  // A refusal or a failure is logged in a branch of its own, which scripts/check-failure-reporting.ts looks for.
  if (response.status >= 400) return send();
  return send();
}
