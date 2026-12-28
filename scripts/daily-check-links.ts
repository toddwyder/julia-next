// Asks each of the daily check's links for its page, the way Import does, and names the dead ones,
// and says when the reader refuses Julia's key. Either would otherwise read as a site blocking Julia.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

import { fetchRecipePage } from '../lib/fetch-recipe-page.ts';
import { readerKeyRefused } from '../lib/reader-key.ts';
import { isGone, type Dead } from './daily-check-plan.ts';

/** Without the key a refused site's "not found" may go unseen; the live run then has to say it. */
export async function useReaderKey(): Promise<void> {
  if (process.env.JINA_API_KEY) return;
  try {
    const { stdout } = await promisify(execFile)('op', ['item', 'get', 'Jina', '--vault', 'Moneypenny', '--fields', 'credential', '--reveal'], { timeout: 60_000 });
    if (stdout.trim()) process.env.JINA_API_KEY = stdout.trim();
  } catch {
    console.log('The reader’s key could not be read from 1Password, so a dead link on a site that refuses Julia may be missed here.');
  }
}

export async function askLinks(links: readonly string[], options?: Parameters<typeof fetchRecipePage>[1]): Promise<{ dead: Dead[]; keyRefused: boolean }> {
  const dead: Dead[] = [];
  let keyRefused = false;
  for (const url of links) {
    const result = await fetchRecipePage(url, options);
    keyRefused ||= readerKeyRefused(result.tried);
    if (isGone(result)) dead.push({ url, why: result.tried ?? 'the site answered "not found"' });
  }
  return { dead, keyRefused };
}
