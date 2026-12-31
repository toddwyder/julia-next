# Mutation audit (JUL-515): what `lib/shopping` still misses, and why

Each line is one change Stryker made that no test noticed, with the reason it stays untested.

## Counts

Both counts are on the same ten files (as of commit 65602901), 1,049 changes, including changes no test reaches.

- Before: 432 missed.
- After: 281 missed.

## Not proven

- The counts include `lib/shopping/household.ts` (131 changes), which had no test then. It now has its own area and
  report, `docs/audits/mutation-household.md`, so its changes are not listed below.
- The reasons below are grouped; they were not each checked by hand.

Run again from the repository root: `AREA=shopping pnpm mutation-audit`, which leaves `household.ts` out. It takes a
few minutes.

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
