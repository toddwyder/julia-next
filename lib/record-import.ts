// What the server records when an import ends. Apart from `import-events.ts`, which the Import
// screen also loads, because the Sentry library cannot be built for a browser.
import { sendAxiomEvent } from './delivery-events.ts';
import type { PageResult } from './fetch-recipe-page.ts';
import { importLog, type Ended } from './import-events.ts';
import { testTag } from './test-events.ts';

/** The Axiom event and the log line. Neither holds an address or text from the page. */
// The delivery helpers are JavaScript; a test hands them its own env and senders.
export async function recordImport(result: Ended | PageResult, ms: number, options?: any) {
  const event = importLog(result, ms);
  const env = options?.env ?? process.env;
  const axiom = await sendAxiomEvent('julia-next.recipe-import', ['outcome', 'via', 'tried', 'page', 'jsonld', 'ms', 'ingredients', 'steps', 'commit', 'test'], { ...event, commit: env.VERCEL_GIT_COMMIT_SHA, ...testTag(env) }, options);
  console.info(JSON.stringify({ event: 'julia-next.recipe-import', ...event, axiom: axiom.status }));
}
