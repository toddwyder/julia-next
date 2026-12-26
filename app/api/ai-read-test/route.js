// TEMPORARY household test: see lib/ai-read-test/read-recipe.js.
import { after } from 'next/server.js';

import sample from '../../../lib/ai-read-test/sample.json' with { type: 'json' };
import { handleAiReadTest } from '../../../lib/ai-read-test/handle-request.js';
import { sendAxiomEvent } from '../../../lib/delivery-events.js';

export const maxDuration = 60;

// The log holds the outcome, counts and time taken, never recipe text or the key.
export async function POST(request) {
  const { response, event } = await handleAiReadTest(request, { env: process.env, sample });
  if (event) {
    after(async () => {
      const axiom = await sendAxiomEvent('julia-next.ai-read-test', ['outcome', 'ms', 'recipes', 'lines', 'flagged', 'notRun'], event);
      console.info(JSON.stringify({ event: 'julia-next.ai-read-test', ...event, axiom: axiom.status }));
    });
  }
  return response;
}
