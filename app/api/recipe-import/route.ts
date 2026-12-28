import { after } from 'next/server';

import { captureApplicationError, sendAxiomEvent } from '../../../lib/delivery-events.js';
import { EMULATED } from '../../../lib/firebase-project.ts';
import { householdMemberStatus } from '../../../lib/household-member.ts';
import { importDeadline } from '../../../lib/import-deadline.ts';
import { importAlert, importLog } from '../../../lib/import-events.ts';
import { importFromRequest } from '../../../lib/import-request.ts';
import { recipePreviewEnabled } from '../../../lib/recipe-preview-mode.js';

// Far above `IMPORT_MS`, so the platform never cuts an import off before Julia has answered it.
export const maxDuration = 60;

// Reads a recipe page for someone importing it, from its link or from the page
// their browser already read, and answers with the draft alone. The log holds the outcome, which source had the recipe, the time taken
// and two counts, never the address or any text from the page.
export async function POST(request: Request) {
  const started = Date.now();
  const deadline = importDeadline(started);
  if (!recipePreviewEnabled(process.env)) {
    const status = await householdMemberStatus(request, deadline.within(5000));
    if (status !== 200) return new Response(null, { status });
  }
  let result: Awaited<ReturnType<typeof importFromRequest>> | { status: 'failed'; draft?: undefined; via?: undefined; tried?: undefined };
  try {
    result = await importFromRequest(request, deadline, { allowLocalPages: EMULATED });
  } catch (error) {
    after(() => captureApplicationError(error, { routePath: '/api/recipe-import', routeType: 'route' }));
    result = { status: 'failed' };
  }
  const { via: _via, tried, ...answer } = result;
  const event = importLog(result, Date.now() - started);
  after(async () => {
    const axiom = await sendAxiomEvent('julia-next.recipe-import', ['outcome', 'via', 'tried', 'ms', 'ingredients', 'steps', 'commit'], { ...event, commit: process.env.VERCEL_GIT_COMMIT_SHA });
    console.info(JSON.stringify({ event: 'julia-next.recipe-import', ...event, axiom: axiom.status }));
    const alert = importAlert(tried);
    if (alert) await captureApplicationError(alert, { routePath: '/api/recipe-import', routeType: 'route' });
  });
  return Response.json(answer, { status: result.status === 'failed' ? 500 : result.status === 'too-big' ? 413 : 200 });
}
