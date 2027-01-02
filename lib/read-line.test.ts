// Invented lines only. What is expected was worked out from "a corrected amount is used everywhere,
// and everything else on the line stays", not from the code.
import assert from 'node:assert/strict';
import test from 'node:test';

import { editedReading } from './import-review.ts';
import { readLine } from './read-line.ts';
import { draftOf, fieldsToSave, type IngredientEdit } from './recipe-edit.ts';
import type { Reading } from './recipe-reading/shape.js';
import { scaledCookStep, scaledLines, scaledReading } from './scaled-recipe.ts';
import { itemsFromRecipe } from './shopping/from-recipe.ts';
import { combine } from './shopping/list.ts';

const NEIGHBOUR = { id: 'n', line: 1, quantity: 3, unit: 'tablespoon', name: 'pretend oil', notes: null };

type Case = {
  line: string;
  read: [quantity: number | null, unit: string | null, name: string, notes: string | null];
  edit: IngredientEdit;
  written: string;
  notes: string | null;
  /** The amount on the page, in cook mode, on the checklist and on the list: Original and Double. */
  shows?: { written: [string, string]; metric: [string, string]; imperial?: [string, string] };
};

const CASES: Record<string, Case> = {
  'a misread amount still takes its other measure': {
    line: '1 cup (240 ml) broth', read: [2, 'cup', 'broth', '240 ml'], edit: { quantity: '3' },
    written: '3 cups broth', notes: null, shows: { written: ['3 cups', '6 cups'], metric: ['710 ml', '1,420 ml'] },
  },
  'a measure after "or" goes': {
    line: '1 cup yogurt or 225 g', read: [1, 'cup', 'yogurt', 'or 225 g'], edit: { quantity: '3' },
    written: '3 cups yogurt', notes: null,
  },
  'a slash measure before the name goes': {
    line: '1 cup/ 240 g broth', read: [1, 'cup', 'broth', '240 g'], edit: { quantity: '3' },
    written: '3 cups broth', notes: null, shows: { written: ['3 cups', '6 cups'], metric: ['710 ml', '1,420 ml'] },
  },
  'a bracketed measure after the name goes': {
    line: '1 cup broth (240 ml), warmed', read: [1, 'cup', 'broth', '240 ml, warmed'], edit: { quantity: '3' },
    written: '3 cups broth, warmed', notes: 'warmed',
  },
  'a measure said after a comma and "about" goes': {
    line: '2 cups millet, about 400 g, rinsed', read: [2, 'cup', 'millet', 'about 400 g, rinsed'], edit: { quantity: '3' },
    written: '3 cups millet, rinsed', notes: 'rinsed',
  },
  'fluid ounces stay fluid': {
    line: '8 fl. oz. (240 ml) stock, warmed', read: [8, 'ounce', 'stock', 'fluid ounces, 240 ml, warmed'], edit: { quantity: '12' },
    written: '12 fl. oz. stock, warmed', notes: 'fluid ounces, warmed', shows: { written: ['12 fluid ounces', '24 fluid ounces'], metric: ['355 ml', '710 ml'] },
  },
  'a range is replaced whole': {
    line: 'About 1–2 cups millet', read: [1, 'cup', 'millet', 'to 2 cups'], edit: { quantity: '3' },
    written: 'About 3 cups millet', notes: null, shows: { written: ['3 cups', '6 cups'], metric: ['710 ml', '1,420 ml'] },
  },
  'a per cent is part of the name': {
    line: '2% milk, cold', read: [null, null, '2% milk', 'cold'], edit: { quantity: '3', unit: 'cup' },
    written: '3 cups 2% milk, cold', notes: 'cold',
  },
  'a flour grade is no amount': {
    line: '00 flour, sifted', read: [null, null, '00 flour', 'sifted'], edit: { quantity: '3', unit: 'cup' },
    written: '3 cups 00 flour, sifted', notes: 'sifted',
  },
  'a thickness stays': {
    line: '2 ½-inch slices of sourdough', read: [2, 'slice', 'sourdough', '½-inch thick'], edit: { quantity: '3' },
    written: '3 ½-inch slices of sourdough', notes: '½-inch thick',
  },
  'a measure between the count and its unit goes': {
    line: '2 (30 g) tbsp paste', read: [2, 'tablespoon', 'paste', '30 g'], edit: { quantity: '3' },
    written: '3 tbsp paste', notes: null,
  },
  'a size of one container stays': {
    line: '2 (400 g) tins plum tomatoes', read: [2, 'tin', 'plum tomatoes', '400 g each'], edit: { quantity: '3' },
    written: '3 (400 g) tins plum tomatoes', notes: '400 g each',
  },
  'an extra for something else stays': {
    line: '1 cup plus 2 tbsp (for topping) sugar', read: [1, 'cup', 'sugar', 'plus 2 tbsp (for topping)'], edit: { quantity: '2' },
    written: '2 cups plus 2 tbsp (for topping) sugar', notes: 'plus 2 tbsp (for topping)',
  },
  'shares of a divided amount stay': {
    line: '100 g butter (50 g + 50 g), divided', read: [100, 'g', 'butter', '50 g + 50 g, divided'], edit: { quantity: '150' },
    written: '150 g butter (50 g + 50 g), divided', notes: '50 g + 50 g, divided',
  },
  'another thing after "or" stays': {
    line: '20 g cocoa powder or 30 g carob powder', read: [20, 'g', 'cocoa powder', 'or 30 g carob powder'], edit: { quantity: '40' },
    written: '40 g cocoa powder or 30 g carob powder', notes: 'or 30 g carob powder',
  },
  'a count word after the name agrees': {
    line: '2 garlic cloves, minced', read: [2, 'clove', 'garlic', 'minced'], edit: { quantity: '1' },
    written: '1 garlic clove, minced', notes: 'minced',
  },
  'another count word takes its place': {
    line: '2 garlic cloves, minced', read: [2, 'clove', 'garlic', 'minced'], edit: { unit: 'head' },
    written: '2 garlic heads, minced', notes: 'minced',
  },
  'an amount in two measures is one amount': {
    line: '1 cup and 2 tbsp paste', read: [1.125, 'cup', 'paste', 'and 2 tbsp'], edit: { quantity: '2' },
    written: '2 cups paste', notes: null, shows: { written: ['2 cups', '4 cups'], metric: ['473 ml', '946 ml'] },
  },
  'a name the line does not give leaves its words': {
    line: '1 cup AP flour, sifted twice', read: [1, 'cup', 'all-purpose flour', 'sifted'], edit: { quantity: '2', name: 'bread flour' },
    written: '2 cups AP flour, sifted twice', notes: 'sifted',
  },
  'a number said with "and" is one number': {
    line: '1 and ½ cups (360 ml) broth', read: [1.5, 'cup', 'broth', '360 ml'], edit: { quantity: '3' },
    written: '3 cups broth', notes: null, shows: { written: ['3 cups', '6 cups'], metric: ['710 ml', '1,420 ml'] },
  },
  'a unit given to a count word in the name goes after the number': {
    line: '2 garlic cloves, minced', read: [2, null, 'garlic cloves', 'minced'], edit: { unit: 'head' },
    written: '2 heads garlic cloves, minced', notes: 'minced',
  },
  'a length is no amount of a weight': {
    line: '1-inch piece ginger (15 g)', read: [15, 'g', 'ginger', '1-inch piece'], edit: { quantity: '30' },
    written: '1-inch piece ginger (30 g)', notes: '1-inch piece',
  },
  'a later figure that is the only one to match is the amount': {
    line: 'Grated rind and juice from 2 limes', read: [2, null, 'limes', null], edit: { quantity: '3' },
    written: 'Grated rind and juice from 3 limes', notes: null,
  },
};

