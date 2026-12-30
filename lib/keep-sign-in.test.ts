import assert from 'node:assert/strict';
import { test } from 'node:test';

import { readReturn, signInFile, keepSignInOff, leaveSignInCode, SIGN_IN } from './keep-sign-in.ts';
import { HOUSEHOLD_WEB_CONFIG } from './firebase-household-config.js';
import { TEST_SITE_FIREBASE_CONFIG } from './site.ts';

test('the address the Windows file opens gives back the code and the download it came from', () => {
  const hash = `#code=${encodeURIComponent('oauth2_4/a+b=c')}&nonce=n1`;
  assert.deepEqual(readReturn(hash), { code: 'oauth2_4/a+b=c', nonce: 'n1' });
  for (const other of ['', '#code=oauth2_4/x', '#code=something&nonce=n1', '#top']) assert.equal(readReturn(other), null);
});

test('the Windows file runs the lines after its first three, which name this page', () => {
  const lines = signInFile('https://julia.example/settings/voice', 'n1').split('\r\n');
  assert.equal(lines[0], '@echo off');
  assert.match(lines[1], /Select-Object -Skip 3/);
  assert.equal(lines[2], 'exit /b');
  assert.deepEqual(lines.slice(3, 5), [`$page = 'https://julia.example/settings/voice'`, `$nonce = 'n1'`]);
  assert.throws(() => signInFile("https://x/'; bad", 'n1'));
});

const db = (projectId: string) => ({ app: { options: { projectId } } });
const left = { code: 'oauth2_4/dummy', email: 'a@example.invalid', sentAt: '2026-01-01T00:00:00.000Z' };

test('the test site saves no Google sign-in code', async () => {
  const written: string[] = [];
  await assert.rejects(leaveSignInCode(db(TEST_SITE_FIREBASE_CONFIG.projectId), left, async (_, path) => { written.push(path); }), /stays on the real Julia/);
  assert.deepEqual(written, []);
  assert.equal(keepSignInOff(TEST_SITE_FIREBASE_CONFIG.projectId), true);
});

test('the real Julia saves it where the sync looks', async () => {
  const written: string[] = [];
  await leaveSignInCode(db(HOUSEHOLD_WEB_CONFIG.projectId), left, async (_, path) => { written.push(path); });
  assert.deepEqual(written, [SIGN_IN]);
});
