// A recipe's total time and servings (JUL-538), seen by the test account of
// `pnpm smoke`, in its own small library (lib/test-household.ts). Each sentence is a goal in plain
// words, and no AI judges the checks: a recipe's time and servings on its page after a reload and in
// the documents the server holds; the under-30 list against those documents, without a reload.
//
// The run starts from smoke's seed and the copies of real recipes (goals/real.ts), and fails if any
// document of the test household but its own is not, at the end, as it was.
import { isDeepStrictEqual } from 'node:util';

import { expect, test } from 'e2e';
import { surfaceOf } from '@e2e-dev/web';

import { indexFor } from '../../../../lib/test-household.ts';
import { SEED, testHousehold } from '../../../../scripts/smoke-household.ts';
import { testSession, testSite } from '../../../../scripts/test-session.ts';
import { database, type Document, same, writtenAt } from './reads.ts';
import { real } from './real.ts';
import { savedImport, savedReading } from './saved-import.ts';
import { CONFIG, DOCUMENTS, engine } from './site.ts';

const { call, password, signIn, signInPage } = testSession(CONFIG);
const { keepRecipe, empty } = testHousehold(call, CONFIG.projectId);
// Named outright and not asked of libraryFor, as the app is: the test says where they must land.
const RECIPES = 'testRecipes';
const EVERY = ['testRecipes', 'testShopping', 'testStaples', 'testAisles', 'testAisleOrder'];

// What this run types in, and the link it pastes: one public page, whose answer is saved-import.ts.
const QUICK = 'Invented Quick Toast';
const SLOW = 'Invented Slow Beans';
const UNTIMED = 'Invented Plain Salad';
const LINK = 'https://www.recipetineats.com/chicken-fajitas/';
// The library it starts with, beside smoke's seed: real recipes (goals/real.ts) with a time under
// 30 minutes, with one over, and with neither time nor servings.
const READY = real('under-30-minutes-with-servings');
const LONG = real('over-30-minutes-with-servings');
const BARE = real('no-time-and-no-servings');
// The facts under a recipe's title, one line each, and the recipes the library lists.
const FACTS = '[data-testid="recipe-title"] ~ div > p';
const LISTED = 'ul[aria-label="Recipes"] li';

type Held = { id: string; minutes?: number; servings?: string; read: boolean; changed: string };

