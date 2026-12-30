# Mutation audit (JUL-515): what `lib/shopping` still misses, and why

Each line is one change Stryker made that no test noticed, with the reason it stays untested.

## Counts

Both counts are on the same ten files (as of commit 65602901), 1,049 changes, including changes no test reaches.

- Before: 432 missed.
- After: 281 missed.

## Not proven

- `lib/shopping/household.ts` (131 changes) is not covered by any test the audit runs. Whether the browser tests would
  catch them was not measured.
- The reasons below are grouped; they were not each checked by hand.

Run again from the repository root: `AREA=shopping pnpm mutation-audit`. It takes a few minutes.

## `lib/shopping/aisle-order.ts` (1)

### Moving an aisle that is not in the list: the screen only offers listed aisles.

- 26:7 `from < 0` to `false`

## `lib/shopping/aisles.ts` (19)

### One space or several, and plural endings matched anywhere in a word: the extra spellings name no listed thing.

- 66:63 `/\s+/` to `/\s/`
- 70:30 `/ies$/` to `/ies/`
- 70:57 `/es$/` to `/es/`
- 70:106 `/ves$/` to `/ves/`

### An empty extra entry matches nothing.

- 79:58 `[]` to `["Stryker was here"]`

### Choosing between two matches: the longer one already ends later or matches more exactly for the names tried.

- 86:61 `words.filter((word, at) => typed[start + at][0] === word)` to `words`
- 86:74 `(word, at) => typed[start + at][0] === word` to `() => undefined`
- 86:88 `typed[start + at][0] === word` to `true`
- 86:88 `typed[start + at][0] === word` to `false`
- 89:17 `found.filter(match => !found.some(other => other.start <= ma` to `found`
- 89:40 `found.some(other => other.start <= match.start && other.end ` to `found.every(other => other.start <= match.start && other.end`
- 89:51 `other => other.start <= match.start && other.end >= match.en` to `() => undefined`
- 89:60 `other.start <= match.start && other.end >= match.end && othe` to `false`
- 89:60 `other.start <= match.start` to `true`
- 89:60 `other.start <= match.start` to `other.start < match.start`
- 89:60 `other.start <= match.start` to `other.start > match.start`
- 89:90 `other.end >= match.end` to `other.end > match.end`
- 89:142 `match.end - match.start` to `match.end + match.start`
- 90:41 `b.exact - a.exact` to `b.exact + a.exact`

## `lib/shopping/from-recipe.ts` (15)

### A millilitre or gram has size one, so multiplying and dividing by it are the same.

- 25:49 `quantity * from.size` to `quantity / from.size`
- 25:113 `quantity * from.size` to `quantity / from.size`

### Stray spaces that are trimmed again before anything is shown or compared.

- 31:16 `name.trim().slice(0, MAX_NAME).trim()` to `name.trim().slice(0, MAX_NAME)`
- 31:16 `name.trim()` to `name`
- 54:85 `line.trim()` to `line`
- 59:35 `rows[index].name.trim()` to `rows[index].name`
- 79:16 `item.name.trim()` to `item.name`
- 89:16 `item.name.replace(/\([^)]*\)/g, ' ').split(',')[0].trim()` to `item.name.replace(/\([^)]*\)/g, ' ').split(',')[0]`
- 89:48 `' '` to `""`

### Fallbacks for amounts or notes a recipe does not have; the same item results.

- 35:9 `measure && Number.isFinite(measure.quantity)` to `true`
- 40:83 `'written'` to `""`
- 48:71 `''` to `"Stryker was here!"`
- 63:41 `''` to `"Stryker was here!"`
- 64:21 `quantity === null` to `false`
- 65:51 `''` to `"Stryker was here!"`

## `lib/shopping/household.ts` (131)

### The household's Firestore list: no test this audit runs touches it, since that needs the Firestore emulator. A household member could meet these; this gap is open.