Object.assign(CASES, {
  'a second measure after a comma is part of the amount': {
    line: '1 cup, plus 2 tbsp, tamarind water', read: [1.125, 'cup', 'tamarind water', 'plus 2 tbsp'], edit: { quantity: '2' },
    written: '2 cups, tamarind water', notes: null, shows: { written: ['2 cups', '4 cups'], metric: ['473 ml', '946 ml'] },
  },
  'and so is one on a divided line': {
    line: '1 cup plus 2 tbsp extra-pale milkweed nectar, divided', read: [1.125, 'cup', 'extra-pale milkweed nectar', 'plus 2 tbsp, divided'], edit: { quantity: '2' },
    written: '2 cups extra-pale milkweed nectar, divided', notes: 'divided', shows: { written: ['2 cups', '4 cups'], metric: ['473 ml', '946 ml'] },
  },
  'a range said again in the note goes': {
    line: '2–3 rambutans, peeled', read: [2, null, 'rambutans', '2–3'], edit: { quantity: '4' },
    written: '4 rambutans, peeled', notes: null,
  },
  'a range in one unit twice goes from the note whole': {
    line: '1 cup to 2 cups mugwort infusion', read: [1, 'cup', 'mugwort infusion', '1 cup to 2 cups'], edit: { quantity: '3' },
    written: '3 cups mugwort infusion', notes: null, shows: { written: ['3 cups', '6 cups'], metric: ['710 ml', '1,420 ml'] },
  },
  'a scant measure goes from the line and the note': {
    line: '1 cup lupin flour (scant 100 g)', read: [1, 'cup', 'lupin flour', '100 g'], edit: { quantity: '3' },
    written: '3 cups lupin flour', notes: null, shows: { written: ['3 cups', '6 cups'], metric: ['710 ml', '1,420 ml'] },
  },
  'a range the reading worded its own way goes with its words': {
    line: '2 to 3 lb quinces (1 to 1.5 kg)', read: [2, 'pound', 'quinces', 'range of 2-3 lb'], edit: { quantity: '4' },
    written: '4 lb quinces', notes: null,
  },
  'a count said again with more of it stays': {
    line: '1 pumpkin (1 medium, peeled)', read: [1, null, 'pumpkin', '1 medium, peeled'], edit: { quantity: '2' },
    written: '2 pumpkin (1 medium, peeled)', notes: '1 medium, peeled',
  },
  'a second measure said two ways stays whole': {
    line: '1 cup broth, plus 2 tbsp/30 ml', read: [1.125, 'cup', 'broth', 'plus 2 tbsp/30 ml'], edit: { quantity: '2' },
    written: '2 cups broth, plus 2 tbsp/30 ml', notes: 'plus 2 tbsp/30 ml',
  },
  'a measure only the note gives goes': {
    line: '1 cup waxy sorghum', read: [1, 'cup', 'waxy sorghum', '175 g'], edit: { quantity: '2' },
    written: '2 cups waxy sorghum', notes: null,
  },
  'another thing\'s amount stays in the note': {
    line: '1 cup cocoa or 1 cup carob', read: [1, 'cup', 'cocoa', 'or 1 cup carob'], edit: { quantity: '2' },
    written: '2 cups cocoa or 1 cup carob', notes: 'or 1 cup carob',
  },
  'a size said again in other words stays in the note': {
    line: '2 (400 g) tins plum tomatoes', read: [2, 'tin', 'plum tomatoes', 'tins (400 g)'], edit: { quantity: '3' },
    written: '3 (400 g) tins plum tomatoes', notes: 'tins (400 g)',
  },
  'a second measure named as extra stays': {
    line: '1 cup syrup, plus 2 tbsp extra for brushing', read: [1.125, 'cup', 'syrup', 'plus 2 tbsp extra for brushing'], edit: { quantity: '4' },
    written: '4 cups syrup, plus 2 tbsp extra for brushing', notes: 'plus 2 tbsp extra for brushing',
  },
  'a second measure after words of its own stays': {
    line: '1 cup tansy cordial, warmed, and 2 tbsp at the end', read: [1.125, 'cup', 'tansy cordial', 'warmed, and 2 tbsp at the end'], edit: { quantity: '4' },
    written: '4 cups tansy cordial, warmed, and 2 tbsp at the end', notes: 'warmed, and 2 tbsp at the end',
  },
} satisfies Record<string, Case>);

