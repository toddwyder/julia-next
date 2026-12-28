// What the server records when an import ends. Apart from `import-events.ts`, which the Import
// screen also loads, because the Sentry library cannot be built for a browser.
import { captureApplicationError, sendAxiomEvent } from './delivery-events.js';
import type { PageResult } from './fetch-recipe-page.ts';
import { importAlert, importLog, type Ended } from './import-events.ts';

/**
 * The Axiom event, the log line and, for a refused key, the Sentry error. The log holds no
 * address and no text from the page.
 */
// The delivery helpers are JavaScript; a test hands them its own env and senders.
export async function recordImport(result: Ended | PageResult, ms: number, options?: any) {
  const event = importLog(result, ms);
  const env = options?.env ?? process.env;
  const axiom = await sendAxiomEvent('julia-next.recipe-import', ['outcome', 'via', 'tried', 'ms', 'ingredients', 'steps', 'commit'], { ...event, commit: env.VERCEL_GIT_COMMIT_SHA }, options);
  console.info(JSON.stringify({ event: 'julia-next.recipe-import', ...event, axiom: axiom.status }));
  const alert = importAlert(result.tried);
  if (alert) await captureApplicationError(alert, { routePath: '/api/recipe-import', routeType: 'route' }, options);
}
