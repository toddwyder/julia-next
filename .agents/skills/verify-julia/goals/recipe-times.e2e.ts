// Typing in and changing a recipe: its total time and servings (JUL-538) and a corrected amount (JUL-549), seen by a household member on the test site,
// whose library there is a copy of the household's. Each sentence is a goal in plain words; what is
// checked after it, on the screen after a reload and in the documents the server holds, no AI judges.
//
// No recipe of the household is named here: one is picked by what its document holds. The run changes
// and deletes only the recipes it made itself, and fails if any other is not as it was: the library's
// index says when each recipe was last written, so that proof is two reads and not one per recipe. A
// write that bypassed the index would show only where it added or removed a recipe.
import { expect, test } from 'e2e';
import { surfaceOf } from '@e2e-dev/web';

import { TEST_SITE_FIREBASE_CONFIG } from '../../../../lib/site.ts';
import { indexFor, libraryFor } from '../../../../lib/test-household.ts';
import { entryWrite } from '../../../../scripts/backup-format.ts';
import { testSession, testSite } from '../../../../scripts/test-session.ts';
import { database, type Document, writtenAt } from './reads.ts';
import { CORRECTED, pastedText, readingOf, seesCorrected } from './corrected-amount.ts';
import { savedImport, savedReading } from './saved-import.ts';
import { engine, MEMBER, URL_OF_SITE } from './site.ts';

const { call, password, signIn, signInPage } = testSession(TEST_SITE_FIREBASE_CONFIG, MEMBER);
const PROJECT = TEST_SITE_FIREBASE_CONFIG.projectId;
const DOCUMENTS = `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents`;
const { recipes: RECIPES, shopping: SHOPPING } = libraryFor(MEMBER);

// What this run makes: five invented recipes, and one public page that is not in the household's library.
const QUICK = 'Invented Quick Toast';
const SLOW = 'Invented Slow Beans';
const UNTIMED = 'Invented Plain Salad';
const MINE = [QUICK, SLOW, UNTIMED, ...CORRECTED.map(one => one.title)];
const LINK = 'https://www.recipetineats.com/chicken-fajitas/';
// Set for a replay: the browser answers the import and the reading itself. A first run uses the real ones.
const SAVED = Boolean(process.env.JULIA_GOALS_SAVED_IMPORT);

// The facts under a recipe's title, one line each, and the recipes the library lists.
const FACTS = '[data-testid="recipe-title"] ~ div > p';
const LISTED = 'ul[aria-label="Recipes"] li';

type Held = { id: string; title: string; minutes?: number; source?: string; servings?: string; read: boolean; changed: string };

