import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { readImportInput, readRecipePage, readRecipeText, sameSource } from './recipe-import.js';

const PAGE = 'https://kitchen.example/recipes/barley-soup';
const lines = (...items: string[]) => items.join('\n');
const ld = (data: unknown, open = '<script type="application/ld+json">') => `${open}${typeof data === 'string' ? data : JSON.stringify(data)}</script>`;
const recipe = (extra: object = {}) => ({ '@context': 'https://schema.org', '@type': 'Recipe', name: 'Barley Soup', recipeIngredient: ['1 cup barley', '6 cups stock'], recipeInstructions: ['Rinse the barley.', 'Simmer in the stock.'], ...extra });
const draftOf = (html: string) => {
  const read = readRecipePage(html, PAGE);
  assert.equal(read.kind, 'recipe');
  return read.draft;
};

test('an address, alone or inside a share sentence, is a link', () => {
  const link = (url: string) => ({ kind: 'link', url });
  assert.deepEqual(readImportInput('  https://kitchen.example/soup?id=3 \n'), link('https://kitchen.example/soup?id=3'));
  assert.deepEqual(readImportInput('kitchen.example/soup'), link('https://kitchen.example/soup'));
  assert.deepEqual(readImportInput('www.kitchen.example'), link('https://www.kitchen.example/'));
  assert.deepEqual(readImportInput('HTTP://127.0.0.1:4100/soup'), link('http://127.0.0.1:4100/soup'));
  assert.deepEqual(readImportInput('Try this barley soup! (https://kitchen.example/soup_(thick)).'), link('https://kitchen.example/soup_(thick)'));
  assert.deepEqual(readImportInput('[Soup](https://kitchen.example/soup)'), link('https://kitchen.example/soup'));
  assert.deepEqual(readImportInput('Barley soup www.kitchen.example/soup, so good'), link('https://www.kitchen.example/soup'));
});

test('a cook\'s note a page wraps in a second pair of brackets reads as written by hand', () => {
  const read = (line: string) => draftOf(ld(recipe({ recipeIngredient: [line, '1 cup barley'] }))).ingredients.split('\n')[0];
  assert.equal(read('1 tsp salt (, flaky)'), '1 tsp salt, flaky');
  assert.equal(read('2 cups leeks (~3 stalks) (, sliced thin (white part only))'), '2 cups leeks (~3 stalks), sliced thin (white part only)');
  assert.equal(read('4 trout ((6 oz each), skin on)'), '4 trout (6 oz each), skin on');
  for (const plain of ['1 onion (large)', '1 leek (white part (only))', '(, odd)', '1 egg )', '2 plums (ripe), halved']) assert.equal(read(plain), plain);
});

test('nothing is empty; words, several lines, several addresses and other schemes are text', () => {
  for (const nothing of ['', ' \n\t ', '\u200b', null, undefined]) assert.deepEqual(readImportInput(nothing), { kind: 'empty' });
  for (const text of [
    'barley soup', 'Mix the flour.Then bake/rest', 'cook@kitchen.example', '2.5 cups', 'ftp://kitchen.example/soup', 'javascript:alert(1)',
    'Soup\nhttps://kitchen.example/soup', 'https://a.example/x or https://b.example/y',
    `https://kitchen.example/soup ${'then stir it well '.repeat(30)}`.trim(),
  ]) assert.deepEqual(readImportInput(text), { kind: 'text', text });
});

test('the same page is recognised through scheme, www, case, fragment, slash and tracking, and nothing else', () => {
  const same = 'https://kitchen.example/soup?id=3&size=big';
  for (const other of ['http://www.Kitchen.Example/soup/?size=big&id=3#method', 'kitchen.example/soup?utm_source=mail&id=3&fbclid=9&size=big&gclid=1', `${same}&UTM_Campaign=x`]) assert.equal(sameSource(same, other), true, other);
  for (const other of ['https://kitchen.example/soup?id=4&size=big', 'https://kitchen.example/soup', 'https://kitchen.example/Soup?id=3&size=big', 'https://kitchen.example:8443/soup?id=3&size=big', 'https://other.example/soup?id=3&size=big', '', null]) assert.equal(sameSource(same, other), false, String(other));
  assert.equal(sameSource('', ''), false);
  assert.equal(sameSource('https://kitchen.example', 'https://www.kitchen.example/?utm_medium=x'), true);
});

test('a page recipe is read exactly, with entities and tags resolved', () => {
  assert.deepEqual(draftOf(ld(recipe({
    name: 'Nan&#8217;s  Barley &amp;amp; Bean Soup',
    recipeIngredient: ['1&frac12; cups&nbsp;<b>barley</b>', '▢ 6 cups stock', '1 egg', '1 egg', '  '],
    recipeInstructions: '<ol><li>Rinse the\n barley.</li><li>Simmer at &lt;200&deg;F.</li></ol>',
    recipeYield: ['4', '4 bowls'], totalTime: 'PT1H30M',
  }))), {
    title: 'Nan’s Barley & Bean Soup', ingredients: lines('1½ cups barley', '6 cups stock', '1 egg', '1 egg'),
    steps: lines('Rinse the barley.', 'Simmer at <200°F.'), yield: '4 bowls', totalMinutes: 90, source: PAGE, leftOut: [], unsure: false, doubts: [],
  });
});

test('script tags are found however they are written, and a broken block does not hide a good one', () => {
  const good = JSON.stringify(recipe());
  for (const html of [
    ld(good, "<SCRIPT data-x='a>b' id=one TYPE='application/ld+json' >"),
    ld(good, '<script type=application/ld+json>'),
    ld(good, '<script type="application/ld&#43;json" class="x">'),
    `${ld('{"@type":"Recipe", "name": oops')}${ld(good)}`,
    `<!-- ${ld(recipe({ name: 'Old Soup', recipeYield: '9', totalTime: 'PT9M' }))} -->${ld(good)}`,
    ld(`<!--\n${good}\n-->`), ld(`//<![CDATA[\n${good}\n//]]>`),
    ld(good.replace('Rinse the barley.', 'Rinse\n\tthe barley.')),
    ld(good.replace('"6 cups stock"]', '"6 cups stock",]')),
  ]) assert.equal(draftOf(html).steps, lines('Rinse the barley.', 'Simmer in the stock.'), html.slice(0, 80));
  for (const html of ['', '<p>Soup</p>', ld({ '@type': 'Article', name: 'Soup' }), ld(recipe({ recipeIngredient: [], recipeInstructions: ' ' })), `<script>${good}</script>`, null as unknown as string]) assert.deepEqual(readRecipePage(html, PAGE), { kind: 'none' });
});

