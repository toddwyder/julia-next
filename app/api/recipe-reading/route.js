import { after } from 'next/server.js';

import { sendAxiomEvent } from '../../../lib/delivery-events.js';
import { handleRecipeReading } from '../../../lib/recipe-reading/handle-request.js';

export const maxDuration = 60;

// Has an AI read a recipe's words for someone checking it before they keep it.
// The log holds the outcome, counts and the time taken, never the recipe's words.
export async function POST(request) {
  const { response, event } = await handleRecipeReading(request, { env: process.env });
  if (event) {
    after(async () => {
      const axiom = await sendAxiomEvent('julia-next.recipe-reading', ['outcome', 'ms', 'ingredients', 'steps', 'flags'], event);
      console.info(JSON.stringify({ event: 'julia-next.recipe-reading', ...event, axiom: axiom.status }));
    });
  }
  return response;
}
