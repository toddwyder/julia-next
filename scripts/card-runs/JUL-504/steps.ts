// The Voice adding page says what the server downloads to find the shopping list (the Chief of
// Staff's sentence). A household reads it in the instructions; a preview, which has none, under
// "This works only on the real site."
import type { Steps } from '../../card-run.ts';

const SENTENCE = 'This gives Julia’s server a key to your whole Google account. To find your shopping list, the server has to download all your Keep notes each time it looks. It uses only the shopping list, and doesn’t save, show or change your other notes.';

export default (async ({ page, base, see, say }) => {
  await page.goto(`${base}/settings/voice`);
  const hint = page.locator('main p', { hasText: 'This gives Julia’s server a key' });
  await hint.waitFor({ timeout: 30_000 }).catch(() => {});
  const seen = await hint.count() ? (await hint.innerText()).replace(/\s+/g, ' ').trim() : 'no such line';
  say(`  the page says: ${seen}`);
  await see('the Voice adding page says what the server downloads', seen.endsWith(SENTENCE), 'opened Settings, Voice adding', seen);
}) satisfies Steps;