test('the main recipe is found inside graphs and lists: page address, then completeness, then order', () => {
  const other = (name: string) => recipe({ name, recipeYield: '2', totalTime: 'PT5M' });
  const title = (data: unknown) => draftOf(ld(data)).title;
  assert.equal(title({ '@graph': [{ '@type': 'WebPage' }, other('Side'), recipe({ '@type': ['Thing', 'https://schema.org/Recipe'], mainEntityOfPage: { '@id': `${PAGE}/#page` } })] }), 'Barley Soup');
  assert.equal(title({ '@type': 'WebPage', mainEntity: recipe() }), 'Barley Soup');
  assert.equal(title({ '@type': 'ItemList', itemListElement: [{ '@type': 'ListItem', item: recipe() }, { '@type': 'ListItem', item: other('Fuller') }] }), 'Fuller');
  assert.equal(title([recipe({ name: 'First' }), recipe({ name: 'Second' })]), 'First');
  assert.equal(title([other('Side'), recipe({ url: '/recipes/barley-soup?utm_source=x' })]), 'Barley Soup');
});

test('instructions keep every word in order: sections, step names, nested directions', () => {
  const steps = (recipeInstructions: unknown) => draftOf(ld(recipe({ recipeInstructions }))).steps;
  assert.equal(steps([
    { '@type': 'HowToSection', name: 'For the sauce', itemListElement: [{ '@type': 'HowToStep', name: 'Warm the oil...', text: 'Warm the oil gently.' }, { '@type': 'HowToStep', name: 'Finish', text: 'Add the lemon.' }] },
    { '@type': 'HowToSection', name: 'To serve:', itemListElement: { '@type': 'HowToStep', name: 'Step 1', itemListElement: [{ '@type': 'HowToDirection', text: 'Slice.' }, { '@type': 'HowToTip', text: 'Use a sharp knife.' }] } },
    'Eat.',
  ]), lines('For the sauce:', 'Warm the oil gently.', 'Finish: Add the lemon.', 'To serve:', 'Slice.', 'Use a sharp knife.', 'Eat.'));
  assert.equal(steps('1. Rinse the barley.\n2. Add 2 cups stock.\n\n3. Simmer.'), lines('Rinse the barley.', 'Add 2 cups stock.', 'Simmer.'));
  assert.equal(steps(['Rinse the barley.', '2 cups stock go in.']), lines('Rinse the barley.', '2 cups stock go in.'));
  assert.equal(steps({ '@type': 'ItemList', itemListElement: [{ '@type': 'HowToStep', name: 'Rinse the barley.' }] }), 'Rinse the barley.');
});

test('yield and time are what the page states, or blank', () => {
  const minutes = (facts: object) => draftOf(ld(recipe(facts))).totalMinutes;
  assert.equal(minutes({ totalTime: 'P1DT2H' }), 1560);
  assert.equal(minutes({ totalTime: 'P0Y0M0DT0H35M0.000S' }), 35);
  assert.equal(minutes({ totalTime: 'PT0M', prepTime: 'PT10M', cookTime: 'PT1H' }), 70);
  for (const facts of [{}, { totalTime: 'soon' }, { totalTime: 'PT' }, { totalTime: 'P' }, { totalTime: '45' }, { prepTime: 'PT10M' }, { totalTime: 'PT999999H' }, { totalTime: null }]) assert.equal(minutes(facts), null, JSON.stringify(facts));
  const serves = (recipeYield: unknown) => draftOf(ld(recipe({ recipeYield }))).yield;
  assert.equal(serves(4), '4');
  assert.equal(serves('Makes one 9-inch loaf'), 'Makes one 9-inch loaf');
  assert.equal(serves({ '@type': 'QuantitativeValue', value: 6, unitText: 'bowls' }), '6 bowls');
  for (const none of [0, '', null, []]) assert.equal(serves(none), '');
  assert.deepEqual(draftOf(ld(recipe({ recipeYield: `4 ${'very '.repeat(60)}large` }))).leftOut, [`4 ${'very '.repeat(60)}large`]);
});

test('a plain typed recipe with headings', () => {
  assert.deepEqual(readRecipeText('Pea Fritters\r\nServes 4\r\nTotal time: 1 hr 5 mins\r\n\r\nINGREDIENTS:\r\n- 2 cups peas\r\n•\t1/2 cup flour\r\n2 1/2 tbsp oil\r\nsalt\r\n\r\n## Method\r\n1. Mash the peas.\r\n2) Mix in the flour.\r\n3. 2 cups at a time, fry.\r\n'), {
    title: 'Pea Fritters', ingredients: lines('2 cups peas', '1/2 cup flour', '2 1/2 tbsp oil', 'salt'),
    steps: lines('Mash the peas.', 'Mix in the flour.', '2 cups at a time, fry.'), yield: '4', totalMinutes: 65, source: '',
    leftOut: ['Serves 4', 'Total time: 1 hr 5 mins', 'INGREDIENTS:', '## Method'], unsure: false, doubts: [],
  });
});

test('no headings: the run of quantities is the ingredients and the cooking after it is the method', () => {
  assert.deepEqual(readRecipeText('3 Bean Salad\n1 can kidney beans\n1 can chickpeas\nsalt\n200g green beans\n\nDrain the beans.\nToss with salt.'), {
    title: '3 Bean Salad', ingredients: lines('1 can kidney beans', '1 can chickpeas', 'salt', '200g green beans'), steps: lines('Drain the beans.', 'Toss with salt.'), yield: '', totalMinutes: null, source: '', leftOut: [], unsure: false, doubts: [],
  });
});

