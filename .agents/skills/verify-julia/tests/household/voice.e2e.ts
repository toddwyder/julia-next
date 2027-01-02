import { test } from '@e2e-dev/web';
import { expect } from 'e2e';

import { TODD, firestoreDocuments, resetHousehold, signIn } from './household';

const OWNER = { Authorization: 'Bearer owner' };

test.beforeEach(async () => {
  await resetHousehold();
});

/** The sign-in code waiting for the sync, as the server would read it. */
async function waiting() {
  const response = await fetch(`${firestoreDocuments()}/keepSignIn/pending`, { headers: OWNER });
  return response.ok ? (await response.json()).fields : null;
}

/** Writes what the sync (scripts/keep-sync.ts) would once it has taken the code, its last good check then. */
async function synced(codeAt: string, lastSynced = new Date().toISOString(), needsPerson = false) {
  const fields = { startedAt: { stringValue: codeAt }, lastSyncAt: { stringValue: lastSynced }, needsPerson: { booleanValue: needsPerson }, codeAt: { stringValue: codeAt } };
  const response = await fetch(`${firestoreDocuments()}/keepSync/status`, { method: 'PATCH', headers: OWNER, body: JSON.stringify({ fields }) });
  if (!response.ok) throw new Error(`Firestore answered ${response.status}`);
}

test('the sign-in the downloaded file brings back is left for the sync, and no other link is taken', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await signIn(browser, TODD);
  await app.open('/settings');
  await screen.getByRole('link', { name: 'Voice adding' }).click();
  const download = screen.getByRole('button', { name: 'Download the sign-in file' });
  await expect(download).toBeVisible();

  await app.open('/recipes');
  await app.open('/settings/voice#code=oauth2_4%2Fplanted&nonce=someone-else');
  await expect(screen.getByText('This sign-in did not come from a file downloaded in this browser.', { exact: false })).toBeVisible();
  expect(await waiting()).toBeNull();

  await download.click();
  const nonce = await browser.evaluate(() => window.localStorage.getItem('julia.keep-sign-in.v1'));
  await app.open('/recipes');
  await app.open(`/settings/voice#code=oauth2_4%2Fmine&nonce=${nonce}`);
  await expect.poll(async () => (await waiting())?.code.stringValue).toBe('oauth2_4/mine');
  expect(await browser.evaluate(() => window.location.hash)).toBe('');
  const { email, sentAt } = await waiting();
  expect(email.stringValue).toBe(TODD);
  // The sign-in is taken, and the check after it fails: the page must not go on saying it is checking.
  const ago = (hours: number) => new Date(Date.now() - hours * 60 * 60_000).toISOString();
  await synced(sentAt.stringValue, ago(1), true);
  await expect(screen.getByText('Voice adding has stopped: Julia needs a new sign-in.', { exact: false })).toBeVisible();
  await synced(sentAt.stringValue, ago(4));
  await expect(screen.getByText('Voice adding has stopped: Julia has not checked Google Keep since', { exact: false })).toBeVisible();
  await synced(sentAt.stringValue);
  await expect(screen.getByText('Voice adding is working.', { exact: false })).toBeVisible();
  await app.screenshot('voice-working');
});
