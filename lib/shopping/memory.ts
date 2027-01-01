// Where the household has said an item belongs, and so which aisle the list shows it in.
import { AISLES, aisleFor, type AisleId } from './aisles.ts';
import { MAX_AMOUNT, MAX_NAME, sameName, type ItemChange, type Line, type ShoppingItem } from './list.ts';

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
 * An item changed by hand is where that change left it. Otherwise the household's correction first. Without one, an item kept as Miscellaneous is looked up again,
 * since the word list may have learned it since. Worked out each time and never written to the item.
 */
export function placeOf(item: Pick<ShoppingItem, 'name' | 'aisle' | 'edits'>, memory: AisleMemory): AisleId {
  if (item.edits) return item.aisle;
  return memory.get(sameName(item.name)) ?? (item.aisle === 'misc' ? aisleFor(item.name) : item.aisle);
}

/**
 * What saving a line's name and amount writes to its items, or null when both are as they were.
 * `shown` is the aisle the line stands in on the screen: an unrenamed line stays there.
 */
export function lineChange(line: Line, typedName: string, typedAmount: string, shown: AisleId, memory: AisleMemory): ItemChange | null {
  const name = typedName.trim().slice(0, MAX_NAME).trim();
  const amount = typedAmount.trim().slice(0, MAX_AMOUNT);
  const renamed = name !== '' && name !== line.name;
  const retyped = amount !== line.amount;
  if (!renamed && !retyped) return null;
  return {
    aisle: renamed ? memory.get(sameName(name)) ?? aisleFor(name) : shown,
    ...(renamed ? { name } : {}),
    ...(retyped ? { typed: amount, group: line.items[0].group ?? line.items[0].id } : {}),
  };
}
