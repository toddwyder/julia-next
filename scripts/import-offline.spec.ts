// A connection lost while Import waits for the bookmark button's page, on a PRODUCTION build. The
// dev server mounts every effect twice, which cleared the stuck "Reading" screen before any test
// could see it, so the e2e suite cannot stand in for this.
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:net';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';

import { startEmulators } from '../lib/firebase-emulators.ts';

const root = resolve(import.meta.dirname, '..');
const SITE = 'https://kitchen.example';
const MEMBER = 'todd@household.test';

let emulators: Awaited<ReturnType<typeof startEmulators>> | undefined;
let server: ChildProcess | undefined;
let julia = '';

const freePort = () => new Promise<number>(done => {
  const probe = createServer().listen(0, '127.0.0.1', () => {
    const { port } = probe.address() as { port: number };
    probe.close(() => done(port));
  });
});

test.beforeAll(async () => {
  test.setTimeout(600_000);
  emulators = await startEmulators();
  const env: NodeJS.ProcessEnv = { ...process.env, ...emulators.env };
  for (const name of ['GEMINI_API_KEY', 'AXIOM_TOKEN', 'AXIOM_DATASET', 'NEXT_PUBLIC_SENTRY_DSN']) delete env[name];
  execFileSync('pnpm', ['exec', 'next', 'build'], { cwd: root, env, stdio: 'pipe' });
  const port = await freePort();
  julia = `http://127.0.0.1:${port}`;
  server = spawn('pnpm', ['exec', 'next', 'start', '--hostname', '127.0.0.1', '--port', String(port)], { cwd: root, env, detached: true, stdio: 'ignore' });
  await expect.poll(() => fetch(`${julia}/api/health`).then(answer => answer.ok, () => false), { timeout: 60_000 }).toBe(true);
  const household = `http://${emulators.env.FIRESTORE_EMULATOR_HOST}/v1/projects/${emulators.env.NEXT_PUBLIC_EMULATOR_PROJECT_ID}/databases/(default)/documents/household/members`;
  const added = await fetch(household, {
    method: 'PATCH',
    headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields: { emails: { arrayValue: { values: [{ stringValue: MEMBER }] } } } }),
  });
  expect(added.ok).toBe(true);
});

test.afterAll(async () => {
  if (server?.pid) process.kill(-server.pid);
  await emulators?.stop();
});

test('a connection lost before the sent page is read ends the reading and is reported once back', async ({ context, page }) => {
  test.setTimeout(180_000);
  const reported: { action: string; code?: string }[] = [];
  let online = true;
  await context.route('**/api/recipe-events', route => {
    if (online) reported.push(route.request().postDataJSON());
    return route.continue();
  });
  await context.route(`${SITE}/**`, route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Kitchen</title><h1>Broth</h1>' }));

  await page.goto(`${julia}/settings/browser-button`);
  await page.waitForLoadState('networkidle');
  const [signIn] = await Promise.all([context.waitForEvent('page'), page.getByRole('button', { name: 'Sign in with Google' }).click()]);
  await signIn.waitForLoadState('load');
  // The emulator draws its account chooser before the chooser takes clicks.
  await expect(async () => {
    await signIn.locator('#add-account-button').click({ timeout: 2000 });
    await expect(signIn.locator('#email-input')).toBeVisible({ timeout: 2000 });
  }).toPass();
  await signIn.locator('#email-input').fill(MEMBER);
  await signIn.locator('#sign-in').click();
  const bookmark = decodeURIComponent((await page.locator('a[href^="javascript:"]').getAttribute('href'))!);
  const key = bookmark.match(/"([0-9a-f]{32})"/)![1];

  // A site that hears Julia ask for the page and never hands it over.
  const kitchen = await context.newPage();
  await kitchen.goto(`${SITE}/broth`);
  const [julias] = await Promise.all([context.waitForEvent('page'), kitchen.evaluate(address => {
    window.addEventListener('message', () => { document.title = 'asked'; });
    window.open(address, '_blank');
  }, `${julia}/recipes/import#clip=${encodeURIComponent(`${SITE}/broth`)}&key=${key}`)]);
  await kitchen.waitForFunction(() => document.title === 'asked');
  online = false;
  await context.setOffline(true);

  // Julia gives the site five seconds to hand the page over before she gives up on it.
  await expect(julias.getByRole('alert').filter({ hasText: 'Reading a link needs a connection.' })).toBeVisible({ timeout: 30_000 });
  await expect(julias.getByRole('button', { name: 'Stop' })).toBeHidden();
  await expect(julias.getByRole('button', { name: 'Read recipe' })).toBeEnabled();
  online = true;
  await context.setOffline(false);
  await expect.poll(() => reported.filter(event => event.action === 'clip')).toEqual([{ action: 'clip', outcome: 'turned-away', code: 'offline' }]);
});