test('text that is not a recipe is all left out, unchanged', () => {
  const text = 'Thanks for having us on Sunday, it was lovely to see everyone again and catch up.\nSee you soon.';
  assert.deepEqual(readRecipeText(text), { title: '', ingredients: '', steps: '', yield: '', totalMinutes: null, source: '', leftOut: text.split('\n'), unsure: false, doubts: [] });
  assert.deepEqual(readRecipeText(''), { title: '', ingredients: '', steps: '', yield: '', totalMinutes: null, source: '', leftOut: [], unsure: false, doubts: [] });
});

// Every page below is invented and laid out the way a different kind of site copies.
const paste = (name: string) => readFileSync(new URL(`./recipe-import-fixtures/${name}.txt`, import.meta.url), 'utf8');
const squash = (text: string) => text.replace(/[\s\u200b]+/g, '');
const unmarked = (text: string) => squash(text.replace(/[▢☐•#*]|^\s*[-–] /gm, ''));
const withoutStepNumber = (text: string) => text.replace(/^(?:step\d{1,2}[.):]?|STEP\d{1,2}|Step\d{1,2}(?:of\d)?[.):]?|\d{1,2}[.):](?!\d)|\d\ufe0f?\u20e3|\d{1,2}(?=\p{Lu}|$))/u, '');

/** Every pasted line is in a field or in leftOut, once each, and nothing else is. */
function assertAccountedFor(text: string, draft: ReturnType<typeof readRecipeText>) {
  const outputs = [draft.title, draft.source, ...draft.ingredients.split('\n'), ...draft.steps.split('\n'), ...draft.leftOut].filter(Boolean).map(unmarked);
  const everything = unmarked(text);
  for (const output of outputs) assert.ok(everything.includes(output), `invented: ${output}`);
  const waiting = [...outputs].sort((a, b) => b.length - a.length);
  for (const line of text.split(/\r\n?|\n/)) {
    let rest = unmarked(line);
    while (rest) {
      const found = waiting.findIndex(output => rest === output || (!/^\d*$/.test(output) && withoutStepNumber(output) && (rest.startsWith(output) || withoutStepNumber(rest).startsWith(output))));
      if (found >= 0) {
        rest = (rest.startsWith(waiting[found]) ? rest : withoutStepNumber(rest)).slice(waiting[found].length);
        waiting.splice(found, 1);
      } else {
        // The start of a wrapped line can sit in the middle of a joined one.
        let end = rest.length;
        while (end > 0 && !outputs.some(output => output.includes(withoutStepNumber(rest.slice(0, end))))) end -= 1;
        assert.ok(end >= Math.min(5, rest.length), `lost: ${line}\nstill missing: ${rest}`);
        rest = rest.slice(end);
      }
    }
  }
}

const names = readdirSync(new URL('./recipe-import-fixtures/', import.meta.url)).filter(file => file.endsWith('.txt')).map(file => file.slice(0, -4));

for (const name of names) {
  test(`the ${name} paste gives the recipe exactly and accounts for every line`, () => {
    const text = paste(name);
    const { ingredients, steps, ...facts } = JSON.parse(readFileSync(new URL(`./recipe-import-fixtures/${name}.json`, import.meta.url), 'utf8'));
    const draft = readRecipeText(text);
    const { leftOut, ...fields } = draft;
    assert.deepEqual({ ...fields, ingredients: fields.ingredients.split('\n'), steps: fields.steps.split('\n') }, { unsure: false, doubts: [], ...facts, ingredients, steps });
    assertAccountedFor(text, draft);
    for (const same of [text.replaceAll('\n', '\r\n'), text.replaceAll(' ', '\u00a0'), text.replaceAll('\n', ' \n\t')]) assert.deepEqual(readRecipeText(same), draft);
  });
}

test('nothing is lost or invented however a paste is cut, glued, shuffled or mixed', () => {
  let seed = 7;
  const random = (below: number) => { seed = (seed * 48271) % 2147483647; return seed % below; };
  const all = names.map(name => paste(name).split('\n'));
  for (let round = 0; round < 400; round += 1) {
    const page = all[random(all.length)];
    const other = all[random(all.length)];
    const from = random(page.length);
    const chosen = [...page.slice(from, from + 5 + random(80)), ...other.slice(random(other.length)).slice(0, random(30))];
    for (let swap = random(6); swap > 0; swap -= 1) chosen.splice(random(chosen.length), 0, ...chosen.splice(random(chosen.length), 1));
    const text = chosen.map(line => line + (random(12) ? '\n' : random(2) ? '' : '\n\n')).join('');
    assertAccountedFor(text, readRecipeText(text));
  }
});

test('real ingredients and steps that look like page furniture are still kept', () => {
  const ingredients = ['2 star anise', '3 day-old rolls, torn', '1 recipe pie dough', '2 x 400g tins tomatoes', '100% rye flour', 'Original hot sauce', 'Salt and freshly ground black pepper, to taste.', 'For serving: warm corn tortillas, lime wedges, sliced radishes, cilantro, crumbled cheese, shredded cabbage, and your favorite salsa (optional)', 'Ice', '1 (5-ounce) bag spinach', 'One 3- to 4-pound chicken', 'Butter, for the pan'];
  const steps = ['Watch the sugar closely.', 'Save the pasta water', 'We like to add the beans now, while the pan is hot.', 'Add to the steamer basket.', 'Add the ingredients to a freezer bag', 'Copy the shape of the tin in paper.', 'Close the lid and wait 5 minutes.', 'The dough will be sticky.', '2 minutes later, flip.', 'Rate of boil matters: keep it gentle.', 'Rest for 10 minutes.', 'Makes a mess, so line the tray.', 'Serve.'];
  const draft = readRecipeText(lines('Jump to Recipe', 'Odd Pie', 'By Una', 'Print', 'Ingredients', ...ingredients, 'Method', ...steps, 'Comments', 'Add 2 eggs.'));
  assert.deepEqual(draft.ingredients.split('\n'), ingredients);
  assert.deepEqual(draft.steps.split('\n'), steps);
  assert.equal(draft.title, 'Odd Pie');
});