- 13:47 `{ add: 'shopping-add', tick: 'shopping-tick', undo: 'shoppin` to `{}`
- 13:54 `'shopping-add'` to `""`
- 13:76 `'shopping-tick'` to `""`
- 13:99 `'shopping-undo'` to `""`
- 13:123 `'shopping-clear'` to `""`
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
- 46:104 `'shopping'` to `""`
- 46:130 `'staples'` to `""`
- 46:154 `'aisles'` to `""`
- 46:176 `'aisleOrder'` to `""`
- 46:206 `{` to `{}`
- 48:16 `from === 'shopping'` to `true`
- 48:16 `from === 'shopping'` to `false`
- 48:16 `from === 'shopping'` to `from !== 'shopping'`
- 48:25 `'shopping'` to `""`
- 48:46 `'keepSync'` to `""`
- 48:58 `'status'` to `""`
- 49:14 `(id: string) => doc(db, from, id)` to `() => undefined`
- 51:37 `'household'` to `""`
- 53:16 `(op: Op, id: string, write: () => Promise<void>, item?: Shop` to `() => undefined`
- 54:54 `thrown => report(REPORTED[op], thrown)` to `() => undefined`
- 57:83 `{` to `{}`
- 58:9 `{` to `{}`
- 60:22 `{` to `{}`
- 61:7 `report(action, thrown);` to `;`
- 65:10 `{` to `{}`
- 66:13 `true` to `false`
- 68:16 `listener => onSnapshot(` to `() => undefined`
- 70:7 `{ includeMetadataChanges: true }` to `{}`
- 70:33 `true` to `false`
- 71:7 `snapshot => listener.items(snapshot.docs.map(stored => store` to `() => undefined`
- 71:34 `snapshot.docs.map(stored => stored.data()).filter(isShopping` to `snapshot.docs.map(stored => stored.data())`
- 71:52 `stored => stored.data()` to `() => undefined`
- 72:17 `{` to `{}`
- 73:16 `'shopping-sync'` to `""`
- 74:9 `listener.error();` to `;`
- 77:10 `item => told('add', item.id, () => setDoc(at(item.id), item)` to `() => undefined`
- 77:23 `'add'` to `""`
- 77:39 `() => setDoc(at(item.id), item)` to `() => undefined`
- 78:30 `{` to `{}`
- 82:11 `!done` to `done`
- 82:11 `!done` to `true`
- 82:11 `!done` to `false`
- 82:30 `'undo'` to `""`
- 82:47 `() => setDoc(at(item.id), { ...item, done })` to `() => undefined`
- 82:73 `{ ...item, done }` to `{}`
- 83:19 `'tick'` to `""`
- 83:36 `() => updateDoc(at(item.id), { done }).catch(thrown =>` to `() => undefined`
- 83:65 `{ done }` to `{}`
- 83:81 `thrown =>` to `() => undefined`
- 84:41 `async () => (await getDocFromServer(at(item.id))).exists()` to `() => undefined`
- 86:13 `id => told('clear', id, () => deleteDoc(at(id)).catch(async ` to `() => undefined`
- 86:24 `'clear'` to `""`
- 86:37 `() => deleteDoc(at(id)).catch(async thrown => {` to `() => undefined`
- 86:83 `{` to `{}`
- 88:11 `(await getDocFromServer(at(id))).data()?.done !== false` to `true`
- 88:11 `(await getDocFromServer(at(id))).data()?.done !== false` to `false`
- 88:11 `(await getDocFromServer(at(id))).data()?.done !== false` to `(await getDocFromServer(at(id))).data()?.done === false`
- 88:11 `(await getDocFromServer(at(id))).data()?.done` to `(await getDocFromServer(at(id))).data().done`
- 88:61 `false` to `true`
- 90:23 `listener => onSnapshot(` to `() => undefined`
- 92:7 `{ includeMetadataChanges: true }` to `{}`
- 92:33 `true` to `false`
- 93:7 `snapshot => listener.staples(oldestStapleFirst(snapshot.docs` to `() => undefined`
- 93:54 `snapshot.docs.map(stored => stored.data()).filter(isStapleRe` to `snapshot.docs.map(stored => stored.data())`
- 93:72 `stored => stored.data()` to `() => undefined`
- 94:17 `{` to `{}`
- 95:16 `'shopping-staples'` to `""`
- 96:9 `listener.error();` to `;`
- 99:16 `staple => reported('shopping-staples', () => setDoc(doc(db, ` to `() => undefined`
- 99:35 `'shopping-staples'` to `""`
- 99:55 `() => setDoc(doc(db, staplesFrom, staple.id), staple)` to `() => undefined`
- 100:19 `id => reported('shopping-staples', () => deleteDoc(doc(db, s` to `() => undefined`
- 100:34 `'shopping-staples'` to `""`
- 100:54 `() => deleteDoc(doc(db, staplesFrom, id))` to `() => undefined`
- 101:22 `listener => onSnapshot(` to `() => undefined`
- 103:7 `snapshot => listener(aisleMemory(snapshot.docs.map(stored =>` to `() => undefined`
- 103:58 `stored => stored.data()` to `() => undefined`
- 104:7 `thrown => report('shopping-aisle', thrown)` to `() => undefined`
- 104:24 `'shopping-aisle'` to `""`
- 106:32 `{` to `{}`
- 108:23 `'shopping-aisle'` to `""`
- 108:41 `() => setDoc(doc(db, aislesFrom, kept.id), kept)` to `() => undefined`
- 110:26 `listener => onSnapshot(` to `() => undefined`
- 112:7 `snapshot => listener(readOrder(snapshot.data()?.order))` to `() => undefined`
- 112:38 `snapshot.data()?.order` to `snapshot.data().order`
- 113:7 `thrown => report('shopping-aisle-order', thrown)` to `() => undefined`
- 113:24 `'shopping-aisle-order'` to `""`
- 115:20 `order => reported('shopping-aisle-order', () => (isStandard(` to `() => undefined`
- 115:38 `'shopping-aisle-order'` to `""`
- 115:62 `() => (isStandard(order) ? deleteDoc(walked) : setDoc(walked` to `() => undefined`
- 115:124 `{ order }` to `{}`
- 116:16 `{` to `{}`
- 117:22 `(listener: (status: KeepStatus | null) => void) => onSnapsho` to `() => undefined`
- 119:9 `{ includeMetadataChanges: true }` to `{}`
- 119:35 `true` to `false`
- 120:21 `{` to `{}`
- 122:15 `snapshot.metadata.fromCache && navigator.onLine` to `true`
- 122:15 `snapshot.metadata.fromCache && navigator.onLine` to `false`
- 122:15 `snapshot.metadata.fromCache && navigator.onLine` to `snapshot.metadata.fromCache || navigator.onLine`
- 124:11 `listener(isKeepStatus(status) ? status : null);` to `;`
- 126:9 `thrown => report('keep-sync', thrown)` to `() => undefined`
- 126:26 `'keep-sync'` to `""`

