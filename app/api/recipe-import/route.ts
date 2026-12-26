import { after } from 'next/server';

import { captureApplicationError, sendAxiomEvent } from '../../../lib/delivery-events.js';
import { fetchRecipePage } from '../../../lib/fetch-recipe-page.js';
import { EMULATED } from '../../../lib/firebase-project.ts';
import { householdMemberStatus } from '../../../lib/household-member.ts';
import { recipePreviewEnabled } from '../../../lib/recipe-preview-mode.js';

export const maxDuration = 20;

const countLines = (text = '') => text.split('\n').filter(line => line.trim() !== '').length;

// Reads a recipe page for someone importing it and answers with the draft
// alone. The log holds the outcome, the time taken and two counts, never the
// address or any text from the page.
export async function POST(request: Request) {
  if (!recipePreviewEnabled(process.env)) {
    const status = await householdMemberStatus(request);
    if (status !== 200) return new Response(null, { status });
  }
  const body = await request.json().catch(() => null);
  const started = Date.now();
  // The reader's JSDoc types the draft only as an object.
  let result: { status: string; draft?: { ingredients?: string; steps?: string } };
  try {
    result = await fetchRecipePage(body?.url, { allowLocalPages: EMULATED });
  } catch (error) {
    after(() => captureApplicationError(error, { routePath: '/api/recipe-import', routeType: 'route' }));
    result = { status: 'failed' };
  }
  const event = {
    outcome: result.status, ms: Date.now() - started,
    ...(result.draft ? { ingredients: countLines(result.draft.ingredients), steps: countLines(result.draft.steps) } : {}),
  };
  after(async () => {
    const axiom = await sendAxiomEvent('julia-next.recipe-import', ['outcome', 'ms', 'ingredients', 'steps'], event);
    console.info(JSON.stringify({ event: 'julia-next.recipe-import', ...event, axiom: axiom.status }));
  });
  return Response.json(result, { status: result.status === 'failed' ? 500 : 200 });
}
