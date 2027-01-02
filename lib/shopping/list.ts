import { pluralizeName } from '../recipe-reading/pluralize.js';
import { COUNTING, noEighthCups, numberOf, scaleAmount } from '../scale.ts';
import { PARTS } from '../shown-reading.ts';
import { unitOf } from '../units.ts';
import { STANDARD_ORDER, type AisleOrder } from './aisle-order.ts';
import { AISLES, aisleFor, type AisleId } from './aisles.ts';

/**
 * One thing to buy. firestore.rules holds the household's list to the same shape.
 *
 * An item from a recipe says which one (`recipeId`, `recipe`) and the `amount` the recipe screen
 * showed at the chosen size. `quantity` and `unit` are there when Julia knows the amount as a
 * number (0 where the recipe gives none; unit '' for things counted), and only such items are
 * ever combined. Each recipe adds items of its own, so adding never rewrites what is on the list.
 *
 * A change from a line's menu counts up `edits`. The amount it saved is `typed`, which is shown
 * as it is, and `group` holds the items of that line together.
 */
export type ShoppingItem = {
  id: string; name: string; aisle: AisleId; done: boolean; createdAt: string;
  recipeId?: string; recipe?: string; amount?: string; quantity?: number; unit?: string;
  edits?: number; typed?: string; group?: string;
};

/** What a change from a line's menu writes to each item of the line. */
export type ItemChange = Partial<Pick<ShoppingItem, 'name' | 'typed' | 'group'>>;

/** One row of a list: one item, or several that are said as one. */
export type Line = { key: string; name: string; aisle: AisleId; done: boolean; amount: string; items: ShoppingItem[] };

export const MAX_NAME = 200;
export const MAX_AMOUNT = 200;

const AISLE_IDS = new Set<string>(AISLES.map(aisle => aisle.id));
const LABELS = new Map<AisleId, string>(AISLES.map(aisle => [aisle.id, aisle.label]));

/** The item for typed text, or null when there is nothing but space. */
export function newItem(id: string, typed: string, createdAt = new Date().toISOString()): ShoppingItem | null {
  const name = typed.trim().slice(0, MAX_NAME).trim();
  return name ? { id, name, aisle: aisleFor(name), done: false, createdAt } : null;
}

export function isShoppingItem(value: unknown): value is ShoppingItem {
  const item = value as Partial<ShoppingItem> | null;
  return typeof item === 'object' && item !== null
    && typeof item.id === 'string' && item.id !== ''
    && typeof item.name === 'string' && item.name.trim() !== ''
    && AISLE_IDS.has(item.aisle as string)
    && typeof item.done === 'boolean'
    && typeof item.createdAt === 'string'
    && (item.edits === undefined || Number.isInteger(item.edits))
    && [item.recipeId, item.recipe, item.amount, item.unit, item.typed, item.group].every(value => value === undefined || typeof value === 'string')
    && (item.quantity === undefined || typeof item.quantity === 'number' && item.quantity >= 0);
}

const oldestFirst = (a: ShoppingItem, b: ShoppingItem) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id);

const singular = (word: string) => word
  .replace(/ies$/, 'y')
  .replace(/(ch|sh|ss|x|o)es$/, '$1')
  .replace(/([^su])s$/, '$1');

/** A name as it is compared: case, spacing and a plural ending do not matter. */
export function sameName(name: string): string {
  const words = name.toLowerCase().trim().split(/\s+/);
  words[words.length - 1] = singular(words[words.length - 1]);
  return words.join(' ');
}

/** What an item can be added up with, or null when it stays on its own. */
function combinesAs(item: ShoppingItem): string | null {
  const { recipeId, quantity, unit } = item;
  // An amount a person saved is never added to.
  if (item.group !== undefined) return `group ${item.group}`;
  if (item.typed !== undefined) return null;
  if (recipeId === undefined || quantity === undefined || unit === undefined) return null;
  const measure = unitOf(unit);
  const fits = quantity === 0 ? 'no amount' : measure ? measure.kind : `count ${singular(unit.toLowerCase())}`;
  return `${sameName(item.name)}|${fits}`;
}

/** The counting word every one of the items says its amount in, "1 bunch" and "2 bunches"; '' where they differ. */
function countingWord(items: ShoppingItem[]): string {
  const said = items.map(item => Object.entries({ ...COUNTING, ...PARTS }).find(forms => forms.includes(item.amount?.split(' ').at(-1) ?? ''))?.[0] ?? '');
  return said.every(word => word === said[0]) ? said[0] : '';
}

// An amount that says a weight alone: "85 g", "1.5 kg".
const WEIGHT = /^(\d[\d,]*(?:\.\d+)?) ?(kg|g)$/;

