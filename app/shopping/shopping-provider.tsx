'use client';

import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { PRACTICE_AISLE_ORDER_KEY, PRACTICE_AISLES_KEY, PRACTICE_SHOPPING_KEY, PRACTICE_STAPLES_KEY, practiceShopping } from '../../lib/shopping/practice';
import type { ShoppingSource } from '../../lib/shopping/source';

export const ShoppingContext = createContext<ShoppingSource | null>(null);
export const useShoppingSource = () => useContext(ShoppingContext);

export function PracticeShoppingProvider({ children }: { children: ReactNode }) {
  const [source, setSource] = useState<ShoppingSource | null>(null);
  // Made after mounting: the server has no browser storage.
  useEffect(() => {
    const practice = practiceShopping({
      getItem: key => window.localStorage.getItem(key),
      setItem: (key, value) => window.localStorage.setItem(key, value),
    });
    const otherTab = (event: StorageEvent) => { if (event.key === PRACTICE_SHOPPING_KEY || event.key === PRACTICE_STAPLES_KEY || event.key === PRACTICE_AISLES_KEY || event.key === PRACTICE_AISLE_ORDER_KEY || event.key === null) practice.changed(); };
    window.addEventListener('storage', otherTab);
    setSource(practice);
    return () => window.removeEventListener('storage', otherTab);
  }, []);
  return <ShoppingContext.Provider value={source}>{children}</ShoppingContext.Provider>;
}