test('a page without quantities, with the method first, or with steps that carry no full stops', () => {
  const bare = readRecipeText(lines('Print', 'Quick Salsa', 'By Una', 'Ingredients', 'Tomatoes', 'Onion', 'Lime', 'Instructions', 'Chop it all', 'Off the heat, stir', 'Overnight in the fridge', 'Serve cold', 'Reviews'));
  assert.equal(bare.ingredients, lines('Tomatoes', 'Onion', 'Lime'));
  assert.equal(bare.steps, lines('Chop it all', 'Off the heat, stir', 'Overnight in the fridge', 'Serve cold'));
  const turned = readRecipeText(lines('Print', 'Tomato Tart', 'By Una', 'Method', 'Line a tin.', 'Bake for 30 minutes.', 'Ingredients', '1 sheet pastry', '500g tomatoes', 'Reviews'));
  assert.deepEqual([turned.ingredients, turned.steps], [lines('1 sheet pastry', '500g tomatoes'), lines('Line a tin.', 'Bake for 30 minutes.')]);
});

test('servings and time in every layout, and blank whenever they are not certain', () => {
  const facts = (...top: string[]) => {
    const { yield: serves, totalMinutes } = readRecipeText(lines('Bean Stew', ...top, 'Ingredients', '1 cup beans', '2 onions', 'Method', 'Cook the beans.'));
    return [serves, totalMinutes];
  };
  for (const [stated, expected] of [
    [['Serves 4 to 6', 'Total: 1 1/2 hours'], ['4 to 6', 90]],
    [['Total Time1 hr 5 mins', 'Servings4 servings'], ['4 servings', 65]],
    [['Prep10 minsCook20 minsTotal30 minsServes4'], ['4', 30]],
    [['Prep:', '10 mins', 'Cook:', '1 hr', 'Serves:', '4 servings'], ['4 servings', 70]],
    [['35 min', 'Total', '4', 'Servings'], ['4', 35]],
    [['Prep 25 mins', 'Pressing Time', '20 mins', 'Cook 20 mins'], ['', null]],
    [['Prep', '25 mins', 'Cook', '20 mins', 'Pressing Time', '20 mins', 'Total', '65 mins', 'Serves', '4'], ['4', 65]],
    [['Prep 25 mins', 'Cook 20 mins', 'Infusing: 2 hrs'], ['', null]],
    [['Prep 25 mins', 'Cook 20 mins', 'Infusing:', '2 hrs'], ['', null]],
    [['Total time: 20 minutes plus overnight soaking'], ['', null]],
    [['Total time: 45 minutes (plus chilling)', 'Yields: 4 serving(s)'], ['4 serving(s)', null]],
    [['(Serves 4)', '(12 portions)'], ['', null]],
    [['(Serves 4 (or 2 hungry people))'], ['4 (or 2 hungry people)', null]],
    [['Total time: 20-30 minutes', 'Prep 5 mins', 'Cook 10 mins'], ['', null]],
    [['Total time: 1 hour', 'Total time: 2 hours'], ['', null]],
    [['Serves 4', 'Serves 6'], ['', null]],
    [['Serves 4', 'Makes 12 patties'], ['4', null]],
    [['Yields 2 loaves', 'Ready in 45 minutes'], ['2 loaves', 45]],
    [['Total time: 0 minutes', 'Serves everyone'], ['', null]],
    [['This serves 8 and takes 20 minutes if you hurry.'], ['', null]],
  ] as [string[], unknown[]][]) assert.deepEqual(facts(...stated), expected, stated.join(' / '));
});

test('food and cooking words that also open a heading are kept', () => {
  const ingredients = ['Nutritional yeast (about 3 tablespoons)', '2 cups farro', 'Notes of citrus from 1 orange, zested', 'Reserved pasta water', '2 eggs', '1 tbsp oil', 'Printed rice paper sheets, 4', 'Shop-bought flatbreads', '1 onion', 'More olive oil, for drizzling', '2 oz feta', 'Tips of 1 bunch asparagus', 'Related herbs, such as dill', 'Storage onions, 2 small', '3 radishes', 'Makrut lime leaves, 3', 'Popular mixed seeds', '1 lemon', 'Serve with:', '4 flatbreads'];
  const steps = ['Prep the vegetables', 'Note the time.', 'Save the cooking water.', 'Print a pattern on top with a fork, if you like.', 'Reserve half the feta.', 'Store the rest in the fridge.', 'Tip the farro into a bowl.', 'Make the dressing with 1 tbsp oil.', 'Share between two plates.', 'Leave a little space around each egg', 'Cook 3 minutes, rest 5 minutes.', 'Related flavors like dill can go in here.', 'Serve.'];
  const draft = readRecipeText(lines('Print', 'Pantry Bowl', 'By Una', 'Ingredients', ...ingredients, 'Method', ...steps, 'Nutritional information', '300 calories'));
  assert.deepEqual(draft.ingredients.split('\n'), ingredients);
  assert.deepEqual(draft.steps.split('\n'), steps);
  assert.equal(draft.unsure, false);
});

