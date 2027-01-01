import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { sendsToSentry, testTag } from './test-events.ts';

const root = resolve(import.meta.dirname, '..');

test('only the production deployment sends untagged events', () => {
  assert.deepEqual(testTag({ VERCEL_ENV: 'production' }), {});
  for (const env of [{}, { VERCEL_ENV: 'preview' }, { VERCEL_ENV: 'development' }]) assert.deepEqual(testTag(env), { test: 'yes' });
});

test('the test site is never taken for the real one, though it is a production deployment', () => {
  const env = { VERCEL_ENV: 'production', JULIA_SITE: 'test' };
  assert.deepEqual(testTag(env), { test: 'julia-test' });
  assert.equal(sendsToSentry(env), false);
});

test('every sender of a recipe event tags it, so that no local or preview run is counted as real', () => {
  const sources = execFileSync('git', ['ls-files', 'app', 'lib'], { cwd: root, encoding: 'utf8' })
    .split('\n').filter(path => /\.(ts|tsx|js|jsx|mjs)$/.test(path) && !/\.test\./.test(path));
  const sends = sources.flatMap(path => readFileSync(resolve(root, path), 'utf8').split('\n')
    .filter(line => /sendAxiomEvent\('julia-next\.recipe/.test(line))
    .map(line => ({ path, tagged: line.includes("'test'") && line.includes('...testTag(') })));
  assert.equal(sends.length, 3);
  assert.deepEqual(sends.filter(send => !send.tagged), []);
});

test('only the two places that hold test errors back may load Sentry', () => {
  const loaders = execFileSync('git', ['ls-files', 'app', 'lib', 'instrumentation.ts'], { cwd: root, encoding: 'utf8' })
    .split('\n').filter(path => /\.(ts|tsx|js|jsx|mjs)$/.test(path) && !/\.test\./.test(path))
    .filter(path => /(from\s+|import\()['"]@sentry\//.test(readFileSync(resolve(root, path), 'utf8')));
  assert.deepEqual(loaders.sort(), ['lib/boot-events.ts', 'lib/delivery-events.ts']);
});
