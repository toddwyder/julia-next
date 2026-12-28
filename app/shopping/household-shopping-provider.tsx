'use client';

import { useMemo, type ReactNode } from 'react';
import { householdShopping } from '../../lib/shopping/household';
import { useHousehold } from '../recipes/household-gate';
import { ShoppingContext } from './shopping-provider';

export default function HouseholdShoppingProvider({ children }: { children: ReactNode }) {
  const { db } = useHousehold();
  const source = useMemo(() => householdShopping(db), [db]);
  return <ShoppingContext.Provider value={source}>{children}</ShoppingContext.Provider>;
}
