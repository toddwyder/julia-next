/**
 * What an AI read out of a recipe's written words, kept beside them.
 *
 * A recipe's `ingredients` and `steps` text is never changed by a reading. A
 * recipe with no reading has no `reading` key at all.
 *
 * @typedef {object} Reading
 * @property {1} version
 * @property {ReadIngredient[]} ingredients one for every ingredient line that is not blank, in order
 * @property {ReadStep[]} steps one for every step line that is not blank, in order
 *
 * @typedef {object} ReadIngredient
 * @property {string} id unique within the reading
 * @property {number} line index of the line in `ingredients.split('\n')`
 * @property {number | null} quantity null when the line gives no amount; never 0
 * @property {string | null} unit
 * @property {string} name one clean standard name
 * @property {string | null} notes size, preparation and anything else. Exactly
 *   "heading" marks a line such as "For the dough:", which is not an ingredient:
 *   it has no quantity and no unit, and no step can use it.
 * @property {string | null} [icon] the id of the icon that shows this very food,
 *   or null when the icon list has none. Absent on a heading, and on a reading
 *   made before icons: nobody was asked.
 *
 * @typedef {object} ReadStep
 * @property {number} line index of the line in `steps.split('\n')`
 * @property {{ ingredientId: string, share: number | null }[]} uses
 *   `share` is the part of the ingredient's whole amount this step uses (1 is
 *   all of it). null means the step names it but gives no amount, such as
 *   flour for dusting, so no amount is shown.
 *
 * What the shape rules out: a step holds no words of its own, so a reading can
 * never reword a step; "no amount" is null rather than 0 or text; a use can
 * only name an ingredient that exists and is not a heading; no line is skipped,
 * added or reordered.
 * What it cannot rule out, so `flagsFor` in validate.js points it out to the
 * person: an amount that is not in its line, and steps that together use more
 * than all of an ingredient.
 */

import { isIconId } from '../ingredient-icons.js';

export const MAX_LINES = 200;
const MAX_ID = 40;
const MAX_UNIT = 40;
const MAX_NAME = 200;
const MAX_NOTES = 500;
const MAX_READING = 200_000;

/** The lines a reading must answer for: every line that is not blank, with its index. */
export function linesOf(text) {
  return text.split('\n').flatMap((words, line) => (words.trim() ? [{ line, text: words }] : []));
}

/** Whether a line of a reading is a section heading rather than an ingredient. */
export const isHeading = ({ notes }) => notes === 'heading';

const isObject = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/** Optional short text: null when absent or empty, undefined when it is not allowed. */
function optionalText(value, max) {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string' || value.length > max) return undefined;
  return value.trim() || null;
}

/** A list that answers for exactly `lines`, or null. */
function answering(list, lines) {
  const inOrder = Array.isArray(list) && list.length === lines.length && lines.length <= MAX_LINES
    && list.every((item, i) => isObject(item) && item.line === lines[i].line);
  return inOrder ? list : null;
}

function parseIngredient({ id, line, quantity = null, unit, name, notes, icon }, ids) {
  if (typeof id !== 'string' || !id || id.length > MAX_ID || ids.has(id)) return null;
  if (quantity !== null && !(Number.isFinite(quantity) && quantity > 0)) return null;
  const clean = { unit: optionalText(unit, MAX_UNIT), notes: optionalText(notes, MAX_NOTES) };
  if (clean.unit === undefined || clean.notes === undefined) return null;
  if (typeof name !== 'string' || name.length > MAX_NAME) return null;
  if (isHeading(clean) && (quantity !== null || clean.unit !== null)) return null;
  ids.add(id);
  // An icon that is not on the list is no icon: a basket is better than a wrong picture.
  const pictured = icon === undefined || isHeading(clean) ? {} : { icon: isIconId(icon) ? icon : null };
  return { id, line, quantity, unit: clean.unit, name: name.trim(), notes: clean.notes, ...pictured };
}

function parseStep({ line, uses }, ids) {
  if (!Array.isArray(uses) || uses.length > MAX_LINES) return null;
  const read = uses.map(use => {
    if (!isObject(use) || !ids.has(use.ingredientId)) return null;
    const share = use.share ?? null;
    if (share !== null && !(Number.isFinite(share) && share > 0 && share <= 1)) return null;
    return { ingredientId: use.ingredientId, share };
  });
  return read.includes(null) ? null : { line, uses: read };
}

/**
 * The one door a reading comes through, whether from the AI, the server, the
 * review screen or the library. It returns a copy holding only the fields
 * above, or null when `value` is not a reading of exactly these two texts.
 * Nothing is repaired: a structurally broken reading is no reading.
 * @param {unknown} value
 * @param {string} ingredientsText
 * @param {string} stepsText
 * @returns {Reading | null}
 */
export function parseReading(value, ingredientsText, stepsText) {
  if (!isObject(value) || value.version !== 1) return null;
  const listed = answering(value.ingredients, linesOf(ingredientsText));
  const written = answering(value.steps, linesOf(stepsText));
  if (!listed || !written) return null;
  const ids = new Set();
  const ingredients = listed.map(item => parseIngredient(item, ids));
  if (ingredients.includes(null)) return null;
  const usable = new Set(ingredients.filter(item => !isHeading(item)).map(item => item.id));
  const steps = written.map(item => parseStep(item, usable));
  if (steps.includes(null)) return null;
  const reading = { version: 1, ingredients, steps };
  return JSON.stringify(reading).length <= MAX_READING ? reading : null;
}
