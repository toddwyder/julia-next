import { decode } from 'html-entities';

import { isWebAddress } from './recipe-record.js';
import { pluralizeName } from './recipe-reading/pluralize.js';
import { isHeading, linesOf, parseReading } from './recipe-reading/shape.js';
import { ingredientsFrom, namedIngredients, SPLIT_NOTE, stepWithAmounts, wordsOf } from './step-amounts.js';

/**
 * Display recipes have common metadata and one content variant.
 * linked: { baseServings, ingredients: [{ id, name, amount: { us, metric } | { text } }],
 *   steps: [{ id, instruction, portions: [{ ingredientId, share }] }] }.
 * written: { ingredients: string, steps: string, yield: string | null, reading?: Reading }. Unknown metadata is null.
 * A measure is { value: number, unit: string }. Portions share immutable totals.
 */
export function decodeRecipeText(text) {
  return decode(text, { level: 'html5', scope: 'strict' });
}

// The one place a stored address becomes a link: anything that is not a plain
// web address is not shown as one.
function webSource(address) {
  if (!isWebAddress(address)) return null;
  return { label: new URL(address).hostname.replace(/^www\./, ''), url: address };
}

export function fromStoredRecipe(recipe) {
  const ingredients = decodeRecipeText(recipe.ingredients);
  const steps = decodeRecipeText(recipe.steps);
  // firestore.rules cannot check a reading's insides, so it is checked here. One
  // that does not fit these words is left out, and the words are shown alone.
  const reading = parseReading(recipe.reading, ingredients, steps);
  return {
    id: recipe.id, title: decodeRecipeText(recipe.title), origin: 'household',
    source: webSource(recipe.source), notes: null, totalMinutes: recipe.totalMinutes ?? null, keyIngredients: [], nutrition: null,
    content: { kind: 'written', ingredients, steps, yield: recipe.yield ?? null, ...(reading ? { reading } : {}) },
  };
}

/**
 * What a recipe makes, as the page says it: "Serves 4" for people, and "Makes 24
 * cookies" for things. The stored words are kept; only the lead-in is added.
 * @returns {string | null}
 */
export function yieldLabel(content) {
  if (content.kind === 'linked') return `Serves ${content.baseServings}`;
  if (!content.yield) return null;
  const made = content.yield.trim();
  if (/^(serves|makes|yields?)\b/i.test(made)) return made;
  const people = /^((?:about |approx\.? )?\d+(?:\s*(?:-|–|to|or)\s*\d+)?)(?:\s+(?:servings?|people|portions?))?$/i.exec(made);
  return people ? `Serves ${people[1]}` : `Makes ${made}`;
}

// Use original line positions for stable device-local progress, and never
// turn blank lines into cooking actions. Preserve each action exactly as read.
export function cookableSteps(content) {
  if (content.kind === 'linked') return content.steps;
  return linesOf(content.steps).map(({ line, text }) => ({ id: writtenStepId(line), instruction: text }));
}

const writtenStepId = line => `written-${line}`;

/**
 * A reading as the screens show it: the ingredient list, and for each step (by
 * its id) what it uses. A heading is marked `heading` and has its name alone.
 * An amount is '' wherever there is none to give. A use with no share shows the
 * name alone, so that no amount rides along in a note.
 * @param {import('./recipe-reading/shape.js').Reading} reading
 */
export function readingAmounts(reading) {
  const amount = ({ quantity, unit }, share) =>
    quantity === null || share === null ? '' : formatAmount({ us: { value: quantity, unit: unit ?? '' } }, 'us', share);
  // With no unit the number counts the thing itself, so the name agrees with the number shown.
  const named = ({ name, quantity, unit }, share) => quantity === null || share === null || unit !== null
    ? name : pluralizeName(name, writtenNumber(quantity * share, 'us').value);
  const listed = ingredient => isHeading(ingredient)
    ? { ingredientId: ingredient.id, heading: true, name: ingredient.name }
    : { ingredientId: ingredient.id, name: named(ingredient, 1), notes: ingredient.notes, amount: amount(ingredient, 1), ...(ingredient.icon ? { icon: ingredient.icon } : {}) };
  const byId = new Map(reading.ingredients.map(ingredient => [ingredient.id, ingredient]));
  const used = ({ ingredientId, share }) => {
    const ingredient = byId.get(ingredientId);
    return { ingredientId, name: named(ingredient, share), notes: share === null ? null : ingredient.notes, amount: amount(ingredient, share) };
  };
  return {
    ingredients: reading.ingredients.map(listed),
    steps: new Map(reading.steps.map(step => [writtenStepId(step.line), step.uses.map(used)])),
  };
}