test('a method goes on after whatever a site puts between its steps', () => {
  const top = ['Garlicky Barley Risotto', 'Yields: 4 serving(s)', 'Ingredients', '2 tbsp. olive oil', '1 1/2 c. pearl barley', '4 c. warm broth', 'Directions'];
  const steps = ['Heat the oil in a pot. Cook the shallot 3 minutes.', 'Stir in the barley and toast 2 minutes.', 'Add the broth a ladle at a time, stirring, 40 minutes.'];
  const clutter = [
    ['Watch Next', 'Our Favorite Dutch Oven'], ['Related: 30 Cozy Barley Recipes'], ['WATCH', 'The Best Lasagna, Tested', 'Most Popular'], ['Advertisement - Continue Reading Below'],
    ['You May Also Like', 'Pea Soup', '20-Minute Beans'], ['Trending Now', '1', 'Ten Pies', '2', 'Six Tarts'], ['Sponsored', 'Pans for less'],
  ];
  const marks = { 'Step 1 alone': (step: string, at: number) => [`Step ${at + 1}`, step], '1.': (step: string, at: number) => [`${at + 1}. ${step}`], '1 alone': (step: string, at: number) => [String(at + 1), step], '2)': (step: string, at: number) => [`${at + 1}) ${step}`], 'Step 1: ': (step: string, at: number) => [`Step ${at + 1}: ${step}`], none: (step: string) => [step] };
  for (const between of clutter) {
    for (const [name, mark] of Object.entries(marks)) {
      const method = steps.map(mark);
      const draft = readRecipeText(lines(...top, ...method[0], ...between, ...method[1], ...between, ...method[2], 'Comments', 'Add 2 cups barley.'));
      const what = `${between[0]} with ${name}`;
      assert.equal(draft.steps, lines(...steps), what);
      assert.deepEqual(draft.leftOut.filter(line => between.includes(line)), [...between, ...between], what);
      assert.deepEqual([draft.title, draft.yield, draft.unsure], ['Garlicky Barley Risotto', '4 serving(s)', false], what);
    }
  }
});

// A box of notes, tools, nutrition or links, as sites put them between two lines of a recipe.
const BOXES = [
  ['Notes', 'Any brand works here.'], ['Notes', 'Thinner pieces will need less time.', 'Smaller pans are fine too.'], ['Tips: the stalks can go in now too.'], ['Tip', 'Wet hands help.'], ["Cook's Note", 'The colour deepens as it sits.'],
  ['Make Ahead', 'This can be made 4 hours ahead.'], ['Make-Ahead and Storage', 'Refrigerate in an airtight container for up to 3 days.', 'Freeze for up to 3 months.'], ['Storage', 'Store in the fridge for 3 days. Reheat gently.'],
  ['Special Equipment', '12-inch skillet', 'Whisk'], ['Nutrition', 'Calories 300', 'Fat 12g', 'Protein 9g'], ['Nutrition Facts (per serving)', '412', 'Calories', '18g', 'Fat', '17g', 'Protein'], ['Variations', 'Swap the butter for oil.'],
  ['You May Also Like', 'Creamy Leek Pasta', '20-Minute Beans', 'The Best Banana Bread'], ['You might also like', 'Creamy leek pasta', 'Best banana bread'], ['Related Recipes', 'Onion Tart', 'Pea Tart'], ['Advertisement'], ['Watch Next', 'Our Favorite Dutch Oven'],
  ['Trending Now', '1', 'Ten Pies', '2', 'Six Tarts'], ['Sponsored', 'Pans for less'], ['Sign up for our newsletter', 'Enter your email'], ['Updated March 3, 2025'], ['I like to use my old blue pan for this.'],
];
/** The paste with `box` put just above each of `kept` but the first, one place at a time. */
function* withBox(text: string, kept: string[], box: string[]): Generator<[number, string]> {
  const all = text.split('\n');
  let from = 0;
  for (const [index, line] of kept.entries()) {
    const at = all.findIndex((one: string, place: number) => place >= from && one.includes(line));
    if (at < 0) return; // a wrapped line
    if (index) yield [index, [...all.slice(0, at), ...box, ...all.slice(at)].join('\n')];
    from = at + 1;
  }
}

test('a method without numbers goes on after a box of notes', () => {
  const read = (ingredients: string[], ...method: string[]) => readRecipeText(lines('Print', 'Weeknight Supper', 'Ingredients', ...ingredients, 'Directions', ...method, 'Comments', 'Lovely.'));
  for (const [ingredients, before, box, after] of [
    [['4 pork chops', '1 cup cider', '6 sage leaves'], ['Heat oil in a large cast iron skillet over medium-high heat until shimmering. Add chops and cook until browned, about 8 minutes total.'], ['Notes', 'Thinner chops will need less time.'],
      ['Transfer chops to a plate. Add cider and sage and simmer until reduced, about 6 minutes.', 'Return chops to the skillet and cook until glazed, 2 minutes; serve immediately.']],
    [['200g mushrooms', '300g pasta'], ['Boil the pasta in salted water until tender.'], ['Notes', 'Any mushroom works here.'], ['Fry the mushrooms until golden, 8 minutes.', 'Toss with the pasta and serve.']],
    [['200g lentils', '1 bunch coriander'], ['Simmer the lentils for 25 minutes.'], ['Tips: the coriander stalks can go in now too.'], ['Stir through the coriander leaves.', 'Serve with rice.']],
    [['500g carrots', '1 tbsp honey'], ['Toss the carrots with oil.'], ['Make Ahead', 'Carrots can be dressed 4 hours ahead.'], ['Spread the carrots on a tray and bake for 35 minutes.', 'Drizzle with the honey and serve.']],
    [['500g carrots', '1 tbsp honey'], ['Toss the carrots with oil.'], ['You May Also Like', 'Roast Beetroot with Feta', 'Charred Hispi Cabbage'], ['Bake the carrots for 35 minutes.', 'Drizzle with the honey and serve.']],
    [['500g flour', '7g yeast'], ['Knead the flour, yeast and water for 10 minutes.'], ['Make Ahead', 'The dough can wait in the fridge overnight.'], ['Prove for 45 minutes, until it crests the tin.', 'Bake at 200°C for 35 minutes.']],
    // "Supreme" is a verb this file does not list.
    [['2 oranges', '12 olives'], ['Shave the fennel into iced water.'], ['Variations', 'Blood oranges are lovely in January.'], ['Supreme the oranges over a bowl.', 'Whisk the oil into the orange juice.', 'Scatter with the olives.']],
    [['500g plums', '100g sugar'], ['Press the dough into a tart tin and chill for 30 minutes.'], ["What You'll Need", 'A Tart Pan, $24', 'A Rolling Pin, $18'], ['Fan the plums over the base and bake for 40 minutes.']],
  ]) {
    const draft = read(ingredients, ...before, ...box, ...after);
    assert.deepEqual([draft.steps.split('\n'), draft.unsure], [[...before, ...after], false], box.join(' / '));
    assert.deepEqual(draft.leftOut.filter(line => box.includes(line)), box);
  }
});

