import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { readImportInput, readRecipePage, readRecipeText, sameSource } from './recipe-import.js';

const PAGE = 'https://kitchen.example/recipes/barley-soup';
const lines = (...items) => items.join('\n');
const ld = (data, open = '<script type="application/ld+json">') => `${open}${typeof data === 'string' ? data : JSON.stringify(data)}</script>`;
const recipe = extra => ({ '@context': 'https://schema.org', '@type': 'Recipe', name: 'Barley Soup', recipeIngredient: ['1 cup barley', '6 cups stock'], recipeInstructions: ['Rinse the barley.', 'Simmer in the stock.'], ...extra });
const draftOf = html => {
  const read = readRecipePage(html, PAGE);
  assert.equal(read.kind, 'recipe');
  return read.draft;
};

test('an address, alone or inside a share sentence, is a link', () => {
  const link = url => ({ kind: 'link', url });
  assert.deepEqual(readImportInput('  https://kitchen.example/soup?id=3 \n'), link('https://kitchen.example/soup?id=3'));
  assert.deepEqual(readImportInput('kitchen.example/soup'), link('https://kitchen.example/soup'));
  assert.deepEqual(readImportInput('www.kitchen.example'), link('https://www.kitchen.example/'));
  assert.deepEqual(readImportInput('HTTP://127.0.0.1:4100/soup'), link('http://127.0.0.1:4100/soup'));
  assert.deepEqual(readImportInput('Try this barley soup! (https://kitchen.example/soup_(thick)).'), link('https://kitchen.example/soup_(thick)'));
  assert.deepEqual(readImportInput('[Soup](https://kitchen.example/soup)'), link('https://kitchen.example/soup'));
  assert.deepEqual(readImportInput('Barley soup www.kitchen.example/soup, so good'), link('https://www.kitchen.example/soup'));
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
    steps: lines('Rinse the barley.', 'Simmer at <200°F.'), yield: '4 bowls', totalMinutes: 90, source: PAGE, leftOut: [],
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
  for (const html of ['', '<p>Soup</p>', ld({ '@type': 'Article', name: 'Soup' }), ld(recipe({ recipeIngredient: [], recipeInstructions: ' ' })), `<script>${good}</script>`, null]) assert.deepEqual(readRecipePage(html, PAGE), { kind: 'none' });
});

test('the main recipe is found inside graphs and lists: page address, then completeness, then order', () => {
  const other = name => recipe({ name, recipeYield: '2', totalTime: 'PT5M' });
  const title = data => draftOf(ld(data)).title;
  assert.equal(title({ '@graph': [{ '@type': 'WebPage' }, other('Side'), recipe({ '@type': ['Thing', 'https://schema.org/Recipe'], mainEntityOfPage: { '@id': `${PAGE}/#page` } })] }), 'Barley Soup');
  assert.equal(title({ '@type': 'WebPage', mainEntity: recipe() }), 'Barley Soup');
  assert.equal(title({ '@type': 'ItemList', itemListElement: [{ '@type': 'ListItem', item: recipe() }, { '@type': 'ListItem', item: other('Fuller') }] }), 'Fuller');
  assert.equal(title([recipe({ name: 'First' }), recipe({ name: 'Second' })]), 'First');
  assert.equal(title([other('Side'), recipe({ url: '/recipes/barley-soup?utm_source=x' })]), 'Barley Soup');
});

test('instructions keep every word in order: sections, step names, nested directions', () => {
  const steps = recipeInstructions => draftOf(ld(recipe({ recipeInstructions }))).steps;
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
  const minutes = facts => draftOf(ld(recipe(facts))).totalMinutes;
  assert.equal(minutes({ totalTime: 'P1DT2H' }), 1560);
  assert.equal(minutes({ totalTime: 'P0Y0M0DT0H35M0.000S' }), 35);
  assert.equal(minutes({ totalTime: 'PT0M', prepTime: 'PT10M', cookTime: 'PT1H' }), 70);
  for (const facts of [{}, { totalTime: 'soon' }, { totalTime: 'PT' }, { totalTime: 'P' }, { totalTime: '45' }, { prepTime: 'PT10M' }, { totalTime: 'PT999999H' }, { totalTime: null }]) assert.equal(minutes(facts), null, JSON.stringify(facts));
  const serves = recipeYield => draftOf(ld(recipe({ recipeYield }))).yield;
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
    leftOut: ['Serves 4', 'Total time: 1 hr 5 mins', 'INGREDIENTS:', '## Method'],
  });
});

