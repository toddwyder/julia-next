// The recipe the map's tests of the recipe page use: an exact copy of a real one (goals/real.ts) with
// cups, teaspoons and a weight, for four, put into the test account's own small library. It carries its
// reading, so no AI is asked for one.
import { isDeepStrictEqual } from 'node:util';

import { expect } from 'e2e';

import { libraryFor } from '../../../../lib/test-household.ts';
import { testHousehold } from '../../../../scripts/smoke-household.ts';
import { testSession, testSite } from '../../../../scripts/test-session.ts';
import { database } from './reads.ts';
import { real } from './real.ts';
import { CONFIG, DOCUMENTS, MEMBER } from './site.ts';

export const member = testSession(CONFIG);
export const LIBRARY = libraryFor(MEMBER);
const EVERY = [LIBRARY.recipes, LIBRARY.shopping, LIBRARY.staples, LIBRARY.aisles, LIBRARY.aisleOrder];
const { keepRecipe, empty } = testHousehold(member.call, CONFIG.projectId);

/**
 * Keeps the copy under its own id and answers with the database, and with `remove`, which empties
 * the test household to its seed and fails if any document left is not as it was.
 */
export async function cookingCopy() {
  const copy = real('cup-teaspoon-and-weight-serves-4');
  const session = await member.signIn(await member.password(false));
  const token = session.idToken;
  const db = database(member.call, DOCUMENTS, token);
  const everything = async () => (await Promise.all(EVERY.map(collection => db.query(collection)))).flat();
  // What a run that died left behind goes first.
  await empty(token);
  const before = await everything();
  await keepRecipe(token, copy.document);
  const written = (await db.get(`${LIBRARY.recipes}/${copy.id}`)).updateTime;
  return {
    ...copy, session, token, db, written,
    // Never refused for reads: what the run made is taken away again whatever the count.
    remove: () => testSite.cleaningUp(async () => {
      await empty(token);
      expect(isDeepStrictEqual(await everything(), before), 'the test household is not as it was').toBe(true);
      console.log(`READS this test made: ${db.reads()}`);
    }),
  };
}