test('after the last step, notes stay notes, and what reads like cooking of this recipe is said to be left out', () => {
  const read = (last: string, ...notes: string[]) => readRecipeText(lines('Print', 'Lamb Stew', 'Ingredients', '1 kg lamb', '2 onions', '200g barley', 'Method', 'Brown the lamb for 5 minutes.', last, 'Notes', ...notes, 'Comments', 'Lovely.'));
  for (const last of ['Simmer the barley until tender, 1 hour.', 'Ladle into bowls and serve.']) {
    for (const ordinary of [
      ['Store in the fridge.', 'Freeze for up to 3 months.', 'Swap the lamb for beef.', 'To reheat, warm in the oven.'], ['Barley: use pearl barley, not hulled.', 'Lamb shoulder has the most flavour.'], ['Leftovers can be frozen. Thaw overnight and reheat gently.'],
      ["Don't skip the onions.", 'Use a wide pan if you have one.', 'If using beef, start with 800g.'], ['Refrigerate the stew for up to 4 days. Reheat with a splash of water.'], ['1. Fry the lamb in batches.', '2. Peel the onions under water.'],
    ]) {
      const draft = read(last, ...ordinary);
      assert.deepEqual([draft.steps.split('\n').length, draft.unsure], [2, false], `${last} / ${ordinary.join(' / ')}`);
    }
  }
  for (const doubt of [['Soak the barley for 1 hour.'], ['Onions vary.', 'Fry the onions in butter until sweet, 20 minutes.', 'Stew keeps for 3 days.'], ['The lamb should be cut large. Return it to the pan and heat through.']]) assert.equal(read('Ladle into bowls and serve.', ...doubt).unsure, true, doubt.join(' / '));
});

test('wherever a box lands between two steps, every step is read or the draft says it is unsure', () => {
  let read = 0;
  let all = 0;
  for (const name of ['no-card', 'submitted', 'affiliate-card', 'blog-card', 'food-science', 'test-kitchen', 'magazine', 'bold-lead-ins', 'video', 'science-notes-after', 'science-note-between', 'bakery-boxes', 'magazine-boxes', 'shop-between-steps', 'tip-between-ingredients', 'risotto-notes', 'british', 'layers', 'loaf']) {
    const text = paste(name);
    const { steps } = readRecipeText(text);
    for (const box of [...BOXES, ['Notes']]) {
      for (const [index, page] of withBox(text, steps.split('\n'), box)) {
        const draft = readRecipeText(page);
        const kept = new Set(draft.steps.split('\n'));
        // "Do Ahead: ..." and "The cakes are done when ..." are no instruction, and "Frosting" is only a name.
        const missing = steps.split('\n').filter(step => !kept.has(step) && /[.!)]$/.test(step) && !/^(?:do ahead|the)\b/i.test(step));
        assert.ok(!missing.length || draft.unsure, `${name}: ${box[0]} above step ${index + 1} silently loses ${missing.join(' / ')}`);
        all += 1;
        if (!missing.length) read += 1;
      }
    }
  }
  assert.ok(read > all * 0.7, `only ${read} of ${all} read in full`);
});

test('wherever a box lands between two ingredients, every ingredient is read or the draft says it is unsure', () => {
  const list = ['2 cups dried beans', '1 onion', 'Salt', '2 tbsp oil', '1 (14-ounce) can tomatoes', 'Freshly ground pepper', '3 eggs', 'Small bunch parsley'];
  const text = lines('Print', 'Bean Stew', 'Serves 4', 'Ingredients', ...list, 'Method', 'Fry the onion in the oil.', 'Add the beans and tomatoes and cook for 20 minutes.', 'Season with salt and pepper and serve.');
  for (const box of BOXES) {
    for (const [index, page] of withBox(text, list, box)) {
      const draft = readRecipeText(page);
      const missing = list.filter(line => !draft.ingredients.split('\n').includes(line));
      assert.ok(!missing.length || draft.unsure, `${box[0]} above ingredient ${index + 1} silently loses ${missing.join(' / ')}`);
    }
  }
  const noted = readRecipeText(lines('Print', 'Bean Stew', 'Ingredients', '2 cups beans', 'Notes', 'Any beans will do.', '1 onion', 'Special Equipment', 'A 6-quart Dutch oven', '1 cup prunes', 'Method', 'Cook the beans.'));
  assert.deepEqual([noted.ingredients.split('\n'), noted.unsure], [['2 cups beans', '1 onion', '1 cup prunes'], false]);
});