test('a household member sees, types, changes and finds total times, and corrects an amount', async ({ app, agent, screen, browser }) => {
  // About 750 recipes read once by the app and a hundred more by the checks below. Refused here
  // if that is more than the day has left for agents (scripts/doorway.ts).
  await testSite.start(1_000);
  const session = await signIn(await password(false));
  const token = session.idToken;

  const held = (document: Document): Held => ({
    id: document.name.split('/').at(-1),
    title: document.fields.title.stringValue,
    minutes: document.fields.totalMinutes && Number(document.fields.totalMinutes.integerValue),
    source: document.fields.source?.stringValue,
    servings: document.fields.yield?.stringValue,
    read: Boolean(document.fields.reading),
    changed: document.updateTime,
  });
  const db = database(call, DOCUMENTS, token);
  const index = async () => writtenAt(await db.get(`${indexFor(RECIPES)}/all`));
  const ofTitle = async (title: string) => (await db.query(RECIPES, { where: [['title', 'EQUAL', title]], limit: 2 })).map(held);
  /** Every recipe that only this run makes. */
  const made = async () => {
    const found = [
      ...await db.query(RECIPES, { where: [['title', 'IN', MINE]] }),
      ...await db.query(RECIPES, { where: [['source', 'EQUAL', LINK]] }),
    ].map(held);
    return [...new Map(found.map(one => [one.id, one])).values()];
  };
  /** One document, which an unsaved write on this screen is not. */
  const stored = async (id: string) => {
    return held(await db.get(`${RECIPES}/${id}`));
  };
  const indexed = async (id: string) => expect(Object.hasOwn(await index(), id)).toBe(true);

  const title = screen.getByTestId('recipe-title');
  const facts = browser.locator(FACTS);
  const fact = (words: RegExp) => facts.filter({ hasText: words });
  /** The page of the recipe a goal has just opened or saved: its id, once the screen shows it. */
  const shownId = async (name?: string) => {
    await expect(screen.getByText(/Julia could not (save|keep)/), 'the Save was refused').toHaveCount(0);
    await expect(browser).toHaveURL(/\/recipes\/(?!new$|import$)[^/]+$/, { timeout: 60_000 });
    if (name !== undefined) await expect(title).toHaveText(name);
    else await expect(title).toBeVisible();
    return new URL(await browser.url()).pathname.split('/').at(-1)!;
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
  const health = JSON.parse(await signInPage(surfaceOf(engine).page(), URL_OF_SITE, session));
  console.log(`/api/health commit: ${health.commit}`);
  if (process.env.JULIA_GOALS_COMMIT) expect(health.commit).toBe(process.env.JULIA_GOALS_COMMIT);

  const before = { index: await index(), count: await db.count(RECIPES) };
  // The app's browser reads the whole library once, which only this line counts.
  await testSite.appReads(before.count);
  // The proof at the end covers only what the index names.
  expect(Object.keys(before.index).length).toBe(before.count);
  // Nothing an earlier run left, or the household's own, may be taken for this run's.
  expect((await made()).length).toBe(0);
  // The first recipe by id with a time, and the first without, each the only one of its title.
  const picked: { timed?: Held; untimed?: Held } = {};
  for (let after = ''; !picked.timed || !picked.untimed;) {
    const page = await db.query(RECIPES, { byName: true, after, limit: 10 });
    expect(page.length, 'the library has no recipe of each kind').toBeGreaterThan(0);
    for (const one of page.map(held)) {
      const kind = one.minutes === undefined ? 'untimed' : 'timed';
      if (!picked[kind] && /^[\w ,'()-]+$/.test(one.title) && (await ofTitle(one.title)).length === 1) picked[kind] = one;
    }
    after = page.at(-1)!.name;
  }

  try {
    // Sentences 1 and 4, on recipes the library already holds.
    for (const saved of [picked.timed, picked.untimed]) {
      await app.open('/recipes');
      await agent.act('Search the library for {title}, then open the recipe with exactly that title.', { params: { title: saved!.title } });
      expect(await shownId(saved!.title)).toBe(saved!.id);
      await shows(saved!.minutes);
      expect((await stored(saved!.id)).changed).toBe(saved!.changed);
    }

    // Sentence 1, a recipe whose time comes with its link. The site's AI reads it once, unless the answers are saved ones.
    const answered: string[] = [];
    if (SAVED) {
      for (const [path, json] of [['recipe-import', savedImport(LINK)], ['recipe-reading', savedReading]] as const) {
        await browser.route({ method: 'POST', url: `**/api/${path}` }, async route => {
          answered.push(path);
          // The recorded step ends on "Julia is reading it…", so the reading takes a moment, as a real one does.
          if (path === 'recipe-reading') await new Promise(done => setTimeout(done, 5_000));
          await route.fulfill({ json });
        });
      }
    }
    await app.open('/recipes/import');
    await agent.act('Paste the link {link} and press Read recipe once.', { params: { link: LINK } });
    // The reading is waited for here: an agent may not wait by a tool of its own.
    await expect(screen.getByRole('heading', 'Check the recipe')).toBeVisible({ timeout: 60_000 });
    await expect(screen.getByText(/Julia is reading it/)).toHaveCount(0, { timeout: 180_000 });
    await agent.act('Press Keep once.');
    const imported = await stored(await shownId());
    console.log(`imported: time ${imported.minutes} min; the site AI's reading kept with it: ${imported.read}`);
    expect(imported.minutes).toBeGreaterThan(0);
    // Both came from the saved answers, or the site was asked after all.
    if (SAVED) expect([answered, imported.minutes, imported.read]).toEqual([['recipe-import', 'recipe-reading'], 30, true]);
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
    await agent.act('Show only the recipes that take under 30 minutes.');
    await expect(browser.locator(LISTED)).toHaveCount(quickOnes.length);
    const listed = await browser.evaluate(() => [...document.querySelectorAll('ul[aria-label="Recipes"] li')]
      .map(item => item.querySelector('a[href^="/recipes/"]')!.getAttribute('href')!.split('/').at(-1)!));
    console.log(`under 30 minutes: ${quickOnes.length} stored, ${listed.length} listed`);
    expect([...new Set(listed)].sort()).toEqual(quickOnes);

    // A corrected amount is used everywhere, corrected on the edit screen and then on the review screen.
    for (const [at, recipe] of CORRECTED.entries()) {
      const onReview = at === 1;
      await browser.route({ method: 'POST', url: '**/api/recipe-reading' }, route => route.fulfill({ json: readingOf(recipe) }));
      await app.open('/recipes/import');
      await screen.getByLabel('Paste a link, or the recipe’s text').fill(pastedText(recipe));
      await screen.getByRole('button', 'Read recipe').click();
      await expect(screen.getByTestId('reading')).toBeVisible();
      await agent.act(onReview ? 'In how Julia read it, change the amount of {name} to 2, then press Keep once.' : 'Press Keep once.', { params: { name: recipe.name } });
      const id = await shownId(recipe.title);
      await indexed(id);
      if (!onReview) {
        await agent.act('Open Edit on this recipe, change the amount of {name} to 2 cups, and press Save.', { params: { name: recipe.name } });
        await expect(screen.getByRole('heading', 'Edit the recipe')).toHaveCount(0);
        await shownId(recipe.title);
      }
      await seesCorrected({ app, screen, browser }, recipe);
    }
  } finally {
    // Never refused for reads: what this run made is taken away again whatever the count.
    await testSite.cleaningUp(async () => {
      const mine = (await made()).filter(one => !Object.hasOwn(before.index, one.id));
      for (const { id } of mine) {
        const { status } = await call(`${DOCUMENTS}:commit`, { method: 'POST', token, body: { writes: [
          { delete: `projects/${PROJECT}/databases/(default)/documents/${RECIPES}/${id}` },
          entryWrite(PROJECT, indexFor(RECIPES), [id], { gone: true }),
        ] } });
        expect(status).toBe(200);
      }
      // What this run put on the shopping list, which is found by the recipe's name.
      const listedHere = await db.query(SHOPPING, { where: [['recipe', 'IN', MINE]] });
      for (const { name } of listedHere) {
        const { status } = await call(`${DOCUMENTS}:commit`, { method: 'POST', token, body: { writes: [{ delete: name }] } });
        expect(status).toBe(200);
      }
      const [after, count] = [await index(), await db.count(RECIPES)];
      const changed = Object.keys(before.index).filter(id => after[id] !== before.index[id]).length;
      const added = Object.keys(after).filter(id => !Object.hasOwn(before.index, id)).length;
      console.log(`removed ${mine.length} of this run's; of ${before.count} others, ${changed} changed or gone, ${added} added; ${count} now`);
      // The app in a new browser reads every recipe once on top of these (lib/recipe-index.ts).
      console.log(`READS this test made: ${db.reads()}; the app's first opening of the library: ${before.count}`);
      expect([changed, added, count]).toEqual([0, 0, before.count]);
    });
  }
});
