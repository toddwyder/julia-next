import { after } from 'next/server';

import { captureApplicationError, sendAxiomEvent } from '../../../lib/delivery-events.js';
import { fetchRecipePage } from '../../../lib/fetch-recipe-page.ts';
import { EMULATED } from '../../../lib/firebase-project.ts';
import { householdMemberStatus } from '../../../lib/household-member.ts';
import { importDeadline } from '../../../lib/import-deadline.ts';
import { recipePreviewEnabled } from '../../../lib/recipe-preview-mode.js';

// Far above `IMPORT_MS`, so the platform never cuts an import off before Julia has answered it.
export const maxDuration = 60;

const countLines = (text = '') => text.split('\n').filter(line => line.trim() !== '').length;

// Reads a recipe page for someone importing it and answers with the draft
// alone. The log holds the outcome, which source had the recipe, the time taken
// and two counts, never the address or any text from the page.
export async function POST(request: Request) {
  const started = Date.now();
  const deadline = importDeadline(started);
  if (!recipePreviewEnabled(process.env)) {
    const status = await householdMemberStatus(request, deadline.within(5000));
    if (status !== 200) return new Response(null, { status });
  }
  const body = await request.json().catch(() => null);
  let result: Awaited<ReturnType<typeof fetchRecipePage>> | { status: 'failed'; draft?: undefined; via?: undefined };
  try {
    result = await fetchRecipePage(body?.url, { allowLocalPages: EMULATED, totalLimitMs: deadline.within(16_000) });
  } catch (error) {
    after(() => captureApplicationError(error, { routePath: '/api/recipe-import', routeType: 'route' }));
    result = { status: 'failed' };
  }
  const { via, ...answer } = result;
  const event = {
    outcome: result.status, ...(via ? { via } : {}), ms: Date.now() - started,
    ...(result.draft ? { ingredients: countLines(result.draft.ingredients), steps: countLines(result.draft.steps) } : {}),
  };
  after(async () => {
    const axiom = await sendAxiomEvent('julia-next.recipe-import', ['outcome', 'via', 'ms', 'ingredients', 'steps'], event);
    console.info(JSON.stringify({ event: 'julia-next.recipe-import', ...event, axiom: axiom.status }));
  });
  return Response.json(answer, { status: result.status === 'failed' ? 500 : 200 });
}