test('a step that is not read is pointed at, however it is worded', () => {
  const draft = readRecipeText(lines('Baked Rice with Feta', 'Serves 4', 'Ingredients', '300g rice', '600ml stock', '200g feta', 'Method',
    'Tip the rice into a dish and pour over the stock.', 'Cover and bake for 25 minutes.', 'You May Also Like', 'Lemon Orzo Bake', 'Spiced Lentil Pilaf',
    'Five minutes before the end, the feta goes on top.', 'By now the rice should have absorbed all of the stock.', 'Remove the foil and rest for 5 minutes before serving.'));
  const seen = [...draft.steps.split('\n'), ...draft.doubts];
  for (const line of ['Five minutes before the end, the feta goes on top.', 'By now the rice should have absorbed all of the stock.']) assert.ok(seen.includes(line), line);
  assert.ok(!seen.includes('Lemon Orzo Bake'));
  const pages = [
    { food: ['200g butter', '3 eggs', '200g flour', '8 plums'], steps: ['Beat the butter and eggs until pale.', 'Push the plums into the batter.', 'Bake for 40 minutes.', null, 'It is ready when a skewer comes out clean.', 'The traybake needs 20 minutes in the tin before you cut it.'], box: ['Watch', '1:05'], after: ['Related', 'Cherry Clafoutis'] },
    { food: ['8 chicken thighs', '4 tbsp soy sauce', '1 tbsp sesame seeds'], steps: ['Turn the chicken in the soy until coated.', null, 'Chicken in the tray, skin side up, with all the marinade', '40 minutes at 190C, basting twice', 'Sesame seeds over everything, then straight to the table.'], box: ['Tips', 'Keep the skin on.'], after: ['You Might Also Like', 'Honey Salmon'] },
    { food: ['400g linguine', '300g prawns', '1 chilli'], steps: ['Boil the linguine until just short of done.', null, 'Garlic and chilli into the warm oil, 1 minute, no colour', 'Prawns next, until pink all over', 'Toss until the sauce clings.', 'Serve at once.'], box: ['Newsletter', 'Sign Up'], after: ['Comments', 'Lovely.'] },
  ];
  for (const { food, steps, box, after } of pages) {
    const { steps: read, doubts } = readRecipeText(lines('Test Supper', 'Serves 4', 'Ingredients', ...food, 'Method', ...steps.flatMap(step => step ?? box), ...after));
    for (const step of steps.filter(Boolean)) assert.ok([...read.split('\n'), ...doubts].includes(step!), step!);
  }
  for (const quiet of ['british-card', 'food-science', 'newspaper']) assert.deepEqual(readRecipeText(paste(quiet)).doubts, [], quiet);
  for (const name of names) { const { doubts, leftOut } = readRecipeText(paste(name)); assert.ok(doubts.every(line => leftOut.some(left => left.includes(line))), name); }
});

test('on 1,500 random pages with boxes between the steps, every step is read or shown', () => {
  let seed = 11;
  const pick = <T>(list: T[]) => {
    seed = (seed * 48271) % 2147483647;
    return list[seed % list.length];
  };
  const wordings = ['Heat the oil in a wide pot.', 'Soften the onions, about 8 minutes.', 'Stir in the barley', 'Onions in.', 'Barley now.', 'Cover and simmer until tender', 'Shallow-fry in batches.', 'It is ready when the barley is soft.', 'Five minutes before the end, the feta goes on top.', 'Combine wet and dry', 'Drain', '40 minutes at 190C, basting twice', 'Turn once', 'Lamb back in the pot, lid on', 'Dust with salt'];
  const boxes = [['Notes', 'Any broth works here.'], ['Tips', '1. Strong flour is best.', '2. Water should feel warm.'], ['Tips: use a heavy pot.'], ['Make Ahead', 'Stew can be made a day ahead.'], ['Storage', 'Keeps for 3 days.'], ['Watch', 'How to Dice an Onion', '1:05'], ['You May Also Like', 'Lamb Pie', 'Barley Risotto'], ['Related: 30 Cozy Stews'], ['Newsletter', 'Sign Up'], ['Equipment', 'Dutch oven'], ['Advertisement']];
  const endings = [['Nutrition', 'Calories 400', 'Comments', 'Lovely.'], ['Comments', 'I doubled it.'], ['Related', 'Lamb Pie', 'About Us'], []];
  for (let round = 0; round < 1500; round += 1) {
    const steps = [...new Set([pick(wordings.slice(0, 3)), pick(wordings), pick(wordings), pick(wordings), pick(wordings), pick(['Serve warm', 'Serve with bread.', 'Season to taste.'])])];
    const mark = pick([(step: string) => [step], (step: string, at: number) => [`${at + 1}. ${step}`], (step: string, at: number) => [`Step ${at + 1}`, step]]);
    const boxed = [pick([1, 2]), pick([2, 3, 9])];
    const page = lines('Skip to content', 'Lamb and Barley Stew', 'Serves 4', 'Ingredients', '1 lb lamb', '2 onions, chopped', '1 cup pearl barley', '2 tbsp olive oil', '1 tsp salt', '200g feta', 'Method',
      ...steps.flatMap((step, at) => [...(boxed.includes(at) ? pick(boxes) : []), ...mark(step, at)]), ...pick(endings));
    const { steps: read, doubts } = readRecipeText(page);
    const shown = lines(read, ...doubts);
    for (const step of steps) assert.ok(shown.includes(step), `${step}\n---\n${page}\n---\n${shown}`);
  }
});

test('unsure says when the lines left out may be more of this recipe, and only then', () => {
  const unsure = (...after: string[]) => readRecipeText(lines('Print Recipe', 'Leek Tart', 'Ingredients', '2 leeks', '1 sheet pastry', 'Method', '1. Cook the leeks for 9 minutes.', '2. Fill the pastry.', ...after)).unsure;
  for (const doubt of [
    ['More Tart Recipes', 'Onion Tart', '4. Bake the tart for 30 minutes.'], ['Ingredients', '3 eggs', '1 cup cream'], ['Egg Topping', 'Method', 'Whisk the eggs.'],
    ['A word from the shop', 'Bake the pastry for 30 minutes.'], ['Egg Topping', '3 eggs', '2 tbsp cream'],
  ]) assert.equal(unsure(...doubt), true, doubt.join(' / '));
  for (const ordinary of [
    [], ['Comments', 'I used 3 leeks.', 'Add 2 eggs.', '4. Bake for longer.'], ['Nutrition', '200 calories', '3g fat'], ['Notes', '1. Use 3 leeks.', '2. Keep it cold.', '3. Freeze for 2 months.'],
    ['Related Recipes', 'Onion Tart', 'Toss this together for a crowd.', '20 minutes', 'Pea Tart', 'Ingredients', '1 cup peas', 'Method', '1. Mash the peas.'], ['Jo', '3 weeks ago', 'Add 2 cups leeks.'], ['Fold the corners in for a rustic look, said nobody'],
  ]) assert.equal(unsure(...ordinary), false, ordinary.join(' / '));
  assert.equal(readRecipeText('Ingredients\nto follow, sorry').unsure, false);
});