test('no headings: the run of quantities is the ingredients and the cooking after it is the method', () => {
  assert.deepEqual(readRecipeText('3 Bean Salad\n1 can kidney beans\n1 can chickpeas\nsalt\n200g green beans\n\nDrain the beans.\nToss with salt.'), {
    title: '3 Bean Salad', ingredients: lines('1 can kidney beans', '1 can chickpeas', 'salt', '200g green beans'), steps: lines('Drain the beans.', 'Toss with salt.'), yield: '', totalMinutes: null, source: '', leftOut: [],
  });
});

test('text that is not a recipe is all left out, unchanged', () => {
  const text = 'Thanks for having us on Sunday, it was lovely to see everyone again and catch up.\nSee you soon.';
  assert.deepEqual(readRecipeText(text), { title: '', ingredients: '', steps: '', yield: '', totalMinutes: null, source: '', leftOut: text.split('\n') });
  assert.deepEqual(readRecipeText(''), { title: '', ingredients: '', steps: '', yield: '', totalMinutes: null, source: '', leftOut: [] });
});

// Every page below is invented and laid out the way a different kind of site copies.
const paste = name => readFileSync(new URL(`./recipe-import-fixtures/${name}.txt`, import.meta.url), 'utf8');
const squash = text => text.replace(/[\s\u200b]+/g, '');
const unmarked = text => squash(text.replace(/[▢☐•#*]|^\s*[-–] /gm, ''));
const withoutStepNumber = text => text.replace(/^(?:step)?\d{1,2}[.):]?/i, '');

/** Every pasted line is in a field or in leftOut, once each, and nothing else is. */
function assertAccountedFor(text, draft) {
  const outputs = [draft.title, draft.source, ...draft.ingredients.split('\n'), ...draft.steps.split('\n'), ...draft.leftOut].filter(Boolean).map(unmarked);
  const everything = unmarked(text);
  for (const output of outputs) assert.ok(everything.includes(output), `invented: ${output}`);
  const waiting = [...outputs].sort((a, b) => b.length - a.length);
  for (const line of text.split(/\r\n?|\n/)) {
    let rest = unmarked(line);
    while (rest) {
      const found = waiting.findIndex(output => output && (rest.startsWith(output) || withoutStepNumber(rest).startsWith(output)));
      if (found >= 0) {
        rest = (rest.startsWith(waiting[found]) ? rest : withoutStepNumber(rest)).slice(waiting[found].length);
        waiting.splice(found, 1);
      } else {
        assert.ok(withoutStepNumber(rest) === '' || outputs.some(output => output.includes(rest)), `lost: ${line}\nstill missing: ${rest}`);
        rest = '';
      }
    }
  }
}

const pages = {
  magazine: {
    title: 'Smoky White Bean and Kale Skillet With Lemon Crumbs', yield: '4 to 6 servings', totalMinutes: 55,
    ingredients: lines('For the Crumbs:', '1 cup (60g) fresh breadcrumbs', '2 tablespoons (30ml) extra-virgin olive oil', '1 teaspoon grated lemon zest, from 1 lemon', 'For the Beans:', '1/4 cup (60ml) extra-virgin olive oil, plus more for drizzling', '1 medium yellow onion (8 ounces; 227g), diced', '4 medium cloves garlic, thinly sliced', '2 teaspoons (4g) smoked paprika', '1 1/2 pounds (680g) lacinato kale, stems removed, leaves torn', 'Three 15-ounce cans white beans, drained, or 4 1/2 cups cooked beans (see notes)', '1 1/2 cups (355ml) vegetable stock or water', 'Kosher salt and freshly ground black pepper'),
    steps: lines('For the Crumbs: In a 12-inch cast iron skillet, stir breadcrumbs with oil over medium heat until golden, about 5 minutes. Stir in lemon zest, season with salt, and scrape into a bowl.', 'For the Beans: Wipe out skillet. Heat oil over medium heat until shimmering. Add onion and garlic and cook, stirring, until softened, about 6 minutes.', 'Add paprika and cook, stirring constantly, until fragrant, about 30 seconds. Working in batches, add kale, letting each batch wilt before adding the next.', 'Mash 1 cup of the beans with a fork. Add mashed beans, whole beans, and stock to skillet. Bring to a simmer and cook until sauce is thick and glossy, 15 to 20 minutes. Season with salt and pepper.', 'Top with crumbs, drizzle with oil, and serve straight from the pan.'),
  },
  'recipe-card': {
    title: 'Brown Butter Oat Cookies', yield: '18 cookies', totalMinutes: 82,
    ingredients: lines('¾ cup unsalted butter', '1 cup dark brown sugar packed', '1 large egg room temperature', '2 teaspoons vanilla extract', '1 ¼ cups all-purpose flour', '½ teaspoon baking soda', '1 ½ cups old fashioned oats', 'flaky salt optional'),
    steps: lines('Melt the butter in a light colored saucepan over medium heat. Swirl until it foams and turns amber, 5 to 7 minutes. Pour into a large bowl and cool for 10 minutes.', 'Whisk the brown sugar into the butter, then the egg and vanilla.', 'Fold in the flour, baking soda and oats. Cover and chill for 1 hour.', 'Preheat oven to 350°F. Line 2 baking sheets with parchment.', "Scoop 18 mounds and bake for 10 minutes until the edges are set. The middles will look underdone. That's right!", 'Sprinkle with flaky salt and let cool on the sheets.'),
  },
  newspaper: {
    title: 'Lemony Red Lentil Soup With Toasted Cumin', yield: '4 servings', totalMinutes: 45,
    ingredients: lines('3 tablespoons olive oil, plus more for serving', '1 large onion, chopped', '2 garlic cloves, minced', '1 tablespoon tomato paste', '1½ teaspoons cumin seeds, toasted and ground', '¼ teaspoon kosher salt, more to taste', 'Pinch of ground chile, more to taste', '1 quart chicken or vegetable broth', '1 cup red lentils', 'Juice of ½ lemon, more to taste', 'Chopped fresh cilantro, for serving'),
    steps: lines('In a large pot, heat 3 tablespoons oil over high heat until hot and shimmering. Add onion and garlic, and sauté until golden, about 4 minutes.', 'Stir in tomato paste, cumin, salt and chile, and sauté for 2 minutes longer.', 'Add broth, 2 cups water and lentils. Bring to a simmer, then partly cover pot and turn heat to medium-low. Simmer until lentils are soft, about 30 minutes. Taste and add salt if necessary.', 'Using an immersion blender, purée half the soup, then return it to the pot. The soup should be somewhat chunky.', 'Reheat soup if necessary, then stir in lemon juice and cilantro. Serve drizzled with good olive oil.'),
  },
  phone: {
    title: 'Sticky Ginger Tofu', yield: '4', totalMinutes: 35,
    ingredients: lines('1 (14 ounce) block extra-firm tofu, pressed', '2 tablespoons cornstarch', '3 tablespoons neutral oil', '1/4 cup soy sauce', '2 tablespoons honey', '1 tablespoon grated fresh ginger', '2 scallions, sliced', 'Cooked rice, for serving'),
    steps: lines('Cut tofu into 1-inch cubes and toss with cornstarch until coated.', 'Heat oil in a nonstick skillet over medium-high heat. Cook tofu, turning, until crisp on all sides, 10 to 12 minutes.', 'Whisk soy sauce, honey and ginger. Pour over tofu and cook until sticky, 2 minutes.', 'Top with scallions and serve over rice.'),
  },
  british: {
    // "Prep 35, cook 45, plus chilling" is not a stated total, so the time is left to the person.
    title: 'Leek, potato & cheddar pasties', yield: '6', totalMinutes: null,
    ingredients: lines('For the pastry', '450g plain flour, plus extra for dusting', '1 tsp fine salt', '225g cold butter, cubed', '1 egg, beaten, to glaze', 'For the filling', '2 leeks, trimmed and finely sliced (about 300g)', '350g waxy potatoes, cut into 1cm cubes', '1 tbsp wholegrain mustard', '150g mature cheddar, grated', 'small handful thyme leaves'),
    steps: lines('Rub the butter into the flour and salt until it looks like breadcrumbs. Stir in 6-8 tbsp cold water to make a firm dough. Wrap and chill for 30 mins.', 'Meanwhile, fry the leeks in a knob of butter for 8 mins until soft. Tip into a bowl with the potatoes, mustard, cheddar and thyme, then season well.', 'Heat the oven to 200C/180C fan/gas 6. Roll out the pastry and cut six 20cm circles. Divide the filling between them, brush the edges with egg, fold over and crimp.', 'Brush with more egg and bake for 40-45 mins until deep golden. Will keep in the fridge for three days.'),
  },
  note: {
    title: "Grandad's Rhubarb Fool", yield: '', totalMinutes: null,
    ingredients: lines('500g rhubarb, chopped', '100 g sugar', 'juice of 1 orange', '300ml double cream', 'a few ginger biscuits, crushed'),
    steps: lines('stew the rhubarb with the sugar and orange juice til soft, 10 mins or so', 'let it go completely cold!!', 'whip the cream to soft peaks', 'fold together, not too much, you want streaks', 'into glasses, biscuits on top'),
  },
};

for (const [name, expected] of Object.entries(pages)) {
  test(`a whole ${name} paste gives the recipe exactly and accounts for every line`, () => {
    const text = paste(name);
    const draft = readRecipeText(text);
    const { leftOut, ...fields } = draft;
    assert.deepEqual(fields, { source: '', ...expected });
    assertAccountedFor(text, draft);
    for (const messy of [text.replaceAll('\n', '\r\n'), text.replaceAll('\n', '\n\n'), text.replaceAll(' ', '\u00a0'), text.replaceAll('\n', ' \n\t')]) assert.deepEqual(readRecipeText(messy), draft);
  });
}

test('200 KB of anything pasted, and a 5 MB page, are read in well under a second', () => {
  const big = (piece, size = 200_000) => piece.repeat(Math.ceil(size / piece.length));
  const timed = (name, read) => {
    const began = performance.now();
    const result = read();
    const took = performance.now() - began;
    assert.ok(took < 900, `${name} took ${Math.round(took)} ms`);
    return result;
  };
  for (const piece of [
    paste('magazine'), paste('phone'), paste('note').replaceAll('\n', ' '), 'Ingredients\n', 'Ingredients for the pie\n', 'Ingredients for the pie\n1 cup flour\n', 'Ingredients\nMethod\n', 'Method\nPrint\n', '1 cup flour\n', '2 cups\nflour\n', 'flour ',
    'a', '1', '1.', '1 ', '-', ' ', '\u00a0', '\n', ':', '1x/', '1x////////', '/', '(', '•', '▢1 cup flour', '1. Mix.2. Bake.', 'a: ', 'Aa / ', 'Aa Bb ', 'by ', 'Prep 10 mins ', 'Prep\n', 'Prep\n10 mins\n', '10 mins ', '½', 'Ingredients: a Method: b ', '.Aa', '*', '#', 'x\u0000', 'https://a.example/', ')',
  ]) {
    timed(JSON.stringify(piece.slice(0, 30)), () => readRecipeText(big(piece)));
    timed(`word then ${JSON.stringify(piece.slice(0, 30))}`, () => readRecipeText(`Soup\nIngredients\n1 cup ${big(piece)}a\nMethod\nMix ${big(piece)}a`));
    timed('as input', () => readImportInput(big(piece)));
  }
  for (const piece of ['<!--', '<script ', '<script "', '<script type="application/ld+json">', '<script type="application/ld+json">{</script>', '<', '&', '&lt;p', '[', '{"a":', '{"@type":"Recipe","name":"a","recipeIngredient":["b"]},']) {
    for (const wrap of [html => html, html => ld(html), html => ld({ '@type': 'Recipe', name: html, recipeIngredient: [html], recipeInstructions: html })]) timed(`page of ${piece}`, () => readRecipePage(wrap(big(piece, 5_000_000 / 3)), PAGE));
  }
});
