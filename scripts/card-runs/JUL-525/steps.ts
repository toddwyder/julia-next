// The cookies Julia read on 31 December once without any of their gram weights and once with all of
// them. Each line's written weight shows on the review screen, and on the kept recipe at its own
// servings and doubled.
import type { Steps } from '../../card-run.ts';
import { awaitReview, keepReviewed, pasteAndRead } from '../../card-run.ts';

const LINK = 'https://sallysbakingaddiction.com/chewy-chocolate-chip-cookies/';
const LINES = [
  { what: /all-purpose flour/i, grams: 281 },
  { what: /unsalted butter/i, grams: 170 },
  { what: /brown sugar/i, grams: 150 },
  { what: /granulated sugar/i, grams: 100 },
  { what: /chocolate (chips|chunks)/i, grams: 225 },
];

const flat = (text: string) => text.replace(/\s+/g, ' ').trim();
const says = (text: string, grams: number) => new RegExp(`(?<![\\d.,])${grams} ?g(?![a-z])`, 'i').test(text);

export default (async ({ page, base, see, say }) => {
  await pasteAndRead(page, base, LINK);
  await awaitReview(page);
  const missing: number[] = [];
  for (const { what, grams } of LINES) {
    const line = page.locator('li', { has: page.getByRole('textbox') }).filter({ hasText: what }).first();
    await line.waitFor();
    // The written line above the fields always has the weight, so only what was read is looked at.
    const note = flat((await line.locator('p', { hasText: /^Note:/ }).allInnerTexts()).join(' '));
    say(`  review screen, ${grams} g: ${note || '(no note)'}`);
    if (!says(note, grams)) missing.push(grams);
  }
  await see(`review screen: every gram weight is in its line’s reading${missing.length ? ` (missing: ${missing.join(', ')} g)` : ''}`, !missing.length);

  await keepReviewed(page);
  const recipe = page.url();
  for (const [size, times] of [['Original', 1], ['Double', 2]] as const) {
    await page.goto(recipe);
    await page.getByTestId('recipe-title').waitFor();
    await page.getByRole('group', { name: 'Units' }).getByRole('button', { name: 'As written' }).click();
    if (size !== 'Original') await page.getByRole('group', { name: 'Servings' }).getByRole('button', { name: size }).click();
    const lost: number[] = [];
    for (const { what, grams } of LINES) {
      const row = page.getByTestId('recipe-ingredients').first().locator('li', { hasText: what }).first();
      await row.waitFor();
      const shown = flat(await row.innerText());
      say(`  kept recipe, ${size.toLowerCase()}, ${grams * times} g: ${shown}`);
      if (!says(shown, grams * times)) lost.push(grams * times);
    }
    await see(`kept recipe, ${size.toLowerCase()}: every gram weight is in its line${lost.length ? ` (missing: ${lost.join(', ')} g)` : ''}`, !lost.length);
  }
}) satisfies Steps;
