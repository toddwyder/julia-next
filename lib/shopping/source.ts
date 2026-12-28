import type { ShoppingItem } from './list.ts';

export type ShoppingListener = {
  /** Called with the whole list now and after every change. `stale` when the server has not confirmed it. */
  items: (items: ShoppingItem[], stale: boolean) => void;
  error: () => void;
};

/** What of the list can fail, as /api/recipe-events names it. */
export type ShoppingFailure = 'shopping-add' | 'shopping-tick' | 'shopping-undo' | 'shopping-clear' | 'shopping-sync' | 'shopping-offline';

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
};
