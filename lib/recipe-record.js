// The shape of a stored recipe, shared by the household library and a preview's
// practice library. firestore.rules enforces the same shape on the server, except
// for the insides of `reading`, which only this side can check.
import { parseReading } from './recipe-reading/shape.js';

export const MAX_TITLE_LENGTH = 500;
export const MAX_SOURCE_LENGTH = 2000;
export const MAX_YIELD_LENGTH = 200;
export const MAX_TOTAL_MINUTES = 100000;

/**
 * Yield, total time and source are facts a recipe may not have. A fact nobody
 * stated is an absent key, never null or empty text.
 * @typedef {{ id: string, title: string, ingredients: string, steps: string, createdAt: string,
 *   yield?: string, totalMinutes?: number, source?: string,
 *   reading?: import('./recipe-reading/shape.js').Reading }} Recipe
 */

/**
 * @param {unknown} value
 * @param {string} field
 */
function assertText(value, field) {
  if (typeof value !== 'string') throw new Error(`A recipe ${field} must be text.`);
}

/** @param {unknown} value */
export function isWebAddress(value) {
  if (typeof value !== 'string' || value.length > MAX_SOURCE_LENGTH || !/^https?:\/\/\S+$/.test(value)) return false;
  return URL.canParse(value);
}

const isYield = value => typeof value === 'string' && value.trim() !== '' && value.length <= MAX_YIELD_LENGTH;
const isTotalMinutes = value => Number.isInteger(value) && value >= 1 && value <= MAX_TOTAL_MINUTES;

/**
 * Checks the fields and returns the recipe to store. Text is kept exactly as given.
 * @param {string} id
 * @param {Record<string, unknown>} fields
 * @param {string} createdAt
 * @returns {Recipe}
 */
export function recipeRecord(id, fields, createdAt) {
  const { title, ingredients, steps, yield: made, totalMinutes, source, reading } = fields;
  assertText(id, 'id');
  if (id === '') throw new Error('A recipe needs an id.');
  assertText(title, 'title');
  assertText(ingredients, 'ingredients');
  assertText(steps, 'steps');
  if (title.trim() === '') throw new Error('A recipe needs a title.');
  if (made !== undefined && !isYield(made)) throw new Error('A recipe yield must be short text.');
  if (totalMinutes !== undefined && !isTotalMinutes(totalMinutes)) throw new Error('A recipe total time must be a whole number of minutes.');
  if (source !== undefined && !isWebAddress(source)) throw new Error('A recipe source must be a web address.');
  const read = reading === undefined ? undefined : parseReading(reading, ingredients, steps);
  if (read === null) throw new Error('A recipe reading must fit the recipe\'s own words.');
  return {
    id, title, ingredients, steps, createdAt,
    ...(made === undefined ? {} : { yield: made }),
    ...(totalMinutes === undefined ? {} : { totalMinutes }),
    ...(source === undefined ? {} : { source }),
    ...(read === undefined ? {} : { reading: read }),
  };
}

/** @param {unknown} value */
export function isRecipe(value) {
  return Boolean(value) && typeof value === 'object'
    && ['id', 'title', 'ingredients', 'steps', 'createdAt'].every(field => typeof value[field] === 'string');
}

/** @returns {string} */
export function newRecipeId() {
  return globalThis.crypto.randomUUID();
}
