import assert from 'node:assert/strict';
import test from 'node:test';

import { HOUSEHOLD } from '../lib/site.ts';
import { addressWork, describeAddress } from './sign-in-address.ts';
import { plan } from './triage-plan.ts';

const NOW = '2027-01-02T12:00:00.000Z';
const answering = (answer: Response) => {
  const asked: { url: string; method?: string }[] = [];
  return { asked, token: async () => 'made-up', fetchImpl: (async (url: string, init?: RequestInit) => { asked.push({ url, method: init?.method }); return answer; }) as typeof fetch };
};
const listing = (...authorizedDomains: string[]) => answering(Response.json({ authorizedDomains }));

test('Julia’s real address on the list needs nobody, and the list is only read', async () => {
  const reader = listing('localhost', 'julia-next-hazel.vercel.app');
  assert.deepEqual(await addressWork(NOW, reader), []);
  assert.deepEqual(reader.asked, [{ url: `https://identitytoolkit.googleapis.com/admin/v2/projects/${HOUSEHOLD}/config`, method: undefined }]);
});

test('Julia’s real address missing from the list is handed to a builder, and again if it is still missing later', async () => {
  const work = await addressWork(NOW, listing('localhost', 'julia-next.vercel.app'));
  const run = { started: NOW, read: NOW, from: NOW };
  const first = plan({ handed: [] }, [], work, run, 3);
  assert.deepEqual(first.work.map(item => item.mark), ['Triage: check:sign-in-address']);
  assert.match(first.work[0].title, /julia-next-hazel\.vercel\.app/);
  // Found again after it went away: it is listed once more, not taken for the one already handed out.
  const quiet = plan(first.state, [], [], run, 3);
  assert.equal(plan(quiet.state, [], work, run, 3).work.length, 1);
  assert.match(describeAddress(false), /MISSING/);
});

test('a list that could not be read is never taken for a list that holds the address', async () => {
  for (const answer of [new Response('secret', { status: 403 }), Response.json({}), Response.json({ authorizedDomains: 'julia-next-hazel.vercel.app' })]) {
    await assert.rejects(addressWork(NOW, answering(answer)), thrown => thrown instanceof Error && !thrown.message.includes('secret'));
  }
});
