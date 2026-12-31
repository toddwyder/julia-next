// BBC Good Food's tomato soup, whose "1.2 litres/2 pints hot vegetable stock" Julia once read with
// no unit, so that the page said "1⅕ vegetable stocks". On the live site the two copies already
// saved in the test household are looked at, and kept. On the change, where no saved copy is, the
// soup is read anew from its link.
import type { Steps } from '../../card-run.ts';
import { awaitReview, keepReviewed, pasteAndRead } from '../../card-run.ts';
import { LIVE } from '../../card-run-plan.ts';
import { call, password, signIn } from '../../test-session.ts';
import { FIREBASE_WEB_CONFIG } from '../../../lib/firebase-project.ts';

/** The copy read without the unit, and the one read with it. */
const COPIES = ['db031ed7', 'bc56bd86'];
const AMOUNT = { Original: /1(?:\.2|⅕) l\b/, Double: /2(?:\.4|½) l\b/, Half: /(?:0\.6|½) l\b/ } as const;

const flat = (text: string) => text.replace(/\s+/g, ' ').trim();

/** The saved copies' addresses, and the link the first was imported from. */
async function saved() {
  const { idToken } = await signIn(await password(false));
  const documents = `https://firestore.googleapis.com/v1/projects/${FIREBASE_WEB_CONFIG!.projectId}/databases/(default)/documents`;
  const { answer } = await call(`${documents}/testRecipes?pageSize=300`, { token: idToken });
  const found = COPIES.map(start => (answer.documents ?? []).find((one: { name: string }) => one.name.split('/').at(-1)!.startsWith(start)));
  if (found.some(one => !one)) throw new Error('A saved copy of the soup is not in the test household');
  return {
    ids: found.map(one => one.name.split('/').at(-1)!),
    link: /https:\/\/www\.bbcgoodfood\.com\/[\w/-]+/.exec(JSON.stringify(found[0].fields))?.[0],
  };
}

export default (async ({ page, base, see, say }) => {
  const { ids, link } = await saved();
  const addresses: string[] = [];
  if (base === LIVE) addresses.push(...ids.map(id => `${base}/recipes/${id}`));
  else {
    if (!link) throw new Error('The saved soup has no BBC Good Food link');
    await pasteAndRead(page, base, link);
    await awaitReview(page);
    await keepReviewed(page);
    addresses.push(page.url());
  }

  for (const [index, address] of addresses.entries()) {
    const copy = base === LIVE ? `saved copy ${COPIES[index]}` : 'new reading';
    for (const size of ['Original', 'Double', 'Half'] as const) {
      await page.goto(address);
      await page.getByTestId('recipe-title').waitFor();
      await page.getByRole('group', { name: 'Units' }).getByRole('button', { name: 'As written' }).click();
      if (size !== 'Original') await page.getByRole('group', { name: 'Servings' }).getByRole('button', { name: size }).click();
      const row = page.getByTestId('recipe-ingredients').first().locator('li', { hasText: 'vegetable stock' }).first();
      await row.waitFor();
      const shown = flat(await row.innerText());
      say(`  ${copy}, ${size.toLowerCase()}: ${shown}`);
      await see(`${copy}, ${size.toLowerCase()}: the stock is said in litres`, AMOUNT[size].test(shown));
    }
  }
}) satisfies Steps;
