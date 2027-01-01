import type { AisleOrder } from './aisle-order.ts';
import type { AisleId } from './aisles.ts';
import type { KeepStatus } from './keep.ts';
import type { ItemChange, ShoppingItem } from './list.ts';
import type { AisleMemory } from './memory.ts';

export type ShoppingListener = {
  /** Called with the whole list now and after every change. `stale` when the server has not confirmed it. */
  items: (items: ShoppingItem[], stale: boolean) => void;
  error: () => void;
};

/** A thing the household always has, so a recipe's list does not tick it. */
export type Staple = { id: string; name: string; createdAt: string };

export type StaplesListener = {
  /** Called with every staple, oldest first, now and after every change. `stale` as for items. */
  staples: (staples: Staple[], stale: boolean) => void;
  error: () => void;
};

export const isStapleRecord = (value: unknown): value is Staple => {
  const staple = value as Partial<Staple> | null;
  return typeof staple === 'object' && staple !== null && typeof staple.id === 'string' && staple.id !== ''
    && typeof staple.name === 'string' && staple.name.trim() !== '' && typeof staple.createdAt === 'string';
};

export const oldestStapleFirst = (staples: Staple[]) => [...staples].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));

/** What of the list can fail, as /api/recipe-events names it. */
export type ShoppingFailure = 'shopping-add' | 'shopping-tick' | 'shopping-undo' | 'shopping-clear' | 'shopping-edit' | 'shopping-remove' | 'shopping-sync' | 'shopping-offline' | 'shopping-staples' | 'shopping-aisle' | 'shopping-aisle-order' | 'shopping-guard' | 'keep-sync' | 'screen';

/**
 * Where the list is kept: the household's Firestore, or this browser in a preview. A write shows
 * in `subscribe` at once. Its promise settles only when the list's keeper has it, which offline is
 * much later, so the screen never waits for it. `setDone` on an item already cleared is not a
 * failure: un-ticking puts it back, ticking leaves it gone.
 */
export type ShoppingSource = {
  /** False for a preview's practice list, which has nobody to sync with. */
  shared: boolean;
  /** Tells the household's server logs. A preview has none to tell. */
  report: (action: ShoppingFailure, thrown: unknown) => void;
  subscribe: (listener: ShoppingListener) => () => void;
  add: (item: ShoppingItem) => Promise<void>;
  setDone: (item: ShoppingItem, done: boolean) => Promise<void>;
  remove: (id: string) => Promise<void>;
  /** Deletes what was removed from a line's menu, for Clear completed. */
  clearRemoved: () => Promise<void>;
  /** A person's change to one item. One already gone stays gone. */
  change: (item: ShoppingItem, fields: ItemChange) => Promise<void>;
  /** Removes one item whether ticked or not. */
  removeItem: (item: ShoppingItem) => Promise<void>;
  /** Puts a removed item back, as it was removed. */
  restoreItem: (item: ShoppingItem) => Promise<void>;
  subscribeStaples: (listener: StaplesListener) => () => void;
  addStaple: (staple: Staple) => Promise<void>;
  removeStaple: (id: string) => Promise<void>;
  /** The aisles the household has corrected, now and after every change. Unreadable, the list goes on without. */
  subscribeAisles: (listener: (memory: AisleMemory) => void) => () => void;
  setAisle: (name: string, aisle: AisleId) => Promise<void>;
  /** The order the aisles are walked, now and after every change. Unreadable, the list keeps the standard one. */
  subscribeAisleOrder: (listener: (order: AisleOrder) => void) => () => void;
  setAisleOrder: (order: AisleOrder) => Promise<void>;
  /** How voice adding is going, now and after every change. Absent where there is none. */
  subscribeKeep?: (listener: (status: KeepStatus | null) => void) => () => void;
};
