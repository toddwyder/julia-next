import assert from 'node:assert/strict';
import test from 'node:test';

import { grows, mentions, type Context } from './second-amounts.ts';

const words = { number: String.raw`(?:\d+\s+\d+\/\d+|\d+\s*[½¼¾]|\d+\/\d+|\d*\.\d+|\d+|[½¼¾])`, unit: 'cups?|tbsp|tsp|oz|ounces?|lbs?|grams?|g|kg|ml|cans?|cloves?' };
const line: Context = { packaged: false, pieces: false, beforeName: false, quantity: null };
const growing = (text: string, context: Partial<Context> = {}) => {
  const all = mentions(text, words);
  const said = { ...line, ...context };
  return all.filter((_, index) => grows(text, all, index, words, said)).map(one => text.slice(one.start, one.end));
};

test('a weight, a volume or a marked count further along follows the servings', () => {
  assert.deepEqual(growing('light (110 grams)'), ['110 grams']);
  assert.deepEqual(growing('about 4'), ['4']);
  assert.deepEqual(growing('or 2 sweet ones'), ['2']);
  assert.deepEqual(growing('from one 15-ounce can'), ['one']);
  assert.deepEqual(growing('two 8-oz bottles'), ['two']);
  assert.deepEqual(growing('(2 x 400g tins)'), ['2']);
  assert.deepEqual(growing('(2 carrots yield 3/4 cup)'), ['2', '3/4 cup']);
  assert.deepEqual(growing('fresh, 4 or 5 sprigs', { quantity: 4 }), ['4 or 5']);
});

test('the size of one, a cut, a time or a share stays', () => {
  for (const text of ['14-ounce can', '400 g each', '15 oz per tin', '15 oz (425 g) can', '2 bottles (750 ml)',
    'sliced into 1/2-inch rounds', 'cut into 4 even portions', 'soaked 5 minutes', 'a 50/50 mix', '85% cocoa', '200 C',
    '2–3 cm yields 1 tbsp']) {
    if (!text.includes('bottles')) assert.deepEqual(growing(text), [], text);
  }
  // The bottles are counted; what one holds is not.
  assert.deepEqual(growing('2 bottles (750 ml)'), ['2']);
});

test('what the line itself says can make a weight a size', () => {
  assert.deepEqual(growing('(about 6 oz)', { pieces: true }), []);
  assert.deepEqual(growing('(about 24 oz in total)', { pieces: true }), ['24 oz']);
  assert.deepEqual(growing('14 oz, or 2 cups cooked', { packaged: true }), ['2 cups']);
  assert.deepEqual(growing(' (3 lb) chicken', { beforeName: true }), []);
});
