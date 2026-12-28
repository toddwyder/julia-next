// How a refused page ends, from the other sources' replies to what the person reads and what is
// recorded. The replies are data and nothing is asked: the repo allows no test to stand in for an
// outside service, so the route's own requests are proved by scripts/prove-blocked-import.ts.
import assert from 'node:assert/strict';
import test from 'node:test';

import { askingElsewhere, type Ask, type PageResult, type Reply } from './fetch-recipe-page.ts';
import { importAlert, importEvent, importLog, problemFor } from './import-events.ts';
import { requestsFor } from './other-sources.ts';
import { parseRecipeEvent } from './recipe-events.ts';
import { recordImport } from './record-import.ts';

const PAGE = 'https://kitchen.example/recipes/lantern-bean-stew';

/** The end of asking elsewhere about a page its site refused with a 403, with an archive that has no copy. */
function refusedPage(reader: { status: number; text: string | null }): { result: PageResult; asked: Ask[] } {
  const steps = askingElsewhere(requestsFor(PAGE)!, new URL(PAGE), { status: 'blocked' });
  const replies: Reply[] = [{ url: new URL('https://r.jina.ai/'), ...reader }, { url: new URL('https://archive.org/'), status: 200, text: '{}' }];
  const asked: Ask[] = [];
  let step = steps.next();
  while (!step.done) {
    asked.push(step.value);
    step = steps.next(replies[asked.length - 1]);
  }
  return { result: step.value, asked };
}

test('the reader is asked for JSON, which alone says what the page answered it', () => {
  const [reader] = refusedPage({ status: 200, text: null }).asked;
  assert.equal(reader.headers?.Accept, 'application/json');
});

test('a removed page on a site that refuses Julia: "found no page", and an event that says why', () => {
  const { result } = refusedPage({ status: 200, text: JSON.stringify({ code: 200, data: { httpStatus: 404, html: '<title>Page Not Found</title>' } }) });
  assert.match(problemFor(result.status).text, /found no page at that link/);
  assert.deepEqual(importLog(result, 12), { outcome: 'not-found', tried: 'reader=page-404 archive=no-copy', ms: 12 });
  assert.equal(importAlert(result.tried), null);
});

test('a reader that wants paying: the person is not told the site blocks Julia, and Sentry is told', () => {
  for (const status of [401, 402]) {
    const { result } = refusedPage({ status, text: null });
    const problem = problemFor(result.status);
    assert.doesNotMatch(problem.text, /does not let Julia/);
    assert.match(problem.text, /service she uses/);
    assert.ok(problem.paste);
    assert.deepEqual(importLog(result, 12), { outcome: 'reader-refused', tried: `reader=refused-${status} archive=no-copy`, ms: 12 });
    assert.match(importAlert(result.tried)!.message, /refused Julia’s key/);
  }
});

test('a reader that is only slow or busy leaves the site\'s own refusal as the answer', () => {
  assert.equal(refusedPage({ status: 429, text: null }).result.status, 'blocked');
});

test('every way a pasted link can end is a report the server takes', () => {
  for (const ended of ['offline', 'failed', 'blocked', 'reader-refused', 'not-found', 'timeout', 'unreachable', 'bad-address', 'not-a-page', 'no-recipe', 'too-big']) {
    const event = importEvent(ended);
    assert.deepEqual(parseRecipeEvent(event), event);
    assert.equal(event.outcome, ended === 'failed' ? 'failed' : 'turned-away');
  }
});

test('what the server records for a refused key reaches Sentry, and no other ending does', async () => {
  const captured: string[] = [];
  const options = {
    env: { NEXT_PUBLIC_SENTRY_DSN: 'fixture' },
    sentryImpl: { init() {}, captureException: (error: Error) => { captured.push(error.message); return 'event-1'; }, flush: async () => true },
  };
  await recordImport({ status: 'not-found', tried: 'reader=page-404 archive=no-copy' }, 5, options);
  assert.deepEqual(captured, []);
  await recordImport({ status: 'reader-refused', tried: 'reader=refused-402 archive=no-copy' }, 5, options);
  assert.deepEqual(captured, ['julia-next: the reader service refused Julia’s key']);
});