test('a household member sees, types, changes and finds total times', async ({ app, agent, screen, browser }) => {
  const commit = process.env.JULIA_GOALS_COMMIT;
  expect(commit, 'set JULIA_GOALS_COMMIT to the commit the site serves').toBeTruthy();
  const session = await signIn(await password(false));
  const token = session.idToken;

  const held = (document: Document): Held => ({
    id: document.name.split('/').at(-1),
    minutes: document.fields.totalMinutes && Number(document.fields.totalMinutes.integerValue),
    servings: document.fields.yield?.stringValue,
    read: Boolean(document.fields.reading),
    changed: document.updateTime,
  });
  const db = database(call, DOCUMENTS, token);
  const everything = async () => (await Promise.all(EVERY.map(collection => db.query(collection)))).flat();
  /** One document, which an unsaved write on this screen is not. */
  const stored = async (id: string) => held(await db.get(`${RECIPES}/${id}`));
  const indexed = async (id: string) => expect(Object.hasOwn(writtenAt(await db.get(`${indexFor(RECIPES)}/all`)), id)).toBe(true);

  // The recipes this run put in or made, by id: a copy's title may be anything.
  const made = new Set([READY.id, LONG.id, BARE.id]);

  const title = screen.getByTestId('recipe-title');
  const facts = browser.locator(FACTS);
  const fact = (words: RegExp) => facts.filter({ hasText: words });
  /** The page of the recipe a goal has just opened or saved: its id, once the screen shows it. */
  const shownId = async (name?: string) => {
    await expect(screen.getByText(/Julia could not (save|keep)/), 'the Save was refused').toHaveCount(0);
    await expect(browser).toHaveURL(/\/recipes\/(?!new$|import$)[^/]+$/, { timeout: 60_000 });
    // A copy's title and id are private, so a failure here says neither.
    if (name !== undefined) await same(() => surfaceOf(engine).page().locator('[data-testid="recipe-title"]').allTextContents(), [name], 'the page does not show the recipe that was asked for');
    else await expect(title).toBeVisible();
    const id = new URL(await browser.url()).pathname.split('/').at(-1)!;
    made.add(id);
    return id;
  };
  /** The time and servings the screen shows after a reload. */
  const shows = async (minutes?: number, servings?: string) => {
    await browser.reload();
    await expect(title).toBeVisible();
    if (servings) await expect(fact(new RegExp(`^Serves ${servings}$`))).toBeVisible();
    if (minutes) await expect(fact(new RegExp(`^${minutes} min$`))).toBeVisible();
    else await expect(fact(/\d+ min/)).toHaveCount(0);
  };

  await app.open('/');
  const health = JSON.parse(await signInPage(surfaceOf(engine).page(), new URL(await browser.url()).origin, session));
  console.log(`/api/health commit: ${health.commit}`);
  expect(health.commit).toBe(commit);

  // What a run that died left behind goes first. BARE has no time and no servings to write.
  await empty(token);
  const before = await everything();
  expect(before.map(one => one.name.split('/').at(-1))).toEqual(expect.arrayContaining(Object.values(SEED).flat().map(one => one.id)));
  try {
    for (const copy of [READY, LONG, BARE]) await keepRecipe(token, copy.document);

    // Sentences 1 and 4, on recipes the library already holds.
    for (const saved of [READY, BARE]) {
      const { changed } = await stored(saved.id);
      await app.open('/recipes');
      await agent.act('Search the library for {title}, then open the recipe with exactly that title.', { params: { title: saved.title } });
      expect(await shownId(saved.title) === saved.id, 'another recipe of that title was opened').toBe(true);
      await shows(saved.minutes, saved.servings);
      expect((await stored(saved.id)).changed).toBe(changed);
    }

    // Sentence 1, a recipe whose time comes with its link. The browser answers the import and its reading
    // itself (saved-import.ts): the real ones are `pnpm live-check`'s, and a busy AI would stop this goal.
    const answered: string[] = [];
    for (const [path, json] of [['recipe-import', savedImport(LINK)], ['recipe-reading', savedReading]] as const) {
      await browser.route({ method: 'POST', url: `**/api/${path}` }, async route => {
        answered.push(path);
        // The recorded step ends on "Julia is reading it…", so the reading takes a moment, as a real one does.
        if (path === 'recipe-reading') await new Promise(done => setTimeout(done, 5_000));
        await route.fulfill({ json });
      });
    }
    await app.open('/recipes/import');
    await agent.act('Paste the link {link} and press Read recipe once.', { params: { link: LINK } });
    // The reading is waited for here: an agent may not wait by a tool of its own.
    await expect(screen.getByRole('heading', 'Check the recipe')).toBeVisible({ timeout: 60_000 });
    await expect(screen.getByText(/Julia is reading it/)).toHaveCount(0, { timeout: 180_000 });
    await agent.act('Press Keep once.');
    const imported = await stored(await shownId());
    // Both came from the saved answers, and the reading was kept with the recipe.
    expect([answered, imported.minutes, imported.read]).toEqual([['recipe-import', 'recipe-reading'], 30, true]);
    await indexed(imported.id);
    await shows(imported.minutes);

    // Sentence 2, typing one in; sentence 1 on what was typed.
    const typed = async (name: string, servings: string, time: string, minutes: number) => {
      await app.open('/recipes/new');
      await agent.act('Type in a new recipe with the title {title}, {servings} servings, a total time of {time}, the single ingredient {ingredient} and the single step {step}, then press Save Recipe.', {
        params: { title: name, servings, time, ingredient: '2 slices invented bread', step: 'Toast the invented bread.' },
      });
      const id = await shownId(name);
      const document = await stored(id);
      expect([document.minutes, document.servings]).toEqual([minutes, servings]);
      await indexed(id);
      await shows(minutes, servings);
      return id;
    };
    await typed(QUICK, '2', '20', 20);
    const slow = await typed(SLOW, '6', '1 h 30', 90);

    // Sentence 4, on a recipe typed in with neither.
    await app.open('/recipes/new');
    await agent.act('Type in a new recipe with the title {title}, the single ingredient {ingredient} and the single step {step}, leaving servings and total time empty, then press Save Recipe.', {
      params: { title: UNTIMED, ingredient: '1 invented lettuce', step: 'Wash the invented lettuce.' },
    });
    const untimed = await shownId(UNTIMED);
    const plain = await stored(untimed);
    expect([plain.minutes, plain.servings]).toEqual([undefined, undefined]);
    await indexed(untimed);
    await shows();

    // Sentence 2, changing both on Edit.
    await app.open(`/recipes/${slow}`);
    await agent.act('Open Edit on this recipe, change its servings to {servings} and its total time to {time}, and press Save.', {
      params: { servings: '8', time: '2 h' },
    });
    await expect(screen.getByRole('heading', 'Edit the recipe')).toHaveCount(0);
    const edited = await stored(slow);
    expect([edited.minutes, edited.servings]).toEqual([120, '8']);
    await shows(120, '8');

    // Sentence 3: exactly the recipes whose stored documents say under 30 minutes.
    const quickOnes = (await db.query(RECIPES, { where: [['totalMinutes', 'LESS_THAN', 30]] })).map(one => held(one).id).sort();
    await app.open('/recipes');
    await expect.poll(() => browser.locator(LISTED).count()).toBeGreaterThan(quickOnes.length);
    await agent.act('Show only the recipes that take under 30 minutes.');
    await expect(browser.locator(LISTED)).toHaveCount(quickOnes.length);
    const listed = await browser.evaluate(() => [...document.querySelectorAll('ul[aria-label="Recipes"] li')]
      .map(item => item.querySelector('a[href^="/recipes/"]')!.getAttribute('href')!.split('/').at(-1)!));
    console.log(`under 30 minutes: ${quickOnes.length} stored, ${listed.length} listed`);
    expect(isDeepStrictEqual([...new Set(listed)].sort(), quickOnes), 'the recipes listed are not those stored as under 30 minutes').toBe(true);
  } finally {
    // Never refused for reads: what this run made is taken away again whatever the count.
    await testSite.cleaningUp(async () => {
      const others = (await everything()).filter(one => !made.has(one.name.split('/').at(-1)!));
      await empty(token);
      console.log(`READS this test made: ${db.reads()}`);
      expect(isDeepStrictEqual(others, before), 'the test household is not as it was').toBe(true);
    });
  }
});
