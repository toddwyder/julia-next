// A recipe's total time and servings (JUL-538), seen by the test account of
// `pnpm smoke`, in its own small library (lib/test-household.ts). Each sentence is a goal in plain
// words, and no AI judges the checks: a recipe's time and servings on its page after a reload and in
// the documents the server holds; the under-30 list against those documents, without a reload.
//
// The run starts from smoke's seed and the invented recipes below, and fails if any document of the
// test household but its own is not, at the end, as it was.
import { expect, test } from 'e2e';
import { surfaceOf } from '@e2e-dev/web';

import { EMULATED } from '../../../../lib/firebase-project.ts';
import { indexFor } from '../../../../lib/test-household.ts';
import { SEED, testHousehold } from '../../../../scripts/smoke-household.ts';
import { recipe } from '../../../../scripts/smoke-seed.ts';
import { testSession, testSite } from '../../../../scripts/test-session.ts';
import { database, type Document, writtenAt } from './reads.ts';
import { savedImport, savedReading } from './saved-import.ts';
import { CONFIG, DOCUMENTS, engine, MEMBER } from './site.ts';

const { call, password, signIn, signInPage } = testSession(CONFIG);
const { keep, empty } = testHousehold(call, CONFIG.projectId);
// Named outright and not asked of libraryFor, as the app is: the test says where they must land.
const RECIPES = 'testRecipes';
const EVERY = ['testRecipes', 'testShopping', 'testStaples', 'testAisles', 'testAisleOrder'];

// What this run types in, and one public page that it imports.
const QUICK = 'Invented Quick Toast';
const SLOW = 'Invented Slow Beans';
const UNTIMED = 'Invented Plain Salad';
const LINK = 'https://www.recipetineats.com/chicken-fajitas/';
// The library it starts with, beside smoke's seed: a time under 30 minutes, one over, and neither.
const planted = (id: string, title: string) => recipe(id, title, '2026-01-03T00:00:00.000Z', [[1, 'cup', 'milk', 'whole-milk', '1 cup milk']], 'Warm the milk.');
const READY = { ...planted('goals-ready', 'Invented Ready Soup'), totalMinutes: 25, yield: '4' };
const LONG = { ...planted('goals-long', 'Invented Long Stew'), totalMinutes: 150, yield: '6' };
const BARE = { ...planted('goals-bare', 'Invented Bare Rice'), totalMinutes: undefined, yield: undefined };
const OWN = [READY.title, LONG.title, BARE.title, QUICK, SLOW, UNTIMED];
const own = ({ fields }: Document) => OWN.includes(fields.title?.stringValue) || fields.source?.stringValue === LINK;
// The browser answers the import and the reading itself on emulators, and on the test site for a replay.
const SAVED = EMULATED || Boolean(process.env.JULIA_GOALS_SAVED_IMPORT);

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
  const health = JSON.parse(await signInPage(surfaceOf(engine).page(), new URL(await browser.url()).origin, session));
  console.log(`/api/health commit: ${health.commit}`);
  expect(health.commit).toBe(commit);

  // What a run that died left behind goes first. BARE has no time and no servings to write.
  await empty(token);
  const before = await everything();
  expect(before.map(one => one.name.split('/').at(-1))).toEqual(expect.arrayContaining(Object.values(SEED).flat().map(one => one.id)));
  await keep(token, RECIPES, JSON.parse(JSON.stringify([READY, LONG, BARE])));

  try {
    // Sentences 1 and 4, on recipes the library already holds.
    for (const saved of [READY, BARE]) {
      const { changed } = await stored(saved.id);
      await app.open('/recipes');
      await agent.act('Search the library for {title}, then open the recipe with exactly that title.', { params: { title: saved.title } });
      expect(await shownId(saved.title)).toBe(saved.id);
      await shows(saved.totalMinutes, saved.yield);
      expect((await stored(saved.id)).changed).toBe(changed);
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
    expect(imported.read, "kept without the site AI's reading").toBe(true);
    // Both came from the saved answers, or the site was asked after all.
    if (SAVED) expect([answered, imported.minutes]).toEqual([['recipe-import', 'recipe-reading'], 30]);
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
    expect([...new Set(listed)].sort()).toEqual(quickOnes);
  } finally {
    // Never refused for reads: what this run made is taken away again whatever the count.
    await testSite.cleaningUp(async () => {
      const others = (await everything()).filter(one => !own(one));
      await empty(token);
      console.log(`READS this test made: ${db.reads()}`);
      expect(others).toEqual(before);
    });
  }
});
