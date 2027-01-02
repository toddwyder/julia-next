// What the Voice adding page says (JUL-504), as a household member: that voice adding is not working
// yet, that it works, that it has stopped and what to do. The saved status the sync would write is invented and written beside
// the app, and what was there before is put back. The sign-in itself is tests/household/voice.e2e.ts.
//
// On emulators the member is Todd. On the test site it is the made-up member of
// scripts/test-site-member.ts: firestore.rules keep keepSync/status from the test account.
import { expect, test } from 'e2e';
import { surfaceOf } from '@e2e-dev/web';

import { EMULATED, FIRESTORE_ORIGIN } from '../../../../lib/firebase-project.ts';
import { TEST_SITE_FIREBASE_CONFIG } from '../../../../lib/site.ts';
import { accessToken } from '../../../../scripts/firebase-session.mjs';
import { testSession, testSite, testSiteMember } from '../../../../scripts/test-session.ts';
import { setMembers, signIn, TODD } from '../tests/household/household.ts';
import { CONFIG, engine } from './site.ts';

// Off the emulators this is the test site's project by name, so no setting can point the writes elsewhere.
const PROJECT = EMULATED ? CONFIG.projectId : TEST_SITE_FIREBASE_CONFIG.projectId;
const STATUS = `${FIRESTORE_ORIGIN}/v1/projects/${PROJECT}/databases/(default)/documents/keepSync/status`;
// What is expected is said here and not asked of Julia's own code: how long a good check holds, and
// that only the real Julia, which the emulators stand in for, offers the sign-in.
const THREE_HOURS = 3 * 60 * 60_000;
const SIGN_IN_SHOWS = EMULATED;

test('a household member sees whether voice adding works, and what to do when it has stopped', async ({ app, agent, screen, browser }) => {
  const token = EMULATED ? 'owner' : await accessToken();
  const { call } = testSession(CONFIG);
  const admin = async (method = 'GET', body?: unknown) => {
    const { status, answer } = await call(STATUS, { method, token, body });
    if (status !== 200 && !(method === 'GET' && status === 404)) throw new Error(`the database answered ${status} to ${method}`);
    return status === 200 ? answer : undefined;
  };
  /** Writes the status, times as how long ago, as the sync (scripts/keep-sync.ts) would have. Returns the last check's time. */
  const saved = async (lastSynced: number, needsPerson = false) => {
    const at = (ago: number) => new Date(Date.now() - ago).toISOString();
    const checked = at(lastSynced);
    await admin('PATCH', { fields: { startedAt: { stringValue: at(7 * 24 * 60 * 60_000) }, lastSyncAt: { stringValue: checked }, needsPerson: { booleanValue: needsPerson } } });
    return checked;
  };
  const status = screen.getByRole('status');

  // The page's own reads of the test site, which nothing here sees, are counted for it.
  if (!EMULATED) {
    await testSite.start(20);
    await testSite.appReads(10);
  }
  const before = await admin();
  try {
    await admin('DELETE');
    if (EMULATED) {
      await setMembers(TODD);
      await signIn(browser, TODD, '/settings');
    } else {
      const commit = process.env.JULIA_GOALS_COMMIT;
      expect(commit, 'set JULIA_GOALS_COMMIT to the commit the site serves').toBeTruthy();
      const member = testSession(TEST_SITE_FIREBASE_CONFIG, testSiteMember('one'));
      const session = await member.signIn(await member.password(false));
      await app.open('/');
      const health = JSON.parse(await member.signInPage(surfaceOf(engine).page(), new URL(await browser.url()).origin, session));
      expect(health.commit).toBe(commit);
    }

    await app.open('/settings');
    await agent.act('Open the Voice adding page.');
    // Nothing saved yet.
    await expect(status).toHaveText(`Voice adding is not working yet.${SIGN_IN_SHOWS ? ' Sign in below to start it.' : ''}`);
    await app.screenshot('voice-adding-not-yet');

    const working = 'Voice adding is working. Say “Hey Google, add oregano to my shopping list”.';
    await saved(60_000);
    await expect(status).toHaveText(working);
    await expect(screen.getByText('so that what you say to Google reaches the shopping list.', { exact: false })).toBeVisible();
    await expect(screen.getByText('This gives Julia’s server a key to your whole Google account', { exact: false })).toBeVisible();
    const download = screen.getByRole('button', { name: 'Download the sign-in file' });
    if (SIGN_IN_SHOWS) await expect(download).toBeVisible();
    else {
      await expect(screen.getByText('This works only on the real site.')).toBeVisible();
      await expect(download).toHaveCount(0);
    }
    await app.screenshot('voice-adding-working');

    await saved(60_000, true);
    await expect(status).toHaveText('Voice adding has stopped: Julia needs a new sign-in. Sign in again below to mend it. Until then, add things on the shopping list yourself.');
    await app.screenshot('voice-adding-needs-sign-in');

    // Not yet three hours: working again, which shows the page has this status. Then more than three
    // with nothing new written: the open page says so by itself.
    const checked = await saved(THREE_HOURS - 20_000);
    await expect(status).toHaveText(working);
    // The planted time, said in this browser's own language and time zone.
    const when = await browser.evaluate((iso) => new Date(iso).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' }), checked);
    await expect(status).toHaveText(
      `Voice adding has stopped: Julia has not checked Google Keep since ${when}. Until it works again, add things on the shopping list yourself, and tell your builder.`,
      { timeout: 150_000 },
    );
    await app.screenshot('voice-adding-stopped');
  } finally {
    await testSite.cleaningUp(async () => {
      if (before) await admin('PATCH', { fields: before.fields });
      else await admin('DELETE');
    });
  }
});