## `lib/shopping/keep.ts` (2)

### A blank line is null either way.

- 23:7 `!item` to `false`

### Differs only at the exact millisecond the warning is due.

- 41:10 `now - Date.parse(uncheckedSince(status)) > STALE_AFTER` to `now - Date.parse(uncheckedSince(status)) >= STALE_AFTER`

## `lib/shopping/list.ts` (19)

### Stray spaces after a 200 letter cut, and plural endings matched inside a word: no kitchen name differs.

- 30:16 `typed.trim().slice(0, MAX_NAME).trim()` to `typed.trim().slice(0, MAX_NAME)`
- 30:16 `typed.trim()` to `typed`
- 49:12 `/ies$/` to `/ies/`
- 50:12 `/(ch|sh|ss|x|o)es$/` to `/(ch|sh|ss|x|o)es/`
- 51:12 `/([^su])s$/` to `/([^su])s/`

### A saved item with some but not all recipe fields: Julia writes them together.

- 36:10 `typeof item === 'object'` to `true`
- 63:7 `recipeId === undefined || quantity === undefined || unit ===` to `(recipeId === undefined || quantity === undefined) && unit =`
- 63:7 `recipeId === undefined || quantity === undefined` to `false`
- 63:7 `recipeId === undefined || quantity === undefined` to `recipeId === undefined && quantity === undefined`
- 63:7 `recipeId === undefined` to `false`
- 63:33 `quantity === undefined` to `false`
- 63:59 `unit === undefined` to `false`

