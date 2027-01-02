// What the Voice adding page says (JUL-504), as a household member: that voice adding works, that it
// has stopped and what to do. The saved status the sync would write is invented and written beside
// the app. Emulators only: firestore.rules keep keepSync/status from the test site's account.
// The sign-in itself is tests/household/voice.e2e.ts.
import { expect, test } from 'e2e';

import { EMULATED } from '../../../../lib/firebase-project.ts';
import { STALE_AFTER } from '../../../../lib/shopping/keep.ts';
import { firestoreDocuments, setMembers, signIn, TODD } from '../tests/household/household.ts';

/** Writes keepSync/status, times as how long ago, as the sync (scripts/keep-sync.ts) would have. */
async function saved(lastSynced: number, needsPerson = false) {
  const at = (ago: number) => ({ stringValue: new Date(Date.now() - ago).toISOString() });
  const fields = { startedAt: at(7 * 24 * 60 * 60_000), lastSyncAt: at(lastSynced), needsPerson: { booleanValue: needsPerson } };
  const response = await fetch(`${firestoreDocuments()}/keepSync/status`, { method: 'PATCH', headers: { Authorization: 'Bearer owner' }, body: JSON.stringify({ fields }) });
  if (!response.ok) throw new Error(`Firestore answered ${response.status}`);
}

test('a household member sees whether voice adding works, and what to do when it has stopped', async ({ app, agent, screen, browser }) => {
  test.skip(!EMULATED, 'the saved status is invented on emulators');
  await setMembers(TODD);
  await saved(60_000);
  await signIn(browser, TODD);
  const status = screen.getByRole('status');

  await app.open('/recipes');
  await agent.act('Open Settings, then the Voice adding page.');
  await expect(status).toHaveText('Voice adding is working. Say “Hey Google, add oregano to my shopping list”.');
  await expect(screen.getByText('so that what you say to Google reaches the shopping list.', { exact: false })).toBeVisible();
  await expect(screen.getByText('This gives Julia’s server a key to your whole Google account', { exact: false })).toBeVisible();
  await app.screenshot('voice-adding-working');

  // Not yet three hours, and then more than three with nothing new written: the open page says so by itself.
  await saved(STALE_AFTER - 20_000);
  await expect(status).toHaveText(
    /^Voice adding has stopped: Julia has not checked Google Keep since \w{3},? \d{1,2}:\d{2}(\s[AP]M)?\. Until it works again, add things on the shopping list yourself, and tell your builder\.$/,
    { timeout: 150_000 },
  );
  await app.screenshot('voice-adding-stopped');

  await saved(60_000, true);
  await expect(status).toHaveText('Voice adding has stopped: Google has turned Julia away. Sign in again below to mend it. Until then, add things on the shopping list yourself.');
  await expect(screen.getByRole('button', { name: 'Download the sign-in file' })).toBeVisible();
  await app.screenshot('voice-adding-refused');
});
