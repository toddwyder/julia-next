import { test } from 'node:test';
import assert from 'node:assert/strict';

import { HOUSEHOLD_WEB_CONFIG } from './firebase-household-config.js';
import { admit, buildJob, isTestSite, REAL_VERCEL_PROJECT_ID, vercelJob, refuseWrongSettings, startupSettings, TEST_SITE_FIREBASE_CONFIG } from './site.ts';

const settings = (config: typeof TEST_SITE_FIREBASE_CONFIG) => ({
  NEXT_PUBLIC_FIREBASE_API_KEY: config.apiKey,
  NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN: config.authDomain,
  NEXT_PUBLIC_FIREBASE_PROJECT_ID: config.projectId,
  NEXT_PUBLIC_FIREBASE_APP_ID: config.appId,
});

test('the test site starts on the test project', () => {
  assert.doesNotThrow(() => refuseWrongSettings({ JULIA_SITE: 'test', ...settings(TEST_SITE_FIREBASE_CONFIG) }));
});

test('the test site refuses the real settings, missing settings, a mix and the emulators', () => {
  assert.throws(() => refuseWrongSettings({ JULIA_SITE: 'test', ...settings(HOUSEHOLD_WEB_CONFIG) }), /NEXT_PUBLIC_FIREBASE_PROJECT_ID is the real household's/);
  assert.throws(() => refuseWrongSettings({ JULIA_SITE: 'test' }), /NEXT_PUBLIC_FIREBASE_API_KEY is missing/);
  assert.throws(() => refuseWrongSettings({ JULIA_SITE: 'test', ...settings(TEST_SITE_FIREBASE_CONFIG), NEXT_PUBLIC_FIREBASE_APP_ID: 'other' }), /APP_ID is not the test project's/);
  assert.throws(() => refuseWrongSettings({ JULIA_SITE: 'test', ...settings(TEST_SITE_FIREBASE_CONFIG), NEXT_PUBLIC_FIREBASE_EMULATOR: '1' }), /EMULATOR is set/);
});

test('any Vercel project but the real one is a test site, even without JULIA_SITE', () => {
  assert.throws(() => refuseWrongSettings({ VERCEL_PROJECT_ID: 'prj_another' }), /Refused/);
  assert.equal(isTestSite({ VERCEL_PROJECT_ID: REAL_VERCEL_PROJECT_ID }), false);
  assert.equal(isTestSite({}), false);
});

test('the real site and a local build are left alone', () => {
  assert.doesNotThrow(() => refuseWrongSettings({ VERCEL_PROJECT_ID: REAL_VERCEL_PROJECT_ID }));
  assert.doesNotThrow(() => refuseWrongSettings({}));
});

test('the real settings with neither identity variable are refused', () => {
  assert.throws(() => refuseWrongSettings(settings(HOUSEHOLD_WEB_CONFIG)), /Refused: NEXT_PUBLIC_FIREBASE_API_KEY, .* name the real household/);
  assert.throws(() => refuseWrongSettings({ NEXT_PUBLIC_FIREBASE_PROJECT_ID: HOUSEHOLD_WEB_CONFIG.projectId }), /Refused/);
  assert.doesNotThrow(() => refuseWrongSettings({ ...real, VERCEL_ENV: 'production', ...settings(HOUSEHOLD_WEB_CONFIG) }));
  assert.throws(() => refuseWrongSettings({ ...real, VERCEL_ENV: 'preview', ...settings(HOUSEHOLD_WEB_CONFIG) }), /Refused/);
});

test('a server built as the test site is judged as one, however it is started', () => {
  assert.throws(() => refuseWrongSettings(startupSettings({ NEXT_PUBLIC_FIREBASE_EMULATOR: '1' }, 'test')), /this is the Julia test site/);
  assert.doesNotThrow(() => refuseWrongSettings(startupSettings(settings(TEST_SITE_FIREBASE_CONFIG), 'test')));
  assert.doesNotThrow(() => refuseWrongSettings(startupSettings({}, undefined)));
});

const real = { VERCEL: '1', VERCEL_PROJECT_ID: REAL_VERCEL_PROJECT_ID };

test("only Vercel's own build of the real project is the real Julia, or live-check's preview of it", () => {
  assert.equal(buildJob({ ...real, VERCEL_ENV: 'production' }), 'live-site');
  assert.equal(buildJob({ ...real, VERCEL_ENV: 'preview', JULIA_JOB: 'live-check' }), 'live-check');
  assert.equal(buildJob({ ...real, VERCEL_ENV: 'preview' }), null);
  assert.equal(buildJob({ VERCEL: '1', VERCEL_PROJECT_ID: 'prj_other', VERCEL_ENV: 'production' }), null);
  assert.equal(buildJob({ ...real, VERCEL_ENV: 'production', JULIA_SITE: 'test' }), null);
  assert.equal(buildJob({}), null);
});

test('JULIA_JOB typed by hand names nothing, and the build is refused', () => {
  for (const env of [
    { JULIA_JOB: 'live-check' },
    { JULIA_JOB: 'live-site' },
    { JULIA_JOB: 'live-check', VERCEL_ENV: 'preview', VERCEL_PROJECT_ID: REAL_VERCEL_PROJECT_ID },
    { ...real, VERCEL_ENV: 'preview', JULIA_JOB: 'timing' },
    { ...real, VERCEL_ENV: 'production', JULIA_JOB: 'live-check' },
  ]) {
    assert.throws(() => buildJob(env), /Refused: a build naming JULIA_JOB=.* is not on the list/, JSON.stringify(env));
    assert.equal(vercelJob(env) === 'live-check', false, JSON.stringify(env));
  }
});

test('a Vercel build that cannot say which it is fails, so that the last one stays live', () => {
  for (const env of [{ VERCEL: '1' }, { VERCEL: '1', VERCEL_ENV: 'production' }, real]) {
    assert.throws(() => buildJob(env), /does not say which project and environment/, JSON.stringify(env));
  }
});

test('a job that is not on the list is refused in plain words', () => {
  assert.equal(admit('keep-sync'), 'keep-sync');
  assert.equal(admit('recipe-import'), 'recipe-import');
  for (const job of ['timing', 'toString', '']) assert.throws(() => admit(job), /Refused: .* is not on the list of jobs that may reach the household's project julia-home-261225/);
});
