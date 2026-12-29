import { once } from 'node:events';
import { createServer } from 'node:http';
import { registerHooks } from 'node:module';
import type { AddressInfo } from 'node:net';
import { after, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';

import { householdEmulator, STRANGER, TODD, type Person } from '../../../lib/household-emulator.ts';

// What the route leaves to be done after its answer. Next runs it inside a request of its own
// server; a route called directly has none, so the work is collected here and run by the test.
const left: (() => Promise<unknown>)[] = [];
Object.assign(globalThis, { juliaAfter: left });
registerHooks({ resolve: (name, context, next) => name === 'next/server'
  ? { url: 'data:text/javascript,export const after = work => globalThis.juliaAfter.push(work);', shortCircuit: true }
  : next(name, context) });

// The route reads the emulators' address as it loads, so they start first.
const household = await householdEmulator();
Object.assign(process.env, household.env);
const { POST } = await import('./route.ts');
// The emulator must be stopped even when a test fails.
after(() => household.stop());

const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
function signedInAs({ uid, email }: Person) {
  const now = Math.floor(Date.now() / 1000);
  const claims = { iss: `https://securetoken.google.com/${household.projectId}`, aud: household.projectId, sub: uid, user_id: uid, iat: now, auth_time: now, exp: now + 3600, email, email_verified: true, firebase: { identities: {}, sign_in_provider: 'google.com' } };
  return `${encode({ alg: 'none', typ: 'JWT' })}.${encode(claims)}.`;
}

function setEnv(t: TestContext, values: Record<string, string | undefined>) {
  for (const [name, value] of Object.entries(values)) {
    const previous = process.env[name];
    t.after(() => { if (previous === undefined) delete process.env[name]; else process.env[name] = previous; });
    if (value === undefined) delete process.env[name]; else process.env[name] = value;
  }
}

test('only a member of the household may have a page read', async t => {
  setEnv(t, { JULIA_PREVIEW_DEMO: undefined, VERCEL_ENV: undefined });
  const send = (headers = {}) => POST(new Request('http://julia.example/api/recipe-import', { method: 'POST', body: JSON.stringify({ url: 'https://kitchen.example/', html: '<h1>Soup</h1>' }), headers }));
  assert.equal((await send()).status, 401);
  assert.equal((await send({ authorization: `Bearer ${signedInAs(STRANGER)}` })).status, 403);
});

test('every import leaves its record to be made after the answer', async t => {
  setEnv(t, { JULIA_PREVIEW_DEMO: undefined, VERCEL_ENV: undefined, AXIOM_TOKEN: undefined, AXIOM_DATASET: undefined });
  const lines: string[] = [];
  t.mock.method(console, 'info', (line: string) => void lines.push(line));
  const page = `<script type="application/ld+json">${JSON.stringify({ '@type': 'Recipe', name: 'Lantern Bean Stew', recipeIngredient: ['2 cups beans'], recipeInstructions: ['Simmer.'] })}</script>`;
  const response = await POST(new Request('http://julia.example/api/recipe-import', { method: 'POST', body: JSON.stringify({ url: 'https://kitchen.example/stew', html: page }), headers: { authorization: `Bearer ${signedInAs(TODD)}` } }));
  assert.equal(response.status, 200);
  for (const work of left.splice(0)) await work();
  const [logged] = lines.filter(line => line.includes('julia-next.recipe-import')).map(line => JSON.parse(line));
  assert.deepEqual([logged.outcome, logged.via, logged.ingredients], ['recipe', 'browser', 1]);
});

test('a refused import answers with what it logs as the reason', async t => {
  setEnv(t, { JULIA_PREVIEW_DEMO: undefined, VERCEL_ENV: undefined, AXIOM_TOKEN: undefined, AXIOM_DATASET: undefined });
  const lines: string[] = [];
  t.mock.method(console, 'info', (line: string) => void lines.push(line));
  const site = createServer((_request, response) => response.writeHead(402, { 'Content-Type': 'text/html' }).end()).listen(0, '127.0.0.1');
  t.after(() => { site.closeAllConnections(); site.close(); });
  await once(site, 'listening');
  const url = `http://127.0.0.1:${(site.address() as AddressInfo).port}/stew`;
  const response = await POST(new Request('http://julia.example/api/recipe-import', { method: 'POST', body: JSON.stringify({ url }), headers: { authorization: `Bearer ${signedInAs(TODD)}` } }));
  assert.deepEqual(await response.json(), { status: 'blocked', tried: 'site=402' });
  for (const work of left.splice(0)) await work();
  const [logged] = lines.filter(line => line.includes('julia-next.recipe-import')).map(line => JSON.parse(line));
  assert.deepEqual([logged.outcome, logged.tried], ['blocked', 'site=402']);
});
