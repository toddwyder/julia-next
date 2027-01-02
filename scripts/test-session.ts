// The test household's signed-in browser, for `pnpm smoke` and a card's run on the live site.
// Google blocks automated browsers, so the password account is signed in by writing what the
// Firebase SDK keeps in the browser. `testSession` does the same on another project, for the test
// site (JUL-511). A failure here says nothing Firebase sent: it can repeat the password.
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { Page } from 'playwright';

import { AUTH_ORIGIN, EMULATED, FIRESTORE_ORIGIN, jobConfig } from '../lib/firebase-project.ts';
import { TEST_SITE_FIREBASE_CONFIG } from '../lib/site.ts';
import { TEST_EMAIL } from '../lib/test-household.ts';
import { testSiteDoor } from './doorway.ts';
import { Refusal, signedIn } from './safe-error.ts';

export type Session = { idToken: string; refreshToken: string; localId: string };

/**
 * A made-up member of the household on the test site's project (JUL-547), made there by
 * `node scripts/test-site-member.ts`. It is nobody on any other project.
 */
export const testSiteMember = (name: 'one' | 'two') => `julia-member-${name}@julia-test.invalid`;

/** What `call` reads of the test site, held to the day's budget (scripts/doorway.ts). */
export const testSite = testSiteDoor();

/** The calls, the kept password and the sign-in of the test account, or of `email`, on that project. */
export function testSession(config: { apiKey: string; projectId: string }, email = TEST_EMAIL) {
  if (email !== TEST_EMAIL && config.projectId !== TEST_SITE_FIREBASE_CONFIG.projectId) {
    throw new Refusal(`refused: only the test account signs in to ${config.projectId}`);
  }
  /** The command that puts this account, on this project, right again. */
  const fix = email !== TEST_EMAIL ? `node scripts/test-site-member.ts ${email.split('@')[0].split('-').at(-1)}`
    : config.projectId === TEST_SITE_FIREBASE_CONFIG.projectId ? 'pnpm smoke --test-site --setup' : 'pnpm smoke --setup';

  async function call(url: string, { method = 'GET', token, body }: { method?: string; token?: string; body?: unknown } = {}) {
    const metered = !EMULATED && url.startsWith(`${FIRESTORE_ORIGIN}/v1/projects/${TEST_SITE_FIREBASE_CONFIG.projectId}/`)
      && (method === 'GET' || /:run(Query|AggregationQuery)$/.test(url));
    if (metered) await testSite.allow();
    const response = await fetch(url, {
      // Nothing sent here, a password or a token, follows a redirect.
      method, redirect: 'error', signal: AbortSignal.timeout(30_000),
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}`, ...(EMULATED ? {} : { 'x-goog-user-project': config.projectId }) } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const answer = await response.json().catch(() => ({})) as any;
    if (metered) await testSite.read(url, method, answer);
    return { status: response.status, answer };
  }

  /** The kept password. Only `pnpm smoke --setup` (a made-up member's: `test-site-member.ts`) may make one, when none is kept. */
  async function password(make: boolean): Promise<string> {
    const folder = join(homedir(), '.local/state/julia-secrets');
    // An emulator run never reads or replaces the live one.
    const own = EMULATED ? 'test-household-emulator' : config.projectId === TEST_SITE_FIREBASE_CONFIG.projectId ? `test-household-${config.projectId}` : 'test-household';
    const file = join(folder, email === TEST_EMAIL ? own : `test-site-${email.split('@')[0]}`);
    const kept = await readFile(file, 'utf8').then(text => text.trim(), error => {
      if (error.code === 'ENOENT') return '';
      throw error;
    });
    if (!make && !kept) throw new Refusal(`there is no password in ${file}; run: ${fix}`);
    const secret = kept || randomBytes(24).toString('base64url');
    await mkdir(folder, { recursive: true, mode: 0o700 });
    await chmod(folder, 0o700);
    // Kept before the account is given it, so the account never has a password nobody holds.
    if (!kept) await writeFile(file, `${secret}\n`, { mode: 0o600 });
    await chmod(file, 0o600);
    return secret;
  }

  async function signIn(secret: string): Promise<Session> {
    const { status, answer } = await call(`${AUTH_ORIGIN}/v1/accounts:signInWithPassword?key=${config.apiKey}`, { method: 'POST', body: { email, password: secret, returnSecureToken: true } });
    return signedIn<Session>(status, answer, fix);
  }

  /**
   * Signs the page in at `base`, which must serve /api/health without redirecting. Playwright's debug
   * logging prints every value sent to the browser, so the caller's DEBUG settings are dropped.
   */
  async function signInPage(page: Page, base: string, session: Session): Promise<string> {
    for (const name of ['DEBUG', 'DEBUG_FILE', 'PWDEBUG']) delete process.env[name];
    const response = await page.goto(`${base}/api/health`);
    // The session is written only on the address that was checked, never where it redirects to.
    if (response?.request().redirectedFrom()) throw new Refusal('/api/health redirected, so nobody was signed in');
    const health = await response!.text();
    const entry = {
      fbase_key: `firebase:authUser:${config.apiKey}:[DEFAULT]`,
      value: {
        uid: session.localId, email, emailVerified: true, isAnonymous: false, apiKey: config.apiKey, appName: '[DEFAULT]',
        providerData: [{ providerId: 'password', uid: email, email }],
        stsTokenManager: { refreshToken: session.refreshToken, accessToken: session.idToken, expirationTime: Date.now() + 3_500_000 },
      },
    };
    await page.evaluate(({ entry, origin }) => new Promise<void>((done, fail) => {
      if (location.origin !== origin) return fail(new Error(`the page is on ${location.origin}`));
      const request = indexedDB.open('firebaseLocalStorageDb', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('firebaseLocalStorage', { keyPath: 'fbase_key' });
      request.onerror = () => fail(request.error);
      request.onsuccess = () => {
        const write = request.result.transaction('firebaseLocalStorage', 'readwrite');
        write.objectStore('firebaseLocalStorage').put(entry);
        write.oncomplete = () => { request.result.close(); done(); };
        write.onerror = () => fail(write.error);
      };
    }), { entry, origin: base });
    return health;
  }

  return { call, password, signIn, signInPage };
}

// The test household on the live site and live-check's previews, which are on the household's project.
export const { call, password, signIn, signInPage } = testSession(jobConfig('live-check'));
