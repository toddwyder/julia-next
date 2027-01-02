import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { test } from 'node:test';

import { demoMode } from './demo-mode.ts';
import { handleRecipeReading } from './recipe-reading/handle-request.ts';
import { isTestSite, REAL_VERCEL_PROJECT_ID, refuseWrongSettings, TEST_SITE_BRANCH } from './site.ts';

const preview = { VERCEL: '1', VERCEL_ENV: 'preview', VERCEL_PROJECT_ID: REAL_VERCEL_PROJECT_ID };

test('a preview is a demo, and the test site branch of the same project is not', () => {
  assert.equal(demoMode({ ...preview, VERCEL_GIT_COMMIT_REF: 'preview/other' }), true);
  assert.equal(demoMode({ ...preview, VERCEL_GIT_COMMIT_REF: TEST_SITE_BRANCH, JULIA_SITE: 'test' }), false);
});

test('the test site branch that has lost its settings refuses to build rather than become a demo', () => {
  const lost = { ...preview, VERCEL_GIT_COMMIT_REF: TEST_SITE_BRANCH };
  assert.equal(isTestSite(lost), true);
  assert.throws(() => refuseWrongSettings(lost), /NEXT_PUBLIC_FIREBASE_PROJECT_ID is missing/);
});

test('production of the real project is neither the test site nor a demo', () => {
  const real = { VERCEL: '1', VERCEL_ENV: 'production', VERCEL_PROJECT_ID: REAL_VERCEL_PROJECT_ID, VERCEL_GIT_COMMIT_REF: 'main' };
  assert.equal(isTestSite(real), false);
  assert.equal(demoMode(real), false);
});

test('every door that asks whether this is a demo asks demoMode', () => {
  const root = join(import.meta.dirname, '..');
  const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', 'app', 'lib'], { cwd: root, encoding: 'utf8' })
    .split('\n').filter(file => /\.(ts|tsx|js)$/.test(file) && !/\.test\.|demo-mode|recipe-preview-mode/.test(file));
  const direct = files.filter(file => {
    try { return /recipePreviewEnabled|recipe-preview-mode/.test(readFileSync(join(root, file), 'utf8')); } catch { return false; }
  });
  assert.deepEqual(direct, []);
});

test('the test site asks for a sign-in before it reads a recipe, as the real Julia does', async () => {
  const env = { ...preview, VERCEL_GIT_COMMIT_REF: TEST_SITE_BRANCH, JULIA_SITE: 'test', GEMINI_API_KEY: 'not-a-key' };
  const { response } = await handleRecipeReading(new Request('http://julia.test/api/recipe-reading', { method: 'POST', body: '{}' }), { env });
  assert.equal(response.status, 401);
});
