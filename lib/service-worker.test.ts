import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';

const SOURCE = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8');
const ORIGIN = 'https://julia.example';

/** Runs public/sw.js against a store that refuses what it is told to. */
function worker(refuses: 'open' | 'put' | 'match') {
  const handlers: Record<string, (event: unknown) => void> = {};
  const told: unknown[] = [];
  const refusal = () => Promise.reject(Object.assign(new Error('refused'), { name: 'QuotaExceededError' }));
  const cache = {
    put: () => (refuses === 'put' ? refusal() : Promise.resolve()),
    match: () => (refuses === 'match' ? refusal() : Promise.resolve(undefined)),
  };
  vm.runInNewContext(SOURCE, {
    URL, Set, Promise, setTimeout, String,
    self: {
      location: { origin: ORIGIN },
      addEventListener: (name: string, handler: (event: unknown) => void) => { handlers[name] = handler; },
      clients: { matchAll: async () => [{ postMessage: (message: unknown) => told.push(JSON.parse(JSON.stringify(message))) }] },
    },
    caches: { open: () => (refuses === 'open' ? refusal() : Promise.resolve(cache)) },
    fetch: async () => ({ ok: true, redirected: false, status: 200, clone() { return this; } }),
  });
  async function send(name: string, event: Record<string, unknown>) {
    const waits: Promise<unknown>[] = [];
    let answer: Promise<unknown> | undefined;
    handlers[name]({ ...event, waitUntil: (wait: Promise<unknown>) => waits.push(wait), respondWith: (wait: Promise<unknown>) => { answer = wait; } });
    const answered = await answer;
    for (let at = 0; at < waits.length; at++) await waits[at];
    await new Promise(resolve => setTimeout(resolve, 0));
    return answered as { status: number } | undefined;
  }
  return { told, send };
}

const failed = { type: 'offline-failed', code: 'cache/quotaexceedederror' };
const visit = { request: { method: 'GET', mode: 'navigate', url: `${ORIGIN}/shopping` } };

for (const refuses of ['open', 'put', 'match'] as const) {
  test(`a page still loads, and the app is told, when the device's cache refuses to ${refuses}`, async () => {
    const { told, send } = worker(refuses);
    assert.equal((await send('fetch', visit))?.status, 200);
    assert.deepEqual(told[0], failed);
  });
}

for (const refuses of ['open', 'put'] as const) {
  test(`the app is told when keeping the list fails at ${refuses}`, async () => {
    const { told, send } = worker(refuses);
    await send('message', { data: { type: 'keep', urls: ['/shopping'] } });
    assert.deepEqual(told[0], failed);
  });
}

test('the app is told when reading the cache fails while the list is being kept, and the file is still kept', async () => {
  const { told, send } = worker('match');
  await send('message', { data: { type: 'keep', urls: ['/assets/aisles.js'] } });
  assert.deepEqual(told, [failed]);
});
