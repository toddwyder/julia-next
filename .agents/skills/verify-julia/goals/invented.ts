// The invented recipe the map's tests of the recipe page use, put into the test account's own small
// library with a reading, so that no AI is asked for one. Its amounts are worked out by hand below.
import { expect } from 'e2e';

import { recipeRecord } from '../../../../lib/recipe-record.js';
import { libraryFor } from '../../../../lib/test-household.ts';
import { testHousehold } from '../../../../scripts/smoke-household.ts';
import { testSession, testSite } from '../../../../scripts/test-session.ts';
import { database } from './reads.ts';
import { CONFIG, DOCUMENTS, MEMBER } from './site.ts';

export const member = testSession(CONFIG);
export const LIBRARY = libraryFor(MEMBER);
const EVERY = [LIBRARY.recipes, LIBRARY.shopping, LIBRARY.staples, LIBRARY.aisles, LIBRARY.aisleOrder];
const { keep, empty } = testHousehold(member.call, CONFIG.projectId);

export const TITLE = 'Invented Vrelkin Supper';
const INGREDIENTS = '2 cups zorbit\n1 teaspoon quillbax\n200 g vrelkin';
const STEPS = 'Warm the zorbit.\nStir in the quillbax and vrelkin.';
const READ = [['zorbit', 2, 'cup'], ['quillbax', 1, 'teaspoon'], ['vrelkin', 200, 'g']] as const;

/**
 * Keeps the invented recipe under `id` and answers with the database, and with `remove`, which empties
 * the test household to its seed and fails if any document left is not as it was.
 */
export async function invented(id: string) {
  const session = await member.signIn(await member.password(false));
  const token = session.idToken;
  const db = database(member.call, DOCUMENTS, token);
  const everything = async () => (await Promise.all(EVERY.map(collection => db.query(collection)))).flat();
  // What a run that died left behind goes first.
  await empty(token);
  const before = await everything();
  const recipe = recipeRecord(id, {
    title: TITLE, ingredients: INGREDIENTS, steps: STEPS, yield: '4',
    reading: {
      version: 1,
      ingredients: READ.map(([name, quantity, unit], line) => ({ id: name, line, quantity, unit, name, notes: null })),
      steps: [{ line: 0, uses: [{ ingredientId: 'zorbit', share: 1 }] }, { line: 1, uses: [{ ingredientId: 'quillbax', share: 1 }, { ingredientId: 'vrelkin', share: 1 }] }],
    },
  }, new Date().toISOString());
  await keep(token, LIBRARY.recipes, [recipe]);
  const written = (await db.get(`${LIBRARY.recipes}/${id}`)).updateTime;
  return {
    session, token, db, written,
    // Never refused for reads: what the run made is taken away again whatever the count.
    remove: () => testSite.cleaningUp(async () => {
      await empty(token);
      expect(await everything()).toEqual(before);
      console.log(`READS this test made: ${db.reads()}`);
    }),
  };
}