const UNITS = ['written', 'metric', 'imperial'] as const;

function saved(route: 'edit' | 'review', { line, read: [quantity, unit, name, notes], edit }: Case, step = 'Stir it in.', share: number | null = 1) {
  const text = `${line}\n3 tbsp pretend oil`;
  const reading: Reading = { version: 1, ingredients: [{ id: 'i', line: 0, quantity, unit, name, notes }, NEIGHBOUR], steps: [{ line: 0, uses: [{ ingredientId: 'i', share }] }] };
  if (route === 'review') {
    const edited = editedReading(reading, { i: edit }, text);
    return { ingredients: edited.ingredients, reading: edited.reading, steps: step };
  }
  const result = fieldsToSave({ ...draftOf('Invented', { ingredients: text, steps: step, reading }), edits: { i: edit } });
  assert.ok('fields' in result);
  return { ingredients: result.fields.ingredients, reading: result.fields.reading!, steps: step };
}

/** The amount each place says of the corrected ingredient. */
function shown(content: ReturnType<typeof saved>, factor: number, system: (typeof UNITS)[number]) {
  const written = { kind: 'written' as const, ...content };
  const items = itemsFromRecipe({ id: 'invented', title: 'Invented', content: written }, factor, system);
  const listed = combine(items.map((item, at) => ({ ...item, id: String(at), done: false, createdAt: '2027-01-01' })));
  return {
    page: scaledReading(content.reading, factor, system, content.ingredients).ingredients[0].amount,
    cook: scaledCookStep(written, { id: 'written-0', instruction: content.steps }, factor, system).rows?.[0]?.amount,
    // The amount cook mode puts inside a step that names the ingredient.
    step: scaledCookStep(written, { id: 'written-0', instruction: content.steps }, factor, system).pieces.find(piece => piece.amount)?.amount,
    checklist: items[0].amount,
    list: listed.find(one => one.items[0].id === '0')?.amount,
    line: scaledLines(content.ingredients, factor, system, true).split('\n')[0],
  };
}