### Two items added in the same millisecond.

- 46:59 `a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare` to `a.createdAt.localeCompare(b.createdAt) && a.id.localeCompare`

### Only the grouping key's own words change; the same items are grouped together.

- 65:33 `'no amount'` to `""`
- 65:72 `'count ${singular(unit.toLowerCase())}'` to `''`
- 75:7 `measure?.of === 'metric'` to `false`
- 75:23 `'metric'` to `""`
- 96:56 `'done'` to `""`
- 96:65 `'open'` to `""`

## `lib/shopping/memory.ts` (1)

### The checks after this one refuse the same records.

- 21:10 `typeof kept === 'object'` to `true`

## `lib/shopping/practice.ts` (83)

### The practice list a preview keeps in the browser: the household's site never uses it (app/shopping/layout.tsx).

- 8:38 `'julia.practice-shopping.v1'` to `""`
- 9:37 `'julia.practice-staples.v1'` to `""`
- 10:36 `'julia.practice-aisles.v1'` to `""`
- 11:41 `'julia.practice-aisle-order.v1'` to `""`
- 23:9 `kept?.version !== VERSION || !Array.isArray(kept.items) || !` to `(kept?.version !== VERSION || !Array.isArray(kept.items)) &&`
- 23:9 `kept?.version !== VERSION || !Array.isArray(kept.items)` to `false`
- 23:9 `kept?.version !== VERSION || !Array.isArray(kept.items)` to `kept?.version !== VERSION && !Array.isArray(kept.items)`
- 23:9 `kept?.version !== VERSION` to `false`
- 23:9 `kept?.version` to `kept.version`
- 24:23 `'${PRACTICE_SHOPPING_KEY} does not hold a version ${VERSION}` to `''`
- 35:27 `false` to `true`
- 43:36 `{` to `{}`
- 45:9 `stored === null` to `true`
- 45:9 `stored === null` to `false`
- 45:9 `stored === null` to `stored !== null`
- 45:33 `[]` to `["Stryker was here"]`
- 47:9 `kept?.version !== VERSION || !Array.isArray(kept.staples) ||` to `true`
- 47:9 `kept?.version !== VERSION || !Array.isArray(kept.staples) ||` to `false`
- 47:9 `kept?.version !== VERSION || !Array.isArray(kept.staples) ||` to `(kept?.version !== VERSION || !Array.isArray(kept.staples)) `
- 47:9 `kept?.version !== VERSION || !Array.isArray(kept.staples)` to `false`
- 47:9 `kept?.version !== VERSION || !Array.isArray(kept.staples)` to `kept?.version !== VERSION && !Array.isArray(kept.staples)`
- 47:9 `kept?.version !== VERSION` to `false`
- 47:9 `kept?.version !== VERSION` to `kept?.version === VERSION`
- 47:9 `kept?.version` to `kept.version`
- 47:38 `!Array.isArray(kept.staples)` to `Array.isArray(kept.staples)`
- 47:70 `!kept.staples.every(isStapleRecord)` to `kept.staples.every(isStapleRecord)`
- 47:71 `kept.staples.every(isStapleRecord)` to `kept.staples.some(isStapleRecord)`
- 47:107 `{` to `{}`
- 48:23 `'${PRACTICE_STAPLES_KEY} does not hold a version ${VERSION} ` to `''`
- 52:51 `{` to `{}`
- 54:9 `{` to `{}`
- 56:13 `{` to `{}`
- 59:50 `false` to `true`
- 61:72 `{` to `{}`
- 62:58 `{ version: VERSION, staples: change(readStaples()) }` to `{}`
- 63:5 `stapleListeners.forEach(tellStaples);` to `;`
- 71:9 `kept?.version !== VERSION || !Array.isArray(kept.aisles) || ` to `false`
- 71:9 `kept?.version !== VERSION || !Array.isArray(kept.aisles) || ` to `(kept?.version !== VERSION || !Array.isArray(kept.aisles)) &`
- 71:9 `kept?.version !== VERSION || !Array.isArray(kept.aisles)` to `false`
- 71:9 `kept?.version !== VERSION || !Array.isArray(kept.aisles)` to `kept?.version !== VERSION && !Array.isArray(kept.aisles)`
- 71:9 `kept?.version !== VERSION` to `false`
- 71:9 `kept?.version` to `kept.version`
- 71:70 `kept.aisles.every(isCorrection)` to `kept.aisles.some(isCorrection)`
- 71:103 `{` to `{}`
- 72:23 `'${PRACTICE_AISLES_KEY} does not hold a version ${VERSION} l` to `''`
- 80:13 `{` to `{}`
- 91:13 `{` to `{}`
- 98:13 `false` to `true`
- 102:15 `{` to `{}`
- 103:7 `changed();` to `;`
- 104:7 `stapleListeners.forEach(tellStaples);` to `;`
- 105:7 `aisleListeners.forEach(tellAisles);` to `;`
- 106:7 `orderListeners.forEach(tellOrder);` to `;`
- 115:30 `held.id === item.id` to `true`
- 115:78 `held.id === item.id` to `true`
- 118:57 `item => item.id !== id` to `() => undefined`
- 118:65 `item.id !== id` to `false`
- 119:49 `{` to `{}`
- 120:7 `stapleListeners.add(listener);` to `;`
- 121:7 `tellStaples(listener);` to `;`
- 122:20 `{ stapleListeners.delete(listener); }` to `{}`
- 122:22 `stapleListeners.delete(listener);` to `;`
- 124:16 `(staple: Staple) => writeStaples(staples => [...staples, sta` to `() => undefined`
- 124:49 `staples => [...staples, staple]` to `() => undefined`
- 124:60 `[...staples, staple]` to `[]`
- 125:19 `(id: string) => writeStaples(staples => staples.filter(stapl` to `() => undefined`
- 125:48 `staples => staples.filter(staple => staple.id !== id)` to `() => undefined`
- 125:59 `staples.filter(staple => staple.id !== id)` to `staples`
- 125:74 `staple => staple.id !== id` to `() => undefined`
- 125:84 `staple.id !== id` to `true`
- 125:84 `staple.id !== id` to `false`
- 125:84 `staple.id !== id` to `staple.id === id`
- 127:7 `aisleListeners.add(listener);` to `;`
- 129:20 `{ aisleListeners.delete(listener); }` to `{}`
- 129:22 `aisleListeners.delete(listener);` to `;`
- 133:91 `readAisles().filter(held => held.id !== kept.id)` to `readAisles()`
- 133:111 `held => held.id !== kept.id` to `() => undefined`
- 133:119 `held.id !== kept.id` to `true`
- 133:119 `held.id !== kept.id` to `false`
- 133:119 `held.id !== kept.id` to `held.id === kept.id`
- 134:7 `aisleListeners.forEach(tellAisles);` to `;`
- 139:20 `{ orderListeners.delete(listener); }` to `{}`
- 139:22 `orderListeners.delete(listener);` to `;`

## `lib/shopping/source.ts` (1)

### The checks after this one refuse the same records.

- 24:10 `typeof staple === 'object'` to `true`

## `lib/shopping/unsent.ts` (9)

### The empty start of the unsent notes, or a stand-in entry that matches no item.

- 19:51 `'[]'` to `""`
- 20:41 `[]` to `["Stryker was here"]`
- 22:12 `[]` to `["Stryker was here"]`
- 82:75 `[]` to `["Stryker was here"]`

### The same answer is reached by the next check.

- 28:9 `changes.length` to `true`
- 86:9 `last === 'clear'` to `false`
- 86:18 `'clear'` to `""`
- 119:18 `(latest.get(id) ?? 0) + 1` to `(latest.get(id) ?? 0) - 1`
- 131:7 `superseded()` to `false`
