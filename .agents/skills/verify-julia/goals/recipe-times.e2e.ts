// A recipe's total time and servings, typed in, changed, found and left out (JUL-538, #925). Each
// sentence is a goal in plain words; what is checked after it, on the screen and in the document the
// server holds, no AI judges. The recipes are invented and go into the agents' account.
import { expect, test } from 'e2e';
import { surfaceOf } from '@e2e-dev/web';

import { TEST_SITE_FIREBASE_CONFIG } from '../../../../lib/site.ts';
import { testSession } from '../../../../scripts/test-session.ts';
import { engine, URL_OF_SITE } from './site.ts';

const { call, password, signIn, signInPage } = testSession(TEST_SITE_FIREBASE_CONFIG);
const DOCUMENTS = `https://firestore.googleapis.com/v1/projects/${TEST_SITE_FIREBASE_CONFIG.projectId}/databases/(default)/documents`;

const QUICK = 'Invented Quick Toast';
const SLOW = 'Invented Slow Beans';
const UNTIMED = 'Invented Plain Salad';
const SEEDS = ['Smoke Test Tomato Soup', 'Smoke Test Carrot Bake'];
// The facts under a recipe's title, one line each, and the recipes the library lists.
const FACTS = '[data-testid="recipe-title"] ~ div > p';
const LISTED = 'ul[aria-label="Recipes"] li';

test('a recipe says its total time and servings', async ({ app, agent, screen, browser }) => {
  const session = await signIn(await password(false));
  const token = session.idToken;
  /** The document as the server holds it, which an unsaved write on this screen is not. */
  const stored = async (id: string) => {
    const { status, answer } = await call(`${DOCUMENTS}/testRecipes/${id}`, { token });
    expect(status).toBe(200);
    return { servings: answer.fields.yield?.stringValue, minutes: answer.fields.totalMinutes?.integerValue };
  };
  const indexed = async (id: string) => {
    const { answer } = await call(`${DOCUMENTS}/testRecipeIndex/all`, { token });
    expect(Object.keys(answer.fields.v.mapValue.fields)).toContain(id);
  };
  const title = screen.getByTestId('recipe-title');
  const facts = browser.locator(FACTS);
  const fact = (words: RegExp) => facts.filter({ hasText: words });
  const listed = browser.locator(LISTED);

  await app.open('/');
  const { commit } = JSON.parse(await signInPage(surfaceOf(engine).page(), URL_OF_SITE, session));
  if (process.env.JULIA_GOALS_COMMIT) expect(commit).toBe(process.env.JULIA_GOALS_COMMIT);
  await app.open('/recipes');
  // The two seeds and nothing left over from another run (`pnpm smoke --test-site --setup`).
  await expect(listed).toHaveCount(SEEDS.length);

  /** The page of the recipe a goal has just saved: its id, once the screen shows it. */
  const saved = async (name: string) => {
    await expect(screen.getByText(/Julia could not save/), 'the typed Save was refused').toHaveCount(0);
    await expect(title).toHaveText(name);
    return new URL(await browser.url()).pathname.split('/').at(-1)!;
  };
  /** What the page says after a reload, and what the server holds. */
  const says = async (id: string, name: string, servings?: string, minutes?: number) => {
    expect(await stored(id)).toEqual({ servings, minutes: minutes === undefined ? undefined : String(minutes) });
    await indexed(id);
    await browser.reload();
    await expect(title).toHaveText(name);
    if (servings) await expect(fact(new RegExp(`^Serves ${servings}$`))).toBeVisible();
    if (minutes) await expect(fact(new RegExp(`^${minutes} min$`))).toBeVisible();
    else await expect(fact(/\d+ min/)).toHaveCount(0);
  };

  // Sentence 2, typing one in; sentences 1 and 4 on what was typed.
  const typed = async (name: string, servings: string, time: string, minutes: number) => {
    await app.open('/recipes/new');
    await agent.act('Type in a new recipe with the title {title}, {servings} servings, a total time of {time}, the single ingredient {ingredient} and the single step {step}, then press Save Recipe.', {
      params: { title: name, servings, time, ingredient: '2 slices invented bread', step: 'Toast the invented bread.' },
    });
    const id = await saved(name);
    await says(id, name, servings, minutes);
    return id;
  };
  await typed(QUICK, '2', '20', 20);
  const slow = await typed(SLOW, '6', '1 h 30', 90);

  await app.open('/recipes/new');
  await agent.act('Type in a new recipe with the title {title}, the single ingredient {ingredient} and the single step {step}, leaving servings and total time empty, then press Save Recipe.', {
    params: { title: UNTIMED, ingredient: '1 invented lettuce', step: 'Wash the invented lettuce.' },
  });
  await says(await saved(UNTIMED), UNTIMED);

  // Sentence 4, on recipes that were never given a time.
  for (const seed of SEEDS) {
    await app.open('/recipes');
    await agent.act('Open the recipe titled {title} from the library.', { params: { title: seed } });
    const id = await saved(seed);
    expect((await stored(id)).minutes).toBeUndefined();
    await browser.reload();
    await expect(title).toHaveText(seed);
    await expect(fact(/\d+ min/)).toHaveCount(0);
  }

  // Sentence 3.
  await app.open('/recipes');
  await expect(listed).toHaveCount(SEEDS.length + 3);
  await agent.act('Show only the recipes that take under 30 minutes.');
  await expect(listed).toHaveCount(1);
  await expect(listed).toContainText(QUICK);

  // Sentence 2, changing both on Edit.
  await app.open(`/recipes/${slow}`);
  await agent.act('Open Edit on this recipe, change its servings to {servings} and its total time to {time}, and press Save.', {
    params: { servings: '8', time: '2 h' },
  });
  await expect(screen.getByRole('heading', 'Edit the recipe')).toHaveCount(0);
  await expect(fact(/^120 min$/)).toBeVisible();
  await says(slow, SLOW, '8', 120);
});
