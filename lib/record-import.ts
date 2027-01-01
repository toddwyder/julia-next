// What the server records when an import ends. Apart from `import-events.ts`, which the Import
// screen also loads, because the Sentry library cannot be built for a browser.
import { browserMark } from './automated-browser.ts';
import { sendAxiomEvent } from './delivery-events.ts';
import type { PageResult } from './fetch-recipe-page.ts';
import { importLog, type Ended } from './import-events.ts';
import { testTag } from './test-events.ts';

/** The Axiom event and the log line. Neither holds an address or text from the page. */
export async function recordImport(result: Ended | PageResult, ms: number, userAgent: unknown, options?: Parameters<typeof sendAxiomEvent>[3]) {
  const event = { ...importLog(result, ms), ...browserMark(userAgent) };
  const axiom = await sendAxiomEvent('julia-next.recipe-import', ['outcome', 'via', 'tried', 'page', 'jsonld', 'ms', 'ingredients', 'steps', 'lostSpaces', 'commit', 'test', 'browser'], { ...event, commit: process.env.VERCEL_GIT_COMMIT_SHA, ...testTag(process.env) }, options);
  console.info(JSON.stringify({ event: 'julia-next.recipe-import', ...event, axiom: axiom.status }));
}
