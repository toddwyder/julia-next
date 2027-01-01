// A preview's shopping list, kept in this browser and nowhere else.
import { isStandard, readOrder, type AisleOrder } from './aisle-order.ts';
import type { AisleId } from './aisles.ts';
import { isShoppingItem, type ItemChange, type ShoppingItem } from './list.ts';
import { aisleMemory, correction, isCorrection, type AisleMemory, type Correction } from './memory.ts';
import { isStapleRecord, oldestStapleFirst, type ShoppingListener, type ShoppingSource, type Staple, type StaplesListener } from './source.ts';

export const PRACTICE_SHOPPING_KEY = 'julia.practice-shopping.v1';
export const PRACTICE_STAPLES_KEY = 'julia.practice-staples.v1';
export const PRACTICE_AISLES_KEY = 'julia.practice-aisles.v1';
export const PRACTICE_AISLE_ORDER_KEY = 'julia.practice-aisle-order.v1';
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
  const remove = (id: string) => write(items => items.filter(item => item.id !== id));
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

  const aisleListeners = new Set<(memory: AisleMemory) => void>();
  function readAisles(): Correction[] {
    const stored = storage.getItem(PRACTICE_AISLES_KEY);
    if (stored === null) return [];
    const kept = JSON.parse(stored);
    if (kept?.version !== VERSION || !Array.isArray(kept.aisles) || !kept.aisles.every(isCorrection)) {
      throw new Error(`${PRACTICE_AISLES_KEY} does not hold a version ${VERSION} list, so it was left untouched.`);
    }
    return kept.aisles;
  }
  function tellAisles(listener: (memory: AisleMemory) => void) {
    let aisles: Correction[];
    try {
      aisles = readAisles();
    } catch {
      return;
    }
    listener(aisleMemory(aisles));
  }

  const orderListeners = new Set<(order: AisleOrder) => void>();
  function tellOrder(listener: (order: AisleOrder) => void) {
    let kept: { version?: number; order?: unknown } | null;
    try {
      kept = JSON.parse(storage.getItem(PRACTICE_AISLE_ORDER_KEY) ?? 'null');
    } catch {
      return;
    }
    listener(readOrder(kept?.version === VERSION ? kept.order : null));
  }

  return {
    shared: false,
    report: () => {},
    read,
    /** Tells every listener again, for a change another tab made. */
    changed() {
      changed();
      stapleListeners.forEach(tellStaples);
      aisleListeners.forEach(tellAisles);
      orderListeners.forEach(tellOrder);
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
    remove,
    // Nobody else changes a practice list, so a removal from the menu just takes the item off.
    clearRemoved: async () => {},
    change: (item: ShoppingItem, fields: ItemChange) => write(items => items.map(held => (held.id === item.id ? { ...held, ...fields, edits: (held.edits ?? 0) + 1 } : held))),
    removeItem: (item: ShoppingItem) => remove(item.id),
    restoreItem: (item: ShoppingItem) => write(items => (items.some(held => held.id === item.id) ? items : [...items, item])),
    subscribeStaples(listener: StaplesListener) {
      stapleListeners.add(listener);
      tellStaples(listener);
      return () => { stapleListeners.delete(listener); };
    },
    addStaple: (staple: Staple) => writeStaples(staples => [...staples, staple]),
    removeStaple: (id: string) => writeStaples(staples => staples.filter(staple => staple.id !== id)),
    subscribeAisles(listener: (memory: AisleMemory) => void) {
      aisleListeners.add(listener);
      tellAisles(listener);
      return () => { aisleListeners.delete(listener); };
    },
    async setAisle(name: string, aisle: AisleId) {
      const kept = correction(name, aisle);
      storage.setItem(PRACTICE_AISLES_KEY, JSON.stringify({ version: VERSION, aisles: [...readAisles().filter(held => held.id !== kept.id), kept] }));
      aisleListeners.forEach(tellAisles);
    },
    subscribeAisleOrder(listener: (order: AisleOrder) => void) {
      orderListeners.add(listener);
      tellOrder(listener);
      return () => { orderListeners.delete(listener); };
    },
    async setAisleOrder(order: AisleOrder) {
      // Storage has no delete here; a kept null reads as the standard order.
      storage.setItem(PRACTICE_AISLE_ORDER_KEY, JSON.stringify({ version: VERSION, order: isStandard(order) ? null : order }));
      orderListeners.forEach(tellOrder);
    },
  } satisfies ShoppingSource & Record<string, unknown>;
}
