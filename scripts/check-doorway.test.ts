import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolve } from 'node:path';

import { problems, sources } from './check-doorway.ts';

test('no code in the repository connects around the doorway', () => {
  assert.deepEqual(problems(sources(resolve(import.meta.dirname, '..'))), []);
});

test('each way around the doorway is found', () => {
  for (const [code, what] of [
    ["const config = HOUSEHOLD_WEB_CONFIG;", /names the household's project/],
    ["await fetch('https://firestore.googleapis.com/v1/projects/x')", /address of its own/],
    ["import { getFirestore } from 'firebase-admin/firestore';", /Firebase library/],
    ['const app = initializeApp(config);', /Firebase library/],
    ["import { accessToken } from './firebase-session.mjs';", /owner's sign-in/],
    ['const model = geminiModel({ apiKey });', /connects to Gemini/],
    ['await fetch(`https://generativelanguage.googleapis.com/v1beta/models`)', /connects to Gemini/],
    ["process.env.JULIA_BUILD_JOB = 'live-site';", /sets the job of a build/],
  ] as const) {
    const [found] = problems([['scripts/new.ts', code]]);
    assert.match(found ?? '', what, code);
    assert.match(found, /scripts\/new\.ts .* Go through the doorway/);
  }
  assert.deepEqual(problems([['scripts/new.ts', '// never firestore.googleapis.com\n * julia-home-261225\n']]), []);
});

test('only the three kept card steps may write an address of their own', () => {
  const code = "await call('https://firestore.googleapis.com/v1/x');";
  for (const card of ['JUL-506', 'JUL-512', 'JUL-523']) assert.deepEqual(problems([[`scripts/card-runs/${card}/steps.ts`, code]]), []);
  for (const name of ['scripts/card-runs/JUL-525/steps.ts', 'scripts/card-runs/JUL-999/steps.ts', 'scripts/card-runs/JUL-506/other.ts']) {
    assert.match(problems([[name, code]])[0] ?? '', /address of its own/, name);
  }
});
