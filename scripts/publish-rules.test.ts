import assert from 'node:assert/strict';
import { after, test } from 'node:test';

import { changedLines, run } from './publish-rules.ts';

const real = globalThis.fetch;
after(() => { globalThis.fetch = real; });

/** The rules API of a project serving `served`, recording every request made. */
function project(served: string) {
  const asked: string[] = [];
  let content = served;
  let pending = '';
  globalThis.fetch = async (input, init) => {
    const { pathname, host } = new URL(String(input));
    const method = init?.method ?? 'GET';
    asked.push(`${method} ${host}${pathname}`);
    if (method === 'POST') pending = JSON.parse(String(init!.body)).source.files[0].content;
    if (method === 'PATCH') content = pending;
    return Response.json(pathname.endsWith('/releases/cloud.firestore') ? { rulesetName: 'projects/p/rulesets/r' }
      : pathname.endsWith('/rulesets') ? { name: 'projects/p/rulesets/new' }
        : { source: { files: [{ content }] } });
  };
  return asked;
}

const silent = { token: 't', say: () => {} };

test('without --publish it only reads', async () => {
  const asked = project('a\nb\n');
  await run([], { ...silent, rules: 'a\nc\n' });
  assert.ok(asked.length > 0 && asked.every(request => request.startsWith('GET ')), asked.join('\n'));
});

test('publishing releases the rules and asks no other service, so no member list can be written', async () => {
  const asked = project('a\nb\n');
  await run(['--publish'], { ...silent, rules: 'a\nc\n' });
  assert.ok(asked.some(request => request.startsWith('PATCH ')));
  for (const request of asked) assert.match(request, / firebaserules\.googleapis\.com\//);
});

test('the difference is the lines only one side has', () => {
  assert.deepEqual(changedLines('a\nb\nc', 'a\nx\nc\nd'), ['-2: b', '+2: x', '+4: d']);
  assert.deepEqual(changedLines('a', 'a'), []);
});