/**
 * What cook mode shows for one step of a written recipe. step-amounts.js places
 * the amounts in the step's words. With a reading they are what the reading says
 * and nothing else, and all the step uses are listed under it; an amount that is
 * only part of the whole, or of a split line, follows the name. Without a
 * reading, the amounts are those of the ingredient lines.
 */
export function writtenCookStep(content, step) {
  if (content.reading) {
    const rows = readingAmounts(content.reading).steps.get(step.id) ?? [];
    const uses = content.reading.steps.find(({ line }) => writtenStepId(line) === step.id)?.uses ?? [];
    const follows = new Set(rows.filter((row, i) => uses[i].share < 1 || SPLIT_NOTE.test(row.notes ?? '')).map(row => row.ingredientId));
    // A row with no amount is matched too, so that "rice flour" with none does not take the amount of "flour".
    const lines = content.ingredients.split('\n');
    const words = new Map(content.reading.ingredients.map(({ id, line, name }) => [id, wordsOf(`${lines[line]} ${name}`)]));
    const named = namedIngredients(rows).map(ingredient => ({ ...ingredient, words: words.get(ingredient.id), after: follows.has(ingredient.id) }));
    return { pieces: stepWithAmounts(step.instruction, named), rows };
  }
  return { pieces: stepWithAmounts(step.instruction, ingredientsFrom(content.ingredients)) };
}

export function decodeDemoRecipe(recipe) {
  const text = decodeRecipeText;
  if (recipe.content.kind === 'written') return {
    ...recipe, title: text(recipe.title),
    source: { ...recipe.source, label: text(recipe.source.label) },
    notes: recipe.notes === null ? null : text(recipe.notes),
    content: { kind: 'written', ingredients: text(recipe.content.ingredients), steps: text(recipe.content.steps) },
  };
  return {
    ...recipe, title: text(recipe.title), notes: text(recipe.notes),
    source: { ...recipe.source, label: text(recipe.source.label) },
    keyIngredients: recipe.keyIngredients.map(text),
    content: {
      ...recipe.content,
      ingredients: recipe.content.ingredients.map(i => ({ ...i, name: text(i.name), amount: 'text' in i.amount ? { text: text(i.amount.text) } : i.amount })),
      steps: recipe.content.steps.map(s => ({ ...s, instruction: text(s.instruction) })),
    },
  };
}

export function foldText(text) {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('en');
}

const collator = new Intl.Collator('en', { sensitivity: 'base', numeric: true });

export function queryLibrary(recipes, { text = '', under30 = false } = {}) {
  const needle = foldText(decodeRecipeText(text).trim());
  const found = recipes.filter(recipe => {
    if (under30 && !(recipe.totalMinutes !== null && recipe.totalMinutes < 30)) return false;
    const ingredients = recipe.content.kind === 'written' ? recipe.content.ingredients : recipe.content.ingredients.map(i => i.name).join(' ');
    return foldText([recipe.title, ingredients, recipe.source?.label, recipe.source?.url].filter(Boolean).join(' ')).includes(needle);
  }).sort((a, b) => collator.compare(a.title.trim(), b.title.trim()) || a.id.localeCompare(b.id));
  const groups = new Map();
  for (const recipe of found) {
    const initial = foldText(recipe.title.trim()).charAt(0).toUpperCase();
    const letter = /^[A-Z]$/.test(initial) ? initial : '#';
    if (!groups.has(letter)) groups.set(letter, []);
    groups.get(letter).push(recipe);
  }
  return [...groups].sort(([a], [b]) => a === '#' ? 1 : b === '#' ? -1 : a.localeCompare(b)).map(([letter, recipes]) => ({ letter, recipes }));
}

const fractions = [[1 / 8, '⅛'], [1 / 6, '⅙'], [1 / 5, '⅕'], [1 / 4, '¼'], [1 / 3, '⅓'], [3 / 8, '⅜'], [1 / 2, '½'], [5 / 8, '⅝'], [2 / 3, '⅔'], [3 / 4, '¾'], [5 / 6, '⅚'], [7 / 8, '⅞']];

