// Vercel's free plan stops all deployments for a day after 100. A deployment that is created and then
// skipped still counts, so the only cure is not to create one: git.deploymentEnabled in vercel.json.
// Builders push many times a day, so only main, the live-check branch and preview/ branches deploy.
// To get a preview for a builder's work: `git push origin HEAD:refs/heads/preview/<name>`, and delete
// that branch when done (the branch rule check wants every branch to have an open pull request).
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

test('only main, temp-live-check and preview/ branches deploy from a push', async () => {
  const config = JSON.parse(await readFile(new URL('../vercel.json', import.meta.url), 'utf8'));
  assert.deepEqual(config.git?.deploymentEnabled, { main: true, 'temp-live-check': true, 'preview/**': true, '**': false });
});
