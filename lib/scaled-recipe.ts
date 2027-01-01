// The recipe screen and cook mode at another number of servings, in metric or
// imperial units. Only ingredient lines and a reading's rows change, never a
// step's sentences, and nothing is stored.

import { cookStep } from './cook-step.ts';
import { projectAmounts, readingAmounts } from './recipe-display.js';
import { aboutGrams, gramsPerCup } from './ingredient-weights.ts';
import { pluralizeName } from './recipe-reading/pluralize.js';
import type { Reading } from './recipe-reading/shape.js';
import { isCounting, pluralInLine, shownReading, tidyNotes, withUnits, wordOf } from './shown-reading.ts';
import { agreeWord, CONTAINER, converts, COUNTING, dividedFrom, growNote, isEgg, lineWeight, noEighthCups, noteAmounts, noteEquivalent, noteRange, notedPieces, NUMBER, numberOf, restated, scaleAmount, scaleLine, SIZE_UNITS, sizeNote, sizesIn, tooBig, weightsIn, withoutAmounts, withoutRepeat } from './scale.ts';
import { namedIngredients } from './step-amounts.js';
import { agreeCounts } from './step-count-words.ts';
import { unitOf, type System } from './units.ts';

export type Row = { ingredientId: string; name: string; amount?: string; notes?: string | null; heading?: boolean; icon?: string };
export type Piece = { text?: string; amount?: string; after?: boolean; key?: string };
type Step = { id: string; instruction: string };
type Written = { ingredients: string; steps: string; reading?: Reading };
type Measure = { value: number; unit: string };
type Measured = { us: Measure; metric?: Measure } | { text: string };
export type Linked = { baseServings: number; ingredients: { id: string; name: string; amount: Measured }[]; steps: { id: string; portions: { ingredientId: string; share: number }[] }[] };
type Match = { key: string; id: string | number; amount: string };

// A reading may write ⅔ as 0.66: that is an ordinary fraction, and is said as one.
const RANGE = /[\d½¼¾⅓⅔⅛]\s*(?:-|–|to|or)\s*[\d½¼¾⅓⅔⅛]/;
const FRACTIONS = [0, 1 / 8, 1 / 4, 1 / 3, 3 / 8, 1 / 2, 5 / 8, 2 / 3, 3 / 4, 7 / 8, 1];

// What a counted row's number counts where it is sold by its size: a weight beside one is that one's.
const HOLDS = /^(?:cans?|tins?|jars?|bottles?|packs?|packets?|packages?|bags?|blocks?|loaf|loaves)$/;
// A bunch, handful, knob, chunk, thumb, pinch, dash, head, bulb or sheet is also a measure, "2 knobs
// (50 g)": its weight is one's only where it stands before the word or says "each".
// The size of one: a weight or a bottle's volume the note does not call a total, and its spoons. A
// range, "14–16 ounces", follows the servings.
const FIGURE = String.raw`(?:\d+(?:\s+|-)(?=\d+\/|[½¼¾⅓⅔⅛]))?[\d./½¼¾⅓⅔⅛]+[\s-]?`;
const WEIGHT = String.raw`(?:${SIZE_UNITS})(?![\p{L}])`;
// "14 oz / 400 g" is one size said twice.
const PAIR = String.raw`${FIGURE}${WEIGHT}(?:\s*\/\s*${FIGURE}${WEIGHT})?`;
const SPOONS = String.raw`(?:teaspoons?|tablespoons?|tsp|tbsp)(?![\p{L}])`;
const SIZE_OF_ONE = new RegExp(String.raw`(?<![\p{L}\d./])(?<!\d )(?<![\d½¼¾⅓⅔⅛]\s*(?:-|–|to)\s*)(?<!(?:about|approx\.?|approximately|total) )(\(?${PAIR}(?!\s*total)\)?)(?:(\s+or\s+)(${FIGURE}${SPOONS}))?`, 'giu');
// "2 200 g jars", "14 oz (400 g) cans", "14 oz per package": a size before the word is one's, however many there are.
const SIZED_WORD = new RegExp(String.raw`(${PAIR}(?:\s*\(\s*${PAIR})?)\.?\)?[\s-]*(?:(?:per|each|an?)\s+)?(?:${Object.entries(COUNTING).flat().join('|')})(?![\p{L}])`, 'iu');
const FIGURED = new RegExp(NUMBER, 'g');
// "2 small (3 ounces) onions": a weight in brackets right after the size word is the size of one. After the
// name, "2 large eggplants (2 lb)", it is what they all weigh.
const SIZE_FIRST = /(?<![\p{L}])(?:large|medium|small)\s*\((?![^()]*total)([^()]*\d[^()]*)\)/iu;
// "14.5-oz" in the line is "14 1/2 oz" in the note.
const figures = (size: string) => (size.match(FIGURED) ?? []).map(numberOf);

