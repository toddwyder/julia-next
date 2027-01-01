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

/** Writes what the sync (scripts/keep-sync.ts) would once it has taken the code. */
async function synced(codeAt: string) {
  const fields = { startedAt: { stringValue: codeAt }, lastSyncAt: { stringValue: new Date().toISOString() }, needsPerson: { booleanValue: false }, codeAt: { stringValue: codeAt } };
  const response = await fetch(`${firestoreDocuments()}/keepSync/status`, { method: 'PATCH', headers: OWNER, body: JSON.stringify({ fields }) });
  if (!response.ok) throw new Error(`Firestore answered ${response.status}`);
}

test('the sign-in the downloaded file brings back is left for the sync, and no other link is taken', { tags: ['household'] }, async ({ app, browser, screen }) => {
  await signIn(browser, TODD);
  await app.open('/settings');
  await screen.getByRole('link', { name: 'Voice adding' }).click();
  const download = screen.getByRole('button', { name: 'Download the sign-in file' });
  await expect(download).toBeVisible();
  await expect(screen.getByText('The window closes by itself. This gives Julia’s server a key to your whole Google account. To find your shopping list, the server has to download all your Keep notes each time it looks. It uses only the shopping list, and doesn’t save, show or change your other notes.')).toBeVisible();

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
  await synced(sentAt.stringValue);
  await expect(screen.getByText('Voice adding is working.', { exact: false })).toBeVisible();
  await app.screenshot('voice-working');
});
