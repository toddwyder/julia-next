// Asks each of the daily check's links for its page, the way Import does, and names the dead ones.
import { fetchRecipePage } from '../lib/fetch-recipe-page.ts';
import { judge, type Dead } from './daily-check-plan.ts';

export async function askLinks(links: readonly string[], options?: Parameters<typeof fetchRecipePage>[1]) {
  const dead: Dead[] = [];
  const unverified: Dead[] = [];
  for (const url of links) {
    const result = await fetchRecipePage(url, options);
    const verdict = judge(result);
    if (verdict === 'dead') dead.push({ url, why: 'the site answered "not found"' });
    if (verdict === 'unverified') unverified.push({ url, why: result.tried ?? `the site answered "${result.status}"` });
  }
  return { dead, unverified };
}