/** `grow` with each size of one that `ofOne` picks left out of it, then said in `system`. */
function keepingSizes(notes: string, ofOne: (size: string) => boolean, system: System, grow: (rest: string) => string): string {
  const sizes: string[] = [];
  const masked = notes.replace(SIZE_OF_ONE, (all, size: string, or = '', spoons = '') => {
    if (!ofOne(size)) return all;
    sizes.push(sizesIn(size, system) + or + spoons);
    return '';
  });
  return grow(masked).replace(//g, () => sizes.shift()!);
}

/**
 * The amount at the recipe's own size, said again where the reading's number is no kitchen figure,
 * "1.063 cups", or where the amount was made whole from the note. Null where it stands as it is.
 */
function retold(amount: string, quantity: number, unit: string | null, changed: boolean): string | null {
  const decimal = /\d\.\d/.test(amount) && unitOf(unit)?.of === 'us';
  if (!decimal && !changed) return null;
  const near = FRACTIONS.find(part => Math.abs(quantity % 1 - part) < 0.01);
  return scaleAmount(near === undefined ? quantity : Math.floor(quantity) + near, unit, 1).text;
}

/** Each thing that shows an amount, a row or a cook mode piece, with no eighth of a cup in it. */
const measurable = <T extends { amount?: string; notes?: string | null }>(all: T[]): T[] => all.map(one => ({
  ...one,
  ...(one.amount ? { amount: noEighthCups(one.amount) } : {}),
  ...(one.notes ? { notes: noEighthCups(one.notes) } : {}),
}));

/** The ingredient text at `factor` times the recipe, in `system`; `estimate` adds estimated weights. */
export function scaledLines(text: string, factor: number, system: System = 'written', estimate = false): string {
  return text.split('\n').map(line => scaleLine(line, factor, system, estimate)).join('\n');
}

/**
 * The grams `line` gives, or with `estimate` is estimated at, at `times` its amount, for a
 * reading of `quantity` of `unit`. The recipe's own words decide what the ingredient is and what weight it states;
 * where the reading gives an amount the line does not, neither is sure.
 */
function readWeight(line: string, quantity: number, unit: string | null, times: number, estimate: boolean): string | null {
  const weight = lineWeight(line, times);
  const measure = unitOf(unit);
  return weight && (estimate || weight.given) && measure?.kind === 'volume' && weight.ml.some(ml => Math.abs(ml - quantity * measure.size) < ml / 100) ? weight.said : null;
}

/**
 * `readingAmounts` at `factor` times the recipe, in `system`. Given the ingredient text the
 * reading is of, metric cups and spoons are said as the weight the recipe gives, or else as an
 * estimated one where one is sure, unless `estimate` is false.
 */
export function scaledReading(saved: Reading, factor: number, system: System = 'written', text?: string, estimate = true): { ingredients: Row[]; steps: Map<string, Row[]> } {
  const read = shownReading(saved, text);
  // One amount the note gives in two measures is said in the view's own, or not at all. The
  // recipe's own metric figure for a row in cups or spoons can stand in the amount's place.
  const stated = new Map<string, string>();
  const readLines = text?.split('\n');
  const reading = system === 'written' || !readLines ? read : { ...read, ingredients: read.ingredients.map(one => {
    if (!one.notes) return one;
    const { notes, figure } = withoutRepeat(one.notes, one.quantity, one.unit, system, readLines[one.line] ?? '');
    if (figure && system === 'metric' && unitOf(one.unit)?.kind === 'volume') stated.set(one.id, figure.replace(/([\d½¼¾⅓⅔⅛])(?=[gkml])/g, '$1 '));
    return { ...one, notes };
  }) };
  const shown: { ingredients: Row[]; steps: Map<string, Row[]> } = readingAmounts(reading);
  const byId = new Map(reading.ingredients.map(ingredient => [ingredient.id, ingredient]));
  const before = new Map(withUnits(saved, text).ingredients.map(ingredient => [ingredient.id, ingredient]));
  const own = (row: Row, share: number | null): Row => {
    const read = byId.get(row.ingredientId)!;
    const was = before.get(row.ingredientId)!;
    if (row.heading || share === null || read.quantity === null) return row;
    // "fluid ounce" has no plural where a reading's amounts are written, so it is always said here.
    const changed = read.unit !== was.unit || read.quantity !== was.quantity || read.unit === 'fluid ounce';
    const amount = retold(row.amount!, read.quantity * share, read.unit, changed);
    return amount === null ? row : { ...row, amount };
  };
  shown.ingredients = shown.ingredients.map(row => own(row, 1));
  for (const step of reading.steps) {
    const id = `written-${step.line}`;
    shown.steps.set(id, shown.steps.get(id)!.map((row, i) => own(row, step.uses[i].share)));
  }
  const said = (ingredients: Row[], steps: [string, Row[]][]) =>
    ({ ingredients: measurable(ingredients), steps: new Map(steps.map(([id, rows]) => [id, measurable(rows)])) });
  // A counting word found in the note stands with the amount, and the note goes without it.
  const writtenLines = text?.split('\n');
  const worded = (row: Row, share: number | null): Row => {
    const read = byId.get(row.ingredientId)!;
    if (row.heading || share === null || read.quantity === null) return row;
    const word = wordOf(read);
    // The word agrees with the number as it is said: 1.2 bunches is "1 bunch".
    const quantity = read.quantity * share * factor;
    // Where the amount ends in words, "2 pieces", the scaled quantity is all there is to go by.
    const figure = /(?:\d+\s+)?[\d.,/½¼¾⅓⅔⅛]+\s*$/.exec(row.amount ?? '')?.[0];
    const number = figure ? numberOf(figure) : quantity;
    // "1-1½" of a thing is more than one of it, whatever its low end.
    const several = read.unit === null && !word && number > 1 && RANGE.test(row.amount ?? '');
    return {
      ...row,
      ...(several ? { name: pluralizeName(row.name, number) } : {}),
      ...(word ? { amount: `${row.amount} ${agreeWord(word, number)}`, name: read.name } : {}),
      ...(isCounting(word ?? read.unit) ? { name: pluralInLine(read.name, writtenLines?.[read.line] ?? '') } : {}),
      notes: row.notes && tidyNotes(row.notes, word ?? read.unit, quantity, Boolean(word), row.amount),
    };
  };
  const written = (ingredients: Row[], steps: Map<string, Row[]>) => said(
    ingredients.map(row => worded(row, 1)),
    reading.steps.map((step): [string, Row[]] => [`written-${step.line}`, steps.get(`written-${step.line}`)!.map((row, i) => worded(row, step.uses[i].share))]),
  );
  // A note that gives the amount as a range is said in the amount's place, at the recipe's own size too.
  const ranged = (row: Row, share: number | null): Row => {
    const read = byId.get(row.ingredientId)!;
    if (row.heading || share === null || read.quantity === null || !row.notes) return row;
    const range = noteRange(row.notes, read.quantity, read.unit, share, 'written', read.unit === null && isEgg(read.name), true);
    return range ? { ...row, amount: range.amount, notes: range.rest } : row;
  };
  if (factor === 1 && system === 'written') {
    return written(shown.ingredients.map(row => ranged(row, 1)), new Map(reading.steps.map((step): [string, Row[]] =>
      [`written-${step.line}`, shown.steps.get(`written-${step.line}`)!.map((row, i) => ranged(row, step.uses[i].share))])));
  }
  const lines = system === 'metric' ? text?.split('\n') : undefined;
  const sized = (notes: string | null | undefined, unit: string | null) =>
    notes && (CONTAINER.test(unit ?? '') ? sizeNote(notes, system) : sizesIn(notes, system));
  const scaled = (row: Row, share: number | null): Row => {
    if (row.heading) return row;
    const { quantity, unit, name, line } = byId.get(row.ingredientId)!;
    if (share === null || quantity !== null && tooBig(quantity * share * factor)) return { ...row, notes: row.notes && sized(row.notes, unit) };
    if (quantity === null) return { ...row, notes: row.notes && growNote(row.notes, factor * share, system, own => sized(own, unit)!, factor !== 1) };
    const times = quantity && factor * share;
    // Which of two figures the note and the amount give is said in this system.
    const said = restated(row.notes, quantity, unit, system);
    const own = said.quantity === quantity && said.unit === unit;
    const egg = unit === null && isEgg(name);
    // Half of a doubled recipe is the recipe's own amount, whatever rounding a third leaves.
    const span = Math.abs(factor * share - 1) < 0.02 ? 1 : times;
    const range = own && said.notes ? noteRange(said.notes, quantity, unit, span, system, egg, true) : null;
    const left = range ? range.rest : said.notes;
    // A second amount of the same thing follows the servings: "dark (110 grams)", "about 4".
    // Where the number counts containers, a figure in the note is the size of one, and never multiplied.
    // With one of a thing sold by size, or "each", any size is one's; else only the size given before the word.
    const word = wordOf(byId.get(row.ingredientId)!) ?? '';
    const sized1st = factor !== 1 && SIZE_FIRST.exec(writtenLines?.[line] ?? '')?.[1] || null;
    // Where the recipe counts one, a bracket after the size word is also what the line amounts to, and follows the servings.
    const amountsToIt = sized1st !== null && unit === null && quantity === 1 && word === '';
    const sizeFirst = amountsToIt ? null : sized1st;
    const holds = unit === null && (word !== '' || sizeFirst !== null);
    const every = HOLDS.test(word) && quantity === 1 || /(?<![\p{L}])each(?![\p{L}])/iu.test(left ?? '');
    const noted = saved.ingredients.find(one => one.id === row.ingredientId)?.notes;
    const before = figures((SIZED_WORD.exec(writtenLines?.[line] ?? '') ?? SIZED_WORD.exec(noted ?? ''))?.[1] ?? sizeFirst ?? '');
    const ofOne = (size: string) => every || figures(size).some(figure => before.includes(figure));
    const growBy = (rest: string, by: number) => growNote(rest, by, system, part => sized(by !== 1 ? noteAmounts(part, by, system, { quantity, unit, name, resized: factor !== 1 })
      : range || CONTAINER.test(unit ?? '') ? part : noteEquivalent(part, unit, by, system), unit)!, factor !== 1);
    // Where the note shares the count out, that part of it grows with all of the ingredient.
    const grow = (rest: string) => {
      const from = factor !== 1 && share < 1 ? amountsToIt ? 0 : dividedFrom(rest, quantity, !unitOf(unit)) : null;
      if (from === null) return growBy(rest, times);
      return `${from ? growBy(rest.slice(0, from), times) : ''}${growBy(rest.slice(from), factor)}`;
    };
    const grownNote = left && (holds ? keepingSizes(left, ofOne, system, grow) : grow(left));
    // "2 chickens, 3 pound": with no container word, the size of one is still said in the view's units.
    const after = grownNote && unit === null && !holds ? weightsIn(grownNote, system, left!) : grownNote;
    // At the recipe's own size, what does not convert stays exactly as it was.
    if (factor === 1 && own && !range && !converts(quantity * share, unit, system)) return { ...row, notes: after };
    const amount = scaleAmount(said.quantity * share, said.unit, factor, system, egg);
    // "2 2.5-inch pieces ginger": the plural goes on "piece", which is said with the number.
    const pieces = unit === null && factor !== 1 ? notedPieces(after, amount.value) : null;
    if (pieces) return { ...row, name, amount: `${amount.text} ${pieces.words}`, notes: pieces.rest };
    const named = unit === null ? pluralizeName(name, amount.value) : row.name;
    const given = stated.get(row.ingredientId);
    const recipes = given ? scaleLine(given, factor * share, 'metric') : null;
    // The recipe's own grams come first; its millilitres only before ones worked out from its cups.
    const weight = recipes && /\dk?\s*g/i.test(recipes) ? recipes : (lines && readWeight(lines[line] ?? '', said.quantity, said.unit, factor * share, estimate)) || recipes;
    // A note that repeats the amount in another measure would stand unscaled beside the grams.
    return { ...row, name: named, amount: weight || (range?.amount ?? amount.text), notes: weight && after ? withoutAmounts(after) : after };
  };
  const steps = reading.steps.map((step): [string, Row[]] => {
    const id = `written-${step.line}`;
    return [id, shown.steps.get(id)!.map((row, i) => scaled(row, step.uses[i].share))];
  });
  return written(shown.ingredients.map(row => scaled(row, 1)), new Map(steps));
}

/** `projectAmounts` for a linked recipe at `factor` times the recipe, in `system`; `estimate` adds estimated weights. */
export function scaledLinked(content: Linked, factor: number, system: System = 'written', estimate = false) {
  const shown: { ingredients: Row[]; steps: { stepId: string; ingredients: Row[] }[] } = projectAmounts(content as never, { servings: content.baseServings, units: 'us' });
  const said = (ingredients: Row[], steps: typeof shown.steps) =>
    ({ ingredients: measurable(ingredients), steps: steps.map(step => ({ ...step, ingredients: measurable(step.ingredients) })) });
  if (factor === 1 && system === 'written') return said(shown.ingredients, shown.steps);
  const byId = new Map(content.ingredients.map(ingredient => [ingredient.id, ingredient]));
  const scaled = (row: Row, share: number): Row => {
    const { amount, name } = byId.get(row.ingredientId)!;
    if ('text' in amount) return row;
    // A linked recipe gives both measures, so its own metric figure is the one
    // said. A count, such as 1 apple, stays a count.
    const { value, unit } = system === 'metric' && amount.metric && unitOf(amount.us.unit) ? amount.metric : amount.us;
    if (tooBig(value * share * factor) || factor === 1 && !converts(value * share, unit, system)) return row;
    const size = unitOf(unit);
    const perCup = estimate && system === 'metric' && size?.kind === 'volume' && /^(?:cups?|tablespoons?|teaspoons?|tbsp|tsp)$/i.test(amount.us.unit) && gramsPerCup(name);
    if (perCup) return { ...row, amount: aboutGrams([value * share * factor * size!.size], perCup) };
    return { ...row, amount: scaleAmount(value * share, unit, factor, system, isEgg(name)).text };
  };
  return said(
    shown.ingredients.map(row => scaled(row, 1)),
    shown.steps.map((step, index) => ({ ...step, ingredients: step.ingredients.map((row, i) => scaled(row, content.steps[index].portions[i].share)) })),
  );
}

/**
 * `cookStep` at `factor` times the recipe. A step's sentences stay as written:
 * with a reading, the amount placed in front of an ingredient is the one the
 * list shows; with none, no amounts are placed.
 */
export function scaledCookStep(content: Written, step: Step, factor: number, system: System = 'written'): { pieces: Piece[]; rows?: Row[] } {
  const cooked = placedCookStep(content, step, factor, system);
  return { pieces: measurable(agreeCounts(cooked.pieces)), ...(cooked.rows ? { rows: measurable(cooked.rows) } : {}) };
}

function placedCookStep(content: Written, step: Step, factor: number, system: System): { pieces: Piece[]; rows?: Row[] } {
  // Where no line changes, such as a US recipe in imperial, cook mode is as written.
  // A reading's amounts may be said otherwise even at the recipe's own size, so they are always asked for.
  if (factor === 1 && !content.reading && (system === 'written' || scaledLines(content.ingredients, 1, system) === scaledLines(content.ingredients, 1))) return cookStep(content, step);
  if (!content.reading) return { pieces: [{ text: step.instruction }] };
  // Where an amount goes is decided by the recipe as written.
  const { pieces, rows } = cookStep({ ...content, reading: withUnits(content.reading, content.ingredients) }, step);
  const scaledRows = scaledReading(content.reading, factor, system, content.ingredients).steps.get(step.id)!;
  const matched: Match[] = namedIngredients(rows);
  const swapped = pieces.map(piece => {
    if (!piece.amount) return piece;
    const id = matched.find(item => item.key === piece.key && item.amount === piece.amount)?.id;
    return { ...piece, amount: scaledRows.find(row => row.ingredientId === id)?.amount ?? piece.amount };
  });
  return { pieces: swapped, rows: scaledRows };
}