test('a title is the dish, never a value, an invitation, a caption or the name of the site', () => {
  const recipeUnder = (...top: string[]) => readRecipeText(lines(...top, 'Ingredients', '1 can coconut milk', '8 oz noodles', '2 cups mint', 'Method', 'Boil the noodles.', 'Add the coconut milk.')).title;
  for (const [title, ...top] of [
    ['Coconut Pull-Apart Loaf', 'Print', 'Coconut Pull-Apart Loaf', '4.8', '(22)', 'Yield:', '1 9x5-inch loaf', 'Jump to Nutrition Facts'],
    ['Lamb Kofta with Whipped Feta', 'Shop our cookbook', 'Jump to recipe', 'Lamb Kofta with Whipped Feta', 'Serves 4'],
    ['Coconut Lasagna', 'Print', 'Coconut Lasagna', '4.8 from 22 votes', 'A cheesy lasagna slice on a plate', 'Photo by Someone', 'Serves 6'],
    ['Creamy Coconut Noodle Bowls', "Tilda's Kitchen Notebook", 'Creamy Coconut Noodle Bowls'],
    ['Creamy Coconut Noodle Bowls', 'Home', 'Print', "Tilda's Kitchen Notebook", 'Creamy Coconut Noodle Bowls', 'Serves 4'],
    ['Grilled Swordfish with Mint Pesto', 'Grilled Swordfish with Mint Pesto', 'Recipe courtesy of Gil Marrow'],
    ['Grilled Swordfish with Mint Pesto', 'Recipes', 'Grilled Swordfish with Mint Pesto', 'Recipe courtesy of Gil Marrow'],
    // A line that uses the recipe's food, or is repeated, beats one that does neither.
    ['Creamy Coconut Noodle Bowls', 'Moss Lane', 'Creamy Coconut Noodle Bowls'],
    ['Creamy coconut linguine', 'Larder & Lane', 'Creamy coconut linguine', 'Creamy coconut linguine', 'Serves 4'],
    ['Smoky mint and noodle broth', 'Hearth Weekly', 'Smoky mint and noodle broth', 'By Olu Femi', 'Serves 4'],
    ['Creamy mint & noodle broth', 'Creamy mint & noodle broth', 'Rob Ainsworth', 'Preparation and cooking time', 'Prep: 10 mins', 'Print'],
    ['Cullen Skink', 'Print', 'Cullen Skink', 'By Jo Hart', 'Serves 4'],
    ['Roasted noodle soup', 'Home', 'Print', 'Soups', 'Noodle Soups', 'Roasted noodle soup', 'Serves 4'],
  ]) assert.equal(recipeUnder(...top), title, top.join(' / '));
});

test('200 KB of pasted page is read quickly even on a busy machine, and nothing hostile gets stuck', () => {
  const big = (piece: string, size = 200_000) => piece.repeat(Math.ceil(size / piece.length));
  const timed = (name: string, read: () => unknown, limit = 3000) => {
    const began = performance.now();
    const result = read();
    const took = performance.now() - began;
    assert.ok(took < limit, `${name} took ${Math.round(took)} ms`);
    return result;
  };
  for (const name of names) timed(name, () => readRecipeText(big(paste(name))));
  // Hostile repetition may be slower, never by the square of its length.
  for (const piece of [
    paste('note').replaceAll('\n', ' '), 'Ingredients\n', 'Ingredients for the pie\n', 'Ingredients for the pie\n1 cup flour\n', 'Ingredients\nMethod\n', 'For the pie\nIngredients\n1 cup flour\nMethod\nMix the flour.\n', '1. Mix.\nWatch Next\n', 'Mix the flour.\nMost Popular\n', 'Mix the flour.\nMost Popular\nPans\n', 'For the pie\n', 'Kitchen Table\n', '© Kitchen\n', 'Method\nPrint\n', '1 cup flour\n', '2 cups\nflour\n', 'flour ',
    'a', '1', '1.', '1 ', '-', ' ', '\u00a0', '\n', ':', '1x/', '1x////////', '/', '(', '•', '▢1 cup flour', '1. Mix.2. Bake.', 'a: ', 'Aa / ', 'Aa Bb ', 'by ', 'Prep 10 mins ', 'Prep\n', 'Prep\n10 mins\n', '10 mins ', '½', 'Ingredients: a Method: b ', '.Aa', '*', '#', 'x\u0000', 'https://a.example/', ')', 'Notes\n1 cup flour\n', 'Notes\nx\nMix the flour until smooth.\n', 'You May Also Like\nMix the flour.\n', 'Larder & Lane\nFlour Soup\n', 'Tips\nSalt\n', 'Icing\n1. Mix the flour.\n', 'Mix the flour. ',
  ]) {
    timed(JSON.stringify(piece.slice(0, 30)), () => readRecipeText(big(piece, 100_000)), 3000);
    timed(`word then ${JSON.stringify(piece.slice(0, 30))}`, () => readRecipeText(`Soup\nIngredients\n1 cup ${big(piece, 50_000)}a\nMethod\nMix ${big(piece, 50_000)}a`), 3000);
    timed('as input', () => readImportInput(big(piece)));
  }
  for (const piece of ['<!--', '<script ', '<script "', '<script type="application/ld+json">', '<script type="application/ld+json">{</script>', '<', '&', '&lt;p', '[', '{"a":', '{"@type":"Recipe","name":"a","recipeIngredient":["b"]},']) {
    for (const wrap of [(html: string) => html, (html: string) => ld(html), (html: string) => ld({ '@type': 'Recipe', name: html, recipeIngredient: [html], recipeInstructions: html })]) timed(`page of ${piece}`, () => readRecipePage(wrap(big(piece, 1_500_000)), PAGE), 3000);
  }
});