/** The grams of rows added up by volume, where the amount of every one is a weight the recipe gave; else null. */
function weighed(items: ShoppingItem[]): number | null {
  const grams = items.map(item => {
    const said = WEIGHT.exec(item.amount ?? '');
    return said && Number(said[1].replaceAll(',', '')) * unitOf(said[2])!.size;
  });
  return grams.every(gram => gram !== null) ? grams.reduce((sum, gram) => sum + gram, 0) : null;
}

/** The amounts of items that combine, said once, in the first one's unit; a weight where every one says a weight. */
function total(items: ShoppingItem[]): string {
  const [first] = items;
  if (!first.quantity) return '';
  const measure = unitOf(first.unit);
  const grams = measure?.kind === 'volume' ? weighed(items) : null;
  if (grams !== null) return `${Math.round(grams).toLocaleString('en')} g`;
  const sum = items.reduce((sum, item) => sum + item.quantity! * (unitOf(item.unit)?.size ?? 1), 0);
  if (measure?.of === 'metric') return `${Math.round(sum).toLocaleString('en')} ${measure.kind === 'volume' ? 'ml' : 'g'}`;
  return scaleAmount(sum / (measure?.size ?? 1), first.unit || countingWord(items), 1).text;
}

function lineOf(key: string, items: ShoppingItem[]): Line {
  const [first] = items;
  const { aisle, done } = first;
  const typed = items.find(item => item.typed !== undefined)?.typed;
  if (typed !== undefined) return { key, name: first.name, aisle, done, amount: typed, items };
  // What was put on the list before may still say an eighth of a cup, in its amount or its name.
  if (items.length === 1) return { key, name: noEighthCups(first.name), aisle, done, amount: noEighthCups(first.amount ?? ''), items };
  // What was added as "pieces" counts the pieces, so the thing itself keeps its name.
  const amount = total(items);
  // The name agrees with the number as it is said: 1.2 lemons is "1 lemon".
  const counted = first.unit === '' && !countingWord(items) && numberOf(amount) > 1 && !items.some(item => /\bpieces?$/.test(item.amount ?? ''));
  return { key, name: counted ? pluralizeName(first.name, 2) : first.name, aisle, done, amount, items };
}

/**
 * The items as rows, oldest first. Recipe items of one name are one row where their units fit
 * (volumes, weights, the same counted word, or no amount at all) and separate rows where not.
 */
export function combine(items: ShoppingItem[]): Line[] {
  const rows = new Map<string, ShoppingItem[]>();
  for (const item of [...items].sort(oldestFirst)) {
    const as = combinesAs(item);
    const key = as === null ? item.id : `${item.done ? 'done' : 'open'}|${as}`;
    rows.set(key, [...rows.get(key) ?? [], item]);
  }
  return [...rows].map(([key, held]) => lineOf(key, held));
}

/**
 * What saving a line's menu writes to `items`, the items behind it, or null when nothing was changed.
 * The amount is written too where only the name was, so that the line goes on showing it. A name
 * left as it was is not written over one the other person has just given.
 */
export function lineChange(line: Line, items: ShoppingItem[], typedName: string, typedAmount: string): ItemChange | null {
  const name = typedName.trim().slice(0, MAX_NAME).trim() || line.name;
  const amount = typedAmount.trim().slice(0, MAX_AMOUNT);
  if (name === line.name && amount === line.amount) return null;
  return {
    // Also where the line said a plural of the name its items keep, and still do.
    ...(name !== line.name || name !== items[0].name && items[0].name === line.items[0].name ? { name } : {}),
    ...(amount !== line.amount || items.some(item => item.typed === undefined) ? { typed: amount } : {}),
    ...(items.length > 1 ? { group: items[0].group ?? items[0].id } : {}),
  };
}

/** The recipes a row came from, each with its own amount. */
export const sourcesOf = (items: ShoppingItem[]) => items.flatMap(item => (item.recipe === undefined ? [] : [{ id: item.id, recipe: item.recipe, amount: noEighthCups(item.amount ?? '') }]));

/**
 * The list as the screen shows it: each aisle that has something, in the order they are walked,
 * then what is done. An item in `lingering` was just ticked here and stays in its aisle while it
 * can be undone.
 */
export function groupList(items: ShoppingItem[], lingering: ReadonlySet<string>, aisleOf = (item: ShoppingItem): AisleId => item.aisle, order: AisleOrder = STANDARD_ORDER) {
  const inAisle = (item: ShoppingItem) => !item.done || lingering.has(item.id);
  return {
    aisles: order.map(id => ({ id, label: LABELS.get(id)!, lines: combine(items.filter(item => aisleOf(item) === id && inAisle(item))) }))
      .filter(aisle => aisle.lines.length),
    done: combine(items.filter(item => !inAisle(item))),
  };
}
