import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { commandRefusal, googleRefusal, operationRefusal, Refusal, safeMessage, signedIn } from './safe-error.ts';

// Dummy values, each shaped like a kind of secret the test site's scripts hold.
const SECRETS = ['AIzaSyDUMMY-key-0123456789', 'ya29.DUMMY-access-token', 'DUMMY-password-hunter2', 'DUMMYHOOK'];
const SAID = SECRETS.join(' ');
const clean = (printed: string) => SECRETS.forEach(secret => assert.ok(!printed.includes(secret), `printed ${secret}`));

test('an error nobody worded is named without its words', () => {
  const thrown = Object.assign(new TypeError(`${SAID}\n    at ${SECRETS[2]} /scripts/x:1`), { status: 2, stderr: SAID });
  const said = safeMessage(thrown);
  clean(said);
  assert.match(said, /^an unexpected TypeError, exit 2 at safe-error\.test\.ts:\d+; what it said is not printed$/);
  for (const other of [SAID, undefined, { message: SAID, stack: SAID }, Object.assign(new Error(SAID), { name: SAID })]) clean(safeMessage(other));
});

test('a refusal keeps the operation and the status, and none of what came with them', () => {
  const answered = safeMessage(googleRefusal(`https://example.invalid/v1/config?key=${SECRETS[0]}`, 403, { error: { status: 'PERMISSION_DENIED', message: SAID } as never }));
  assert.equal(answered, '/v1/config answered 403 PERMISSION_DENIED');
  assert.equal(safeMessage(googleRefusal('https://example.invalid/v1/config', 400, { error: { status: SAID } })), '/v1/config answered 400');
  assert.equal(safeMessage(operationRefusal('sign-in could not be set up', { code: 7, message: SAID } as never)), "sign-in could not be set up (Google's code 7)");
  const failed = Object.assign(new Error(`Command failed: ${SAID}`), { status: 1, stderr: `Error: ${SAID} (403)` });
  const command = safeMessage(commandRefusal('vercel', ['api', '/v10/projects/p/env', '--input', SAID], failed));
  assert.equal(command, 'vercel api /v10/projects/p/env failed (exit 1, HTTP 403)');
  clean(safeMessage(new Refusal('worded here')));
});

test('a refused sign-in says its status and nothing Firebase sent', () => {
  const echoed = { error: { message: `INVALID_PASSWORD ${SAID}` } };
  assert.throws(() => signedIn(400, echoed), thrown => {
    assert.equal(safeMessage(thrown), 'the test account could not sign in (status 400); run: pnpm smoke --setup');
    clean(`${(thrown as Error).message} ${(thrown as Error).stack}`);
    return true;
  });
  assert.throws(() => signedIn(400, echoed, 'node scripts/test-site-member.ts two'), /run: node scripts\/test-site-member\.ts two$/);
  assert.deepEqual(signedIn(200, { idToken: 'x' }), { idToken: 'x' });
});

test('the test account signs in through the status-only refusal', () => {
  const source = readFileSync(join(import.meta.dirname, 'test-session.ts'), 'utf8');
  assert.match(source, /return signedIn<Session>\(status, answer, fix\);/);
  assert.doesNotMatch(source, /answer\.error/);
});

test('the scripts that hold keys print a failure only through safeMessage', () => {
  for (const name of ['setup-test-branch.ts', 'provision-test-site.ts', 'publish-test-site.ts', 'smoke.ts']) {
    const source = readFileSync(join(import.meta.dirname, name), 'utf8');
    const raw = source.split('\n').filter(line => /console\.\w+\(.*(\.message|\.stderr|\.stdout|\.stack|\((thrown|error) as)/.test(line));
    assert.deepEqual(raw, [], name);
    assert.match(source, /safeMessage\((thrown|error)\)/, name);
  }
});