// Maps, so that a unit read from stored data, "constructor" say, finds only what is listed.
const PLURALS = new Map(Object.entries({ cup: 'cups', tablespoon: 'tablespoons', teaspoon: 'teaspoons', gram: 'grams', ounce: 'ounces', pound: 'pounds', clove: 'cloves', can: 'cans', pinch: 'pinches', slice: 'slices', stick: 'sticks', sprig: 'sprigs', rib: 'ribs', stalk: 'stalks', head: 'heads' }));
const SINGULARS = new Map([...PLURALS].map(([one, many]) => [many, one]));

/** A number as the screen writes it, and the value those characters stand for. */
function writtenNumber(number, units) {
  const whole = Math.floor(number + 1e-9);
  const remainder = number - whole;
  // Wide enough that a third written as 0.33 reads ⅓, far narrower than the gap between two fractions.
  const fraction = units === 'us' && fractions.find(([part]) => Math.abs(part - remainder) < 0.004);
  if (fraction) return { text: `${whole || ''}${fraction[1]}`, value: whole + fraction[0] };
  // Three thirds written as 0.333 fall just short of a whole one.
  const near = units === 'us' && 1 - remainder < 0.004 ? whole + 1 : number;
  const text = new Intl.NumberFormat('en', { maximumSignificantDigits: 4 }).format(near);
  return { text, value: Number(text.replaceAll(',', '')) };
}

export function formatAmount(amount, units, multiplier = 1) {
  if ('text' in amount) return amount.text;
  const { value, unit } = amount[units];
  const number = writtenNumber(value * multiplier, units);
  const one = SINGULARS.get(unit) ?? unit;
  const label = unit === 'each' ? '' : number.value > 1 ? PLURALS.get(one) ?? one : one;
  return `${number.text}${label ? ` ${label}` : ''}`;
}

export function projectAmounts(content, { servings, units }) {
  const multiplier = servings / content.baseServings;
  const byId = new Map(content.ingredients.map(i => [i.id, i]));
  const row = (ingredient, share = 1) => ({ ingredientId: ingredient.id, name: ingredient.name, amount: formatAmount(ingredient.amount, units, multiplier * share) });
  return {
    ingredients: content.ingredients.map(i => row(i)),
    steps: content.steps.map(step => ({ stepId: step.id, ingredients: step.portions.map(p => row(byId.get(p.ingredientId), p.share)) })),
  };
}

export function validateDemoRecipes(recipes) {
  const ids = new Set();
  for (const recipe of recipes) {
    const content = recipe.content;
    if (ids.has(recipe.id) || recipe.origin !== 'synthetic') throw new Error(`Invalid demo recipe ${recipe.id}`);
    ids.add(recipe.id);
    if (content.kind === 'written') {
      if (typeof content.ingredients !== 'string' || typeof content.steps !== 'string' || recipe.totalMinutes !== null || recipe.nutrition !== null || recipe.keyIngredients.length !== 0) throw new Error(`Invalid written demo recipe ${recipe.id}`);
      continue;
    }
    if (content.kind !== 'linked' || !Number.isInteger(content.baseServings) || content.baseServings < 1) throw new Error(`Invalid demo recipe ${recipe.id}`);
    const ingredients = new Map(content.ingredients.map(i => [i.id, i]));
    if (ingredients.size !== content.ingredients.length || new Set(content.steps.map(s => s.id)).size !== content.steps.length) throw new Error(`Duplicate ingredient or step in ${recipe.id}`);
    if (!recipe.keyIngredients.length || recipe.keyIngredients.length > 4 || recipe.keyIngredients.some(name => !content.ingredients.some(i => i.name === name))) throw new Error(`Invalid key ingredients in ${recipe.id}`);
    const shares = new Map();
    for (const step of content.steps) for (const portion of step.portions) {
      if (!ingredients.has(portion.ingredientId) || !Number.isFinite(portion.share) || portion.share <= 0 || portion.share > 1) throw new Error(`Invalid portion in ${recipe.id}`);
      shares.set(portion.ingredientId, (shares.get(portion.ingredientId) ?? 0) + portion.share);
    }
    for (const ingredient of content.ingredients) {
      if (Math.abs((shares.get(ingredient.id) ?? 0) - 1) > 1e-8) throw new Error(`Portions must use the total ${recipe.id}/${ingredient.id}`);
      if ('text' in ingredient.amount) continue;
      for (const units of ['us', 'metric']) if (!(ingredient.amount[units]?.value > 0) || !Number.isFinite(ingredient.amount[units].value) || !ingredient.amount[units].unit) throw new Error(`Invalid measure in ${recipe.id}`);
    }
  }
  return recipes;
}
