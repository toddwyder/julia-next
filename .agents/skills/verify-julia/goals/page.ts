// Signs the member in and opens a page of the site under test, and reads what a list on it says.
import { surfaceOf } from '@e2e-dev/web';
import { expect } from 'e2e';

import type { Session } from '../../../../scripts/test-session.ts';
import { member } from './copy.ts';
import { engine } from './site.ts';

export async function signedIn(app: { open: (path: string) => Promise<unknown> }, browser: { url: () => string | Promise<string> }, session: Session, path: string) {
  const commit = process.env.JULIA_GOALS_COMMIT;
  expect(commit, 'set JULIA_GOALS_COMMIT to the commit the site serves').toBeTruthy();
  await app.open('/');
  const page = surfaceOf(engine)!.page();
  const health = JSON.parse(await member.signInPage(page, new URL(await browser.url()).origin, session));
  console.log(`/api/health commit: ${health.commit}`);
  expect(health.commit).toBe(commit);
  await app.open(path);
  return {
    page,
    texts: (selector: string) => page.locator(selector).allTextContents().then(all => all.map(text => text.replace(/\s+/g, ' ').trim())),
  };
}
