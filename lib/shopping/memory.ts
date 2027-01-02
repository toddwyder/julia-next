// Where the household has said an item belongs, and so which aisle the list shows it in.
import { AISLES, aisleFor, type AisleId } from './aisles.ts';
import { sameName, type ShoppingItem } from './list.ts';

/** One remembered correction. firestore.rules holds the household's to the same shape. */
export type Correction = { id: string; name: string; aisle: AisleId };

/** The corrected aisle of each name, by the name as `sameName` compares it. */
export type AisleMemory = ReadonlyMap<string, AisleId>;

const AISLE_IDS = new Set<string>(AISLES.map(aisle => aisle.id));

/** The one record a name has, so that a later correction replaces the earlier. A document id holds no slash. */
export function correction(typed: string, aisle: AisleId): Correction {
  const name = sameName(typed);
  return { id: `n:${name.replaceAll('%', '%25').replaceAll('/', '%2F')}`, name, aisle };
}

export const isCorrection = (value: unknown): value is Correction => {
  const kept = value as Partial<Correction> | null;
  return typeof kept === 'object' && kept !== null && typeof kept.id === 'string' && typeof kept.name === 'string' && AISLE_IDS.has(kept.aisle as string);
};

export const aisleMemory = (kept: readonly unknown[]): AisleMemory => new Map(kept.filter(isCorrection).map(({ name, aisle }) => [name, aisle]));

/**
 * The household's correction first. Without one, an item kept as Miscellaneous is looked up again,
 * since the word list may have learned it since. Worked out each time and never written to the item.
 */
export function placeOf(item: Pick<ShoppingItem, 'name' | 'aisle'>, memory: AisleMemory): AisleId {
  return memory.get(sameName(item.name)) ?? (item.aisle === 'misc' ? aisleFor(item.name) : item.aisle);
}

/**
 * What to remember for the new name of a line renamed from its menu, or null where it will stand
 * right without: a name with an aisle of its own goes there, and one without stays where it was.
 */
export function renamedAisle(item: Pick<ShoppingItem, 'name' | 'aisle'>, to: string, memory: AisleMemory): AisleId | null {
  if (sameName(to) === sameName(item.name)) return null;
  const own = memory.get(sameName(to)) ?? aisleFor(to);
  const wanted = own === 'misc' && !memory.has(sameName(to)) ? placeOf(item, memory) : own;
  return placeOf({ name: to, aisle: item.aisle }, memory) === wanted ? null : wanted;
}