for (const route of ['edit', 'review'] as const) {
  for (const [label, example] of Object.entries(CASES)) {
    test(`${route}: ${label}`, () => {
      const content = saved(route, example, `Add the ${example.read[2]}.`);
      assert.equal(content.ingredients.split('\n')[0], example.written);
      const row = content.reading.ingredients[0];
      assert.equal(row.notes, example.notes);
      if (example.edit.name) assert.equal(row.name, example.edit.name);
      assert.equal(content.ingredients.split('\n')[1], '3 tbsp pretend oil');
      assert.deepEqual(content.reading.ingredients[1], NEIGHBOUR);
      if (!example.shows) return;
      for (const system of UNITS) {
        const amounts: [string, string] = example.shows[system] ?? example.shows.written;
        for (const factor of [1, 2]) {
          const { line, ...places } = shown(content, factor, system);
          const amount: string = amounts[factor - 1];
          assert.deepEqual(places, { page: amount, cook: amount, step: amount, checklist: amount, list: amount }, `${system} ×${factor}: ${line}`);
        }
      }
    });
  }

  test(`${route}: two rows of one name add up on the shopping list with the corrected amount`, () => {
    const text = '1 cup (240 ml) broth\n1 cup broth';
    const row = (id: string, line: number, notes: string | null) => ({ id, line, quantity: 1, unit: 'cup', name: 'broth', notes });
    const reading: Reading = { version: 1, ingredients: [row('i', 0, '240 ml'), row('n', 1, null)], steps: [] };
    const result = route === 'review' ? editedReading(reading, { i: { quantity: '3' } }, text)
      : fieldsToSave({ ...draftOf('Invented', { ingredients: text, steps: 'Stir.', reading }), edits: { i: { quantity: '3' } } });
    const content = 'fields' in result ? { ingredients: result.fields.ingredients, reading: result.fields.reading!, steps: 'Stir.' }
      : { ingredients: (result as ReturnType<typeof editedReading>).ingredients, reading: (result as ReturnType<typeof editedReading>).reading, steps: 'Stir.' };
    const items = itemsFromRecipe({ id: 'invented', title: 'Invented', content: { kind: 'written', ...content } }, 1, 'written');
    assert.deepEqual(combine(items.map((item, at) => ({ ...item, id: String(at), done: false, createdAt: '2027-01-01' }))).map(one => one.amount), ['4 cups']);
  });

  test(`${route}: a step that used the whole goes on using the whole, in the words it had`, () => {
    const example: Case = { line: '1 cup (120 g) bread flour', read: [1, 'cup', 'bread flour', '120 g'], edit: { quantity: '2' }, written: '', notes: null };
    const content = saved(route, example, 'Add 1 cup bread flour.');
    assert.equal(content.steps, 'Add 1 cup bread flour.');
    assert.equal(content.reading.steps[0].uses[0].share, 1);
    assert.equal(shown(content, 1, 'written').cook, '2 cups');
    assert.equal(shown(content, 2, 'written').cook, '4 cups');
  });
}

test('edit: a step that names a part keeps that part of the new whole', () => {
  const example: Case = { line: '180 g chocolate, divided', read: [180, 'g', 'chocolate', 'divided'], edit: { quantity: '270' }, written: '', notes: null };
  const content = saved('edit', example, 'Melt 90 g chocolate.', 0.5);
  assert.ok(Math.abs(content.reading.steps[0].uses[0].share! - 1 / 3) < 0.001);
});

test('the reader names what each figure is', () => {
  const roles = (line: string, unit: string | null = 'cup') => readLine(line, { quantity: 1, unit }).map(figure => figure.role);
  assert.deepEqual(roles('1 cup (240 ml) stock'), ['total', 'same']);
  assert.deepEqual(roles('1 cup plus 2 tbsp for dusting'), ['total', 'extra']);
  assert.deepEqual(roles('100 g (50 g + 50 g), divided', 'g'), ['total', 'share', 'share']);
  assert.deepEqual(roles('1 (14 oz) can beans', 'can'), ['total', 'size']);
  assert.deepEqual(roles('1 cup cocoa or 30 g carob'), ['total', 'choice']);
  assert.deepEqual(roles('1 cup nuts from a 200 g bag'), ['total', 'size']);
  assert.deepEqual(roles('1 cup nuts and 2 figs'), ['total', 'unsure']);
});
