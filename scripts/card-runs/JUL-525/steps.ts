// BBC Good Food's tomato soup, whose "1.2 litres/2 pints hot vegetable stock" Julia once read with
// no unit, so that the page said "1⅕ vegetable stocks". Its stock is said twice around a slash, and
// so are its tomatoes, "1-1.25kg/2lb 4oz-2lb 12oz", which left a stray slash. On the live site
// the two copies already saved in the test household are looked at, and kept. On the change, which
// cannot open those, the soup is read anew from its link.
import type { Steps } from '../../card-run.ts';
import { awaitReview, keepReviewed, pasteAndRead } from '../../card-run.ts';
import { LIVE } from '../../card-run-plan.ts';
import { call, password, signIn } from '../../test-session.ts';
import { FIREBASE_WEB_CONFIG } from '../../../lib/firebase-project.ts';

/** The copy read without the unit, and the one read with it. */
const COPIES = ['db031ed7', 'bc56bd86'];
// A reading writes the unit as "l", "liter" or "litre". The amount opens the row: a note's litres do not count.
const AMOUNT = { Original: /^1(?:\.2|⅕) (?:l|lit(?:er|re)s?)\b/, Double: /^2(?:\.4|½) (?:l|lit(?:er|re)s?)\b/, Half: /^(?:0\.6|½) (?:l|lit(?:er|re)s?)\b/ } as const;

const TOMATOES = { Original: /1\s?[-–]\s?1¼ kg/, Double: /2\s?[-–]\s?2½ kg/, Half: /(?:½|0\.5)\s?[-–]\s?(?:⅝|0\.63) kg/ } as const;
/** What each system says at double, and must not: the other system's figure, or a slash before one. */
const CHOSEN = {
  Metric: { stock: /2,400 ml/, tomatoes: /2,000\s?[-–]\s?2,500 g/, other: /pint|\blb\b|\/\s*\d/ },
  Imperial: { stock: /4 pints|cups/, tomatoes: /4 lb 6½ oz\s?[-–]\s?5 lb 8 oz/, other: /\d\s?(?:ml|kg|l\b|litres?)|\/\s*\d/ },
} as const;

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
    const views = [['As written', 'Original'], ['As written', 'Double'], ['As written', 'Half'], ['Metric', 'Double'], ['Imperial', 'Double']] as const;
    for (const [units, size] of views) {
      await page.goto(address);
      await page.getByTestId('recipe-title').waitFor();
      await page.getByRole('group', { name: 'Units' }).getByRole('button', { name: units }).click();
      if (size !== 'Original') await page.getByRole('group', { name: 'Servings' }).getByRole('button', { name: size }).click();
      const said = async (food: string) => {
        const row = page.getByTestId('recipe-ingredients').first().locator('li', { hasText: food, hasNotText: 'purée' }).first();
        await row.waitFor();
        await row.scrollIntoViewIfNeeded();
        return flat(await row.innerText());
      };
      const stock = await said('vegetable stock');
      const tomatoes = await said('tomato');
      const view = `${copy}, ${units.toLowerCase()}, ${size.toLowerCase()}`;
      say(`  ${view}: ${stock} | ${tomatoes}`);
      if (units === 'As written') {
        await see(`${view}: the stock is said in litres`, AMOUNT[size].test(stock));
        await see(`${view}: the tomatoes' range is in the amount's place, with no stray slash`, TOMATOES[size].test(tomatoes) && !/\/\s*\d\s?lb|1\.25\s?kg/.test(tomatoes));
      } else {
        const chosen = CHOSEN[units];
        await see(`${view}: the stock is said once`, chosen.stock.test(stock) && !chosen.other.test(stock));
        await see(`${view}: the tomatoes are said once`, chosen.tomatoes.test(tomatoes) && !chosen.other.test(tomatoes));
      }
    }
  }
}) satisfies Steps;
