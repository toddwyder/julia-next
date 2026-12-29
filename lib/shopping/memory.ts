// Where the household has said an item belongs, and so which aisle the list shows it in.
import { meaningOf } from '../same-ingredient.ts';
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

export function aisleMemory(kept: readonly unknown[]): AisleMemory {
  const records = kept.filter(isCorrection);
  // One kept under a name that now means another yields to the other's own.
  const own = ({ name }: Correction) => meaningOf(name) === name;
  return new Map([...records.filter(record => !own(record)), ...records.filter(own)].map(({ name, aisle }) => [meaningOf(name), aisle]));
}

/**
 * The household's correction first. Without one, an item kept as Miscellaneous is looked up again,
 * since the word list may have learned it since. Worked out each time and never written to the item.
 */
export function placeOf(item: Pick<ShoppingItem, 'name' | 'aisle'>, memory: AisleMemory): AisleId {
  return memory.get(sameName(item.name)) ?? (item.aisle === 'misc' ? aisleFor(item.name) : item.aisle);
}
