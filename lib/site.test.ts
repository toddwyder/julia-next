import { test } from 'node:test';
import assert from 'node:assert/strict';

import { HOUSEHOLD_WEB_CONFIG } from './firebase-household-config.js';
import { isTestSite, REAL_VERCEL_PROJECT_ID, refuseWrongSettings, TEST_SITE_FIREBASE_CONFIG } from './site.ts';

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
