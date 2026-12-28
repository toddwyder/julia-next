// A preview's shopping list, kept in this browser and nowhere else.
import { isShoppingItem, type ShoppingItem } from './list.ts';
import { isStapleRecord, oldestStapleFirst, type ShoppingListener, type ShoppingSource, type Staple, type StaplesListener } from './source.ts';

export const PRACTICE_SHOPPING_KEY = 'julia.practice-shopping.v1';
export const PRACTICE_STAPLES_KEY = 'julia.practice-staples.v1';
const VERSION = 1;

type Kept = { getItem: (key: string) => string | null; setItem: (key: string, value: string) => void };

export function practiceShopping(storage: Kept) {
  const listeners = new Set<ShoppingListener>();
  /** Data this cannot read throws, so it is never written over. */
  function read(): ShoppingItem[] {
    const stored = storage.getItem(PRACTICE_SHOPPING_KEY);
    if (stored === null) return [];
    const kept = JSON.parse(stored);
    if (kept?.version !== VERSION || !Array.isArray(kept.items) || !kept.items.every(isShoppingItem)) {
      throw new Error(`${PRACTICE_SHOPPING_KEY} does not hold a version ${VERSION} list, so it was left untouched.`);
    }
    return kept.items;
  }
  function tell(listener: ShoppingListener) {
    let items: ShoppingItem[];
    try {
      items = read();
    } catch {
      return listener.error();
    }
    listener.items(items, false);
  }
  const changed = () => listeners.forEach(tell);
  async function write(change: (items: ShoppingItem[]) => ShoppingItem[]) {
    storage.setItem(PRACTICE_SHOPPING_KEY, JSON.stringify({ version: VERSION, items: change(read()) }));
    changed();
  }
  const stapleListeners = new Set<StaplesListener>();
  function readStaples(): Staple[] {
    const stored = storage.getItem(PRACTICE_STAPLES_KEY);
    if (stored === null) return [];
    const kept = JSON.parse(stored);
    if (kept?.version !== VERSION || !Array.isArray(kept.staples) || !kept.staples.every(isStapleRecord)) {
      throw new Error(`${PRACTICE_STAPLES_KEY} does not hold a version ${VERSION} list, so it was left untouched.`);
    }
    return kept.staples;
  }
  function tellStaples(listener: StaplesListener) {
    let staples: Staple[];
    try {
      staples = readStaples();
    } catch {
      return listener.error();
    }
    listener.staples(oldestStapleFirst(staples), false);
  }
  async function writeStaples(change: (staples: Staple[]) => Staple[]) {
    storage.setItem(PRACTICE_STAPLES_KEY, JSON.stringify({ version: VERSION, staples: change(readStaples()) }));
    stapleListeners.forEach(tellStaples);
  }

  return {
    shared: false,
    report: () => {},
    read,
    /** Tells every listener again, for a change another tab made. */
    changed() {
      changed();
      stapleListeners.forEach(tellStaples);
    },
    subscribe(listener: ShoppingListener) {
      listeners.add(listener);
      tell(listener);
      return () => { listeners.delete(listener); };
    },
    add: (item: ShoppingItem) => write(items => [...items, item]),
    setDone: (item: ShoppingItem, done: boolean) => write(items => {
      if (items.some(held => held.id === item.id)) return items.map(held => (held.id === item.id ? { ...held, done } : held));
      return done ? items : [...items, { ...item, done }];
    }),
    remove: (id: string) => write(items => items.filter(item => item.id !== id)),
    subscribeStaples(listener: StaplesListener) {
      stapleListeners.add(listener);
      tellStaples(listener);
      return () => { stapleListeners.delete(listener); };
    },
    addStaple: (staple: Staple) => writeStaples(staples => [...staples, staple]),
    removeStaple: (id: string) => writeStaples(staples => staples.filter(staple => staple.id !== id)),
  } satisfies ShoppingSource & Record<string, unknown>;
}
