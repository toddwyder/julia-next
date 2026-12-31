# Mutation audit (JUL-515): what `lib/shopping/household.ts` still misses, and why

The household's real shopping list. Each line is one change Stryker made that the two-phone tests
(`lib/shopping/household.test.ts`) did not notice.

## Counts

131 changes, on `household.ts` as of commit 65602901. Before: 131 missed, with no test. After: 54 missed.

## Not proven

- The browser specs named below (`.agents/skills/verify-julia/tests/household/shopping.e2e.ts`) are not run by the audit, so
  it was not measured that they catch these changes.
- The last full run found 56. Two more are caught by a test changed after it, each checked by applying the change by hand.
- The reasons are grouped; they were not each checked by hand.

Run again from the repository root: `AREA=household pnpm mutation-audit`. It starts an emulator for each change and takes
about 25 minutes.

## The browser spec `each change the database refuses is reported, by what was being done` drives this; not repeated here. A tick of a cleared item has its own specs too.

- 13:76 `'shopping-tick'` to `""`
- 13:99 `'shopping-undo'` to `""`
- 13:123 `'shopping-clear'` to `""`
- 82:11 `!done` to `false`
- 82:30 `'undo'` to `""`
- 83:19 `'tick'` to `""`
- 83:81 `thrown =>` to `() => undefined`
- 84:41 `async () => (await getDocFromServer(at(item.id))).exists()` to `() => undefined`

## The browser spec `a change the database refuses after the page was closed is still reported` drives this; not repeated here. It is what `checkUnsent` is for.
No two-phone test calls `checkUnsent`. Starting with `checking` as `true` (14:16) means it never runs.

- 14:16 `false` to `true`
- 20:120 `'shopping'` to `""`
- 20:132 `{` to `{}`
- 21:7 `checking || !leftovers(store, uid).length` to `true`
- 21:7 `checking || !leftovers(store, uid).length` to `false`
- 21:7 `checking || !leftovers(store, uid).length` to `checking && !leftovers(store, uid).length`
- 21:19 `!leftovers(store, uid).length` to `leftovers(store, uid).length`
- 22:14 `true` to `false`
- 23:7 `{` to `{}`
- 24:44 `id => getDocFromCache(doc(db, from, id))` to `() => undefined`
- 24:94 `{` to `{}`
- 26:7 `setDoc(doc(db, from, item.id), item).catch(() => {});` to `;`
- 30:44 `[...new Set(changes.map(change => change.id))]` to `[]`
- 30:68 `change => change.id` to `() => undefined`
- 30:107 `{` to `{}`
- 34:5 `forgetChanges(store, changes);` to `;`
- 35:54 `id => held.get(id) ?? null` to `() => undefined`
- 35:60 `held.get(id) ?? null` to `held.get(id) && null`
- 35:105 `{ code: 'not-applied' }` to `{}`
- 35:113 `'not-applied'` to `""`
- 36:20 `{` to `{}`
- 38:9 `(thrown as { code?: string }).code !== 'permission-denied'` to `true`
- 38:9 `(thrown as { code?: string }).code !== 'permission-denied'` to `false`
- 38:9 `(thrown as { code?: string }).code !== 'permission-denied'` to `(thrown as { code?: string; }).code === 'permission-denied'`
- 38:48 `'permission-denied'` to `""`
- 39:5 `forgetChanges(store, leftovers(store, uid));` to `;`
- 40:12 `'shopping-sync'` to `""`
- 41:13 `{` to `{}`
- 42:16 `false` to `true`

## Only decides whether the test household asks for a Keep state it does not have.

- 48:16 `from === 'shopping'` to `true`

## Says the list is shared, which the screen specs depend on.

- 66:13 `true` to `false`

## The browser spec `with no signal, adding and ticking still work, and reach the household once it returns` drives this; not repeated here. The signal notice needs these.

- 70:7 `{ includeMetadataChanges: true }` to `{}`
- 70:33 `true` to `false`
- 92:7 `{ includeMetadataChanges: true }` to `{}`
- 92:33 `true` to `false`
- 119:9 `{ includeMetadataChanges: true }` to `{}`
- 119:35 `true` to `false`

## The browser spec `clearing an item the other phone has un-ticked keeps it and reports no problem` drives this; not repeated here.

- 86:24 `'clear'` to `""`
- 86:83 `{` to `{}`
- 88:11 `(await getDocFromServer(at(id))).data()?.done !== false` to `true`
- 88:11 `(await getDocFromServer(at(id))).data()?.done !== false` to `false`
- 88:11 `(await getDocFromServer(at(id))).data()?.done !== false` to `(await getDocFromServer(at(id))).data()?.done === false`
- 88:11 `(await getDocFromServer(at(id))).data()?.done` to `(await getDocFromServer(at(id))).data().done`
- 88:61 `false` to `true`

## The browser spec `voice adding says when the list may be stale or needs a person, and reports it` drives this; not repeated here. The kept-copy rule needs a phone with a saved copy.

- 122:15 `snapshot.metadata.fromCache && navigator.onLine` to `false`
- 122:15 `snapshot.metadata.fromCache && navigator.onLine` to `snapshot.metadata.fromCache || navigator.onLine`
