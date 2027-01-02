'use client';

import { useMemo, type ReactNode } from 'react';
import { errorCode, reportRecipeEvent } from '../../lib/report-recipe-event';
import { householdShopping } from '../../lib/shopping/household';
import { allItems, editCount, itemCounts } from '../../lib/shopping/past-listener';
import { serverClock, shoppingTiming } from '../../lib/shopping/timing';
import { libraryFor } from '../../lib/test-household';
import { useHousehold } from '../recipes/household-gate';
import { ShoppingContext } from './shopping-provider';

export default function HouseholdShoppingProvider({ children }: { children: ReactNode }) {
  const { db, user } = useHousehold();
  const source = useMemo(() => {
    const { shopping, staples, aisles, aisleOrder } = libraryFor(user.email);
    return householdShopping(db, user.uid, (action, thrown) => {
      reportRecipeEvent(user, { action, outcome: 'failed', code: errorCode(thrown) });
    }, shopping, staples, aisles, aisleOrder, (half, seconds) => {
      reportRecipeEvent(user, { action: 'shopping-slow', outcome: 'ok', code: half, count: seconds });
    }, {
      counts: from => itemCounts(db.app, from),
      edits: from => editCount(db.app, from),
      read: from => allItems(db.app, from),
      missed: (way, seconds) => reportRecipeEvent(user, { action: 'shopping-guard', outcome: 'ok', code: way, count: seconds }),
    }, shoppingTiming({
      send: timing => reportRecipeEvent(user, { action: 'shopping-timing', outcome: 'ok', timing }),
      clock: () => serverClock(),
      fault: thrown => reportRecipeEvent(user, { action: 'shopping-timing', outcome: 'failed', code: errorCode(thrown) }),
    }));
  }, [db, user]);
  return <ShoppingContext.Provider value={source}>{children}</ShoppingContext.Provider>;
}
