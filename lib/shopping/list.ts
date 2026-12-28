import { AISLES, aisleFor, type AisleId } from './aisles.ts';

/** One thing to buy. firestore.rules holds the household's list to the same shape. */
export type ShoppingItem = { id: string; name: string; aisle: AisleId; done: boolean; createdAt: string };

export const MAX_NAME = 200;

const AISLE_IDS = new Set<string>(AISLES.map(aisle => aisle.id));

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
    && typeof item.createdAt === 'string';
}

const oldestFirst = (a: ShoppingItem, b: ShoppingItem) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id);

/**
 * The list as the screen shows it: each aisle that has something, in store order, then what is
 * done. An item in `lingering` was just ticked here and stays in its aisle while it can be undone.
 */
export function groupList(items: ShoppingItem[], lingering: ReadonlySet<string>) {
  const sorted = [...items].sort(oldestFirst);
  const inAisle = (item: ShoppingItem) => !item.done || lingering.has(item.id);
  return {
    aisles: AISLES.map(({ id, label }) => ({ id, label, items: sorted.filter(item => item.aisle === id && inAisle(item)) }))
      .filter(aisle => aisle.items.length),
    done: sorted.filter(item => !inAisle(item)),
  };
}
