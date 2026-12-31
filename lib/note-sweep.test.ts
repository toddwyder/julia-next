// Every spoon and cup amount a kitchen writes, at half, double and triple, against plain
// arithmetic: as a row's note, as an addition to a note and as an ingredient line.
import assert from 'node:assert/strict';
import test from 'node:test';

import { numberOf } from './scale.ts';
import { scaledLines, scaledReading } from './scaled-recipe.ts';

const TEASPOONS = { teaspoon: 1, tablespoon: 3, cup: 48 };
type Unit = keyof typeof TEASPOONS;

/** "2 cups + 1 tablespoon" in teaspoons; NaN where it says anything else. */
const teaspoons = (said: string) => said.split(' + ').reduce((total, part) => {
  const found = /^(\d*[¼½¾⅓⅔⅛]?) (teaspoon|tablespoon|cup)s?$/.exec(part);
  return total + (found ? numberOf(found[1]) * TEASPOONS[found[2] as Unit] : NaN);
}, 0);

function amounts(): string[] {
  const measures: [Unit, string[], number][] = [
    ['teaspoon', ['', '¼', '½', '¾'], 6], ['tablespoon', ['', '¼', '½', '¾'], 16], ['cup', ['', '¼', '⅓', '½', '⅔', '¾'], 2],
  ];
  const single = measures.flatMap(([unit, parts, most]) => Array.from({ length: most + 1 }, (_, whole) => parts.flatMap(part => {
    const number = `${whole || ''}${part}`;
    const value = number ? numberOf(number) : 0;
    return value && value <= most ? [`${number} ${unit}${value > 1 ? 's' : ''}`] : [];
  })).flat());
  const mixed = ['¼ cup', '½ cup', '1 cup'].flatMap(cup => ['1 tablespoon', '2 tablespoons', '3 tablespoons'].map(spoons => `${cup} + ${spoons}`));
  return [...single, ...mixed];
}

const note = (notes: string, factor: number) => scaledReading(
  { version: 1, steps: [], ingredients: [{ id: 'y', line: 0, quantity: 1, unit: 'pot', name: 'butter', notes }] }, factor,
).ingredients[0].notes!;

// What a kitchen measure may round by, in teaspoons: an eighth, then a quarter tablespoon, then 3%.
const allowed = (want: number) => want < 2 ? 0.13 : want < 48 ? 0.26 * Math.max(1, want / 12) : want * 0.03;

test('a scaled spoon or cup amount is the arithmetic one, in a note, an addition and a line', () => {
  const all = amounts();
  assert.equal(all.length, 109);
  const off = all.flatMap(amount => [0.5, 2, 3].flatMap(factor => Object.entries({
    note: note(amount, factor),
    addition: note(`soft + ${amount}`, factor).replace(/^soft \+ /, ''),
    line: scaledLines(`${amount} butter`, factor).replace(/ butter$/, ''),
  }).filter(([, said]) => !(Math.abs(teaspoons(said) - teaspoons(amount) * factor) <= allowed(teaspoons(amount) * factor)))
    .map(([where, said]) => `${where}: ${amount} x ${factor} reads ${said}`)));
  assert.deepEqual(off, []);
});
