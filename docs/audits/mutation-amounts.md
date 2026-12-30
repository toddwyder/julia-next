# Mutation audit (JUL-515): what the other amount files still miss, and why

Each line is one change Stryker made that no test noticed, with the reason it stays untested.

## Counts

Both counts are on the same seven files (as of commit bb77491e), 1,349 changes, including changes no test reaches.

- Before: 424 missed.
- After: 172 missed. The last run found 173; an assert added after it (a row with no notes) catches one more, checked by
  applying the change by hand.

## Not proven

- The last full run was taken before `lib/step-amounts.test.mjs` and `lib/recipe-reading/pluralize.test.mjs` were
  renamed to `.ts` and typed.
- "Before" already includes the `lib/scale.test.ts` tests added in #872.
- The reasons below are grouped; they were not each checked by hand.

Run again from the repository root:
`AREA=amounts pnpm mutation-audit --mutate lib/units.ts,lib/word-amount.ts,lib/step-count-words.ts,lib/scaled-recipe.ts,lib/step-amounts.js,lib/ingredient-weights.ts,lib/recipe-reading/pluralize.js`.
It takes about half an hour. `docs/audits/mutation-scale.md` covers `lib/scale.ts`.

## `lib/ingredient-weights.ts` (11)

### "firmly" never stands without "packed", and an empty extra entry names nothing.

- 63:80 `[]` to `["Stryker was here"]`
- 65:28 `'firmly'` to `""`

### Spacing inside names and "(2 sticks)": the same words are found.

- 73:81 `/[^\p{L}\p{N}]+/u` to `/[^\p{L}\p{N}]/u`
- 79:16 `/\(\s*[\d½¼¾\s./]+sticks?\s*\)/gi` to `/\(\S*[\d½¼¾\s./]+sticks?\s*\)/gi`
- 79:16 `/\(\s*[\d½¼¾\s./]+sticks?\s*\)/gi` to `/\(\s*[\d½¼¾\s./]+sticks?\S*\)/gi`
- 83:51 `' '` to `""`

### One step past the last word, where the name is empty and matches nothing.

- 87:23 `first < said.length` to `first <= said.length`
- 90:33 `end > first` to `end >= first`

### Exactly 50 g or 5 g rounds to itself either way.

- 102:36 `grams >= 50` to `grams > 50`
- 102:78 `grams >= 5` to `grams > 5`

### A range whose two ends round to the same grams: no recipe writes one that narrow.

- 109:27 `high !== low` to `true`

## `lib/recipe-reading/pluralize.js` (2)

### No ingredient has "knife" inside its name, and names are written with single spaces.

- 10:4 `/(kni)fe$/i` to `/(kni)fe/i`
- 20:60 `/\s+/` to `/\s/`

## `lib/scaled-recipe.ts` (47)

### The default "as written": every screen passes the system, and both paths print the same words.

- 32:76 `'written'` to `""`
- 55:7 `factor === 1 && system === 'written'` to `false`
- 55:34 `'written'` to `""`
- 87:80 `'written'` to `""`
- 87:102 `false` to `true`
- 91:7 `factor === 1 && system === 'written'` to `false`
- 91:34 `'written'` to `""`
- 116:95 `'written'` to `""`
- 123:24 `system === 'written'` to `false`
- 123:35 `'written'` to `""`
- 123:48 `!content.reading && scaledLines(content.ingredients, 1, syst` to `!content.reading || scaledLines(content.ingredients, 1, syst`
- 123:68 `scaledLines(content.ingredients, 1, system) === scaledLines(` to `true`

### A weight is only read from a cup or spoon line, so a reading with another unit there is a misread; the 1% edge is no real number.

- 44:20 `measure?.kind === 'volume'` to `true`
- 44:20 `measure?.kind` to `measure.kind`
- 44:71 `Math.abs(ml - quantity * measure.size) < ml / 100` to `Math.abs(ml - quantity * measure.size) <= ml / 100`

### Fallbacks for absent notes or lines, and package notes that are left unchanged by either branch.

- 59:38 `''` to `"Stryker was here!"`
- 70:33 `range || CONTAINER.test(unit ?? '')` to `false`
- 70:33 `range || CONTAINER.test(unit ?? '')` to `range && CONTAINER.test(unit ?? '')`
- 70:57 `unit ?? ''` to `unit && ''`
- 70:65 `''` to `"Stryker was here!"`
- 75:55 `''` to `"Stryker was here!"`

### A heading row in a step: steps never use a heading.

- 61:9 `row.heading` to `false`

### Only decides which absurdly large amount is left unscaled, or keeps notes that have no size to convert.

- 63:55 `quantity * share * factor` to `quantity * share / factor`
- 63:55 `quantity * share` to `quantity / share`
- 63:107 `row.notes && sized(row.notes, unit)` to `row.notes || sized(row.notes, unit)`

### Would differ only for a note that both restates the amount in another measure and gives a range.

- 67:17 `said.quantity === quantity && said.unit === unit` to `true`
- 67:17 `said.quantity === quantity && said.unit === unit` to `said.quantity === quantity || said.unit === unit`
- 67:17 `said.quantity === quantity` to `true`
- 67:47 `said.unit === unit` to `true`
- 72:9 `factor === 1 && own && !range && !converts(quantity * share,` to `false`
- 72:32 `!range` to `range`
- 72:52 `quantity * share` to `quantity / share`

### A linked (built-in) amount at its own size that does not convert: saying it again prints the same words.

- 99:9 `tooBig(value * share * factor) || factor === 1 && !converts(` to `false`
- 99:9 `tooBig(value * share * factor) || factor === 1 && !converts(` to `tooBig(value * share * factor) && factor === 1 && !converts(`
- 99:16 `value * share * factor` to `value * share / factor`
- 99:16 `value * share` to `value / share`
- 99:43 `factor === 1 && !converts(value * share, unit, system)` to `false`
- 99:69 `value * share` to `value / share`

### The unit pattern for estimates: built-in recipes spell cups and spoons in one of the tried ways.

- 101:55 `size?.kind === 'volume'` to `true`
- 101:55 `size?.kind` to `size.kind`
- 101:82 `/^(?:cups?|tablespoons?|teaspoons?|tbsp|tsp)$/i` to `/(?:cups?|tablespoons?|teaspoons?|tbsp|tsp)$/i`
- 101:82 `/^(?:cups?|tablespoons?|teaspoons?|tbsp|tsp)$/i` to `/^(?:cups?|tablespoons?|teaspoons?|tbsp|tsp)/i`
- 102:54 `value * share` to `value / share`

### Matching a placed amount back to its row: the name alone already picks the same row.

- 130:9 `!piece.amount` to `false`
- 131:16 `matched.find(item => item.key === piece.key && item.amount =` to `matched.find(item => item.key === piece.key && item.amount =`
- 131:63 `item.amount === piece.amount` to `true`
- 132:32 `scaledRows.find(row => row.ingredientId === id)?.amount` to `scaledRows.find(row => row.ingredientId === id).amount`

## `lib/step-amounts.js` (86)

### Spellings of units and "reserve" notes, or double spaces, that the tried lines do not tell apart.

- 13:91 `'i'` to `""`
- 17:14 `/^\s+(?:juice|zest|peel|rind|leaves|powder|paste|wedges|slic` to `/^\s(?:juice|zest|peel|rind|leaves|powder|paste|wedges|slice`

### "Juice of 1 lemon" lines: differs only for extra words before "juice" or for double spaces.

- 20:16 `/^((?:zest|juice)(?:\s+and\s+(?:zest|juice))?)\s+of\s+(.+)$/` to `/((?:zest|juice)(?:\s+and\s+(?:zest|juice))?)\s+of\s+(.+)$/i`
- 20:16 `/^((?:zest|juice)(?:\s+and\s+(?:zest|juice))?)\s+of\s+(.+)$/` to `/^((?:zest|juice)(?:\s+and\s+(?:zest|juice))?)\s+of\s+(.+)/i`
- 20:16 `/^((?:zest|juice)(?:\s+and\s+(?:zest|juice))?)\s+of\s+(.+)$/` to `/^((?:zest|juice)(?:\sand\s+(?:zest|juice))?)\s+of\s+(.+)$/i`
- 20:16 `/^((?:zest|juice)(?:\s+and\s+(?:zest|juice))?)\s+of\s+(.+)$/` to `/^((?:zest|juice)(?:\s+and\s(?:zest|juice))?)\s+of\s+(.+)$/i`
- 20:16 `/^((?:zest|juice)(?:\s+and\s+(?:zest|juice))?)\s+of\s+(.+)$/` to `/^((?:zest|juice)(?:\s+and\s+(?:zest|juice))?)\sof\s+(.+)$/i`
- 20:16 `/^((?:zest|juice)(?:\s+and\s+(?:zest|juice))?)\s+of\s+(.+)$/` to `/^((?:zest|juice)(?:\s+and\s+(?:zest|juice))?)\s+of\s(.+)$/i`

### Comparing words: both sides are changed the same way, so the match is the same.

- 26:27 `word.toLowerCase()` to `word.toUpperCase()`
- 26:63 `''` to `"Stryker was here!"`
- 28:178 `'i'` to `""`
- 34:39 `[]` to `["Stryker was here"]`

### Spacing and hyphen edges of the "different ingredient" words.

- 30:19 `/(?<![\p{L}-])(?:brown|white|golden|olive|vegetable|sesame|c` to `/(?<![\p{L}-])(?:brown|white|golden|olive|vegetable|sesame|c`
- 30:19 `/(?<![\p{L}-])(?:brown|white|golden|olive|vegetable|sesame|c` to `/(?<![\p{L}-])(?:brown|white|golden|olive|vegetable|sesame|c`
- 30:19 `/(?<![\p{L}-])(?:brown|white|golden|olive|vegetable|sesame|c` to `/(?<![\p{L}-])(?:brown|white|golden|olive|vegetable|sesame|c`

### Telling "berry" from "berries" when two ingredients share a word: it needs two such lines in one recipe.

- 38:53 `/ies$/` to `/ies/`
- 38:74 `/(?<=[^s])s$/` to `/(?<=[^s])s/`
- 38:74 `/(?<=[^s])s$/` to `/(?<![^s])s$/`
- 38:74 `/(?<=[^s])s$/` to `/(?<=[s])s$/`
- 38:89 `''` to `"Stryker was here!"`

### Tidying a copied line (double spaces, stray asterisks, empty names): the same name and amount are read.

- 43:85 `' '` to `""`
- 43:98 `/\*+/g` to `/\*/g`
- 43:118 `/\s{2,}/g` to `/\s/g`
- 48:18 `inner[2].split(/,|\(/)[0].trim()` to `inner[2].split(/,|\(/)[0]`
- 48:57 `/\s+/` to `/\s/`
- 49:9 `!noun` to `false`
- 51:58 `' '` to `""`
- 57:7 `!clean` to `false`
- 58:27 `','` to `""`
- 58:47 `''` to `"Stryker was here!"`
- 60:19 `/^an?\s/i` to `/an?\s/i`
- 61:29 `/\s+/` to `/\s/`

### A food word inside a longer one, or the singular of a nut as an ingredient line: rarely how a line is written.

- 65:15 `/^(?:extract|essence|powder|paste|flakes|chips|chunks|morsel` to `/(?:extract|essence|powder|paste|flakes|chips|chunks|morsels`
- 65:15 `/^(?:extract|essence|powder|paste|flakes|chips|chunks|morsel` to `/^(?:extract|essence|powder|paste|flakes|chips|chunks|morsel`
- 66:14 `/^(?:almonds?|walnuts?|pecans?|hazelnuts?|cashews?|pistachio` to `/^(?:almonds|walnuts?|pecans?|hazelnuts?|cashews?|pistachios`
- 66:14 `/^(?:almonds?|walnuts?|pecans?|hazelnuts?|cashews?|pistachio` to `/^(?:almonds?|walnuts|pecans?|hazelnuts?|cashews?|pistachios`
- 66:14 `/^(?:almonds?|walnuts?|pecans?|hazelnuts?|cashews?|pistachio` to `/^(?:almonds?|walnuts?|pecans|hazelnuts?|cashews?|pistachios`
- 66:14 `/^(?:almonds?|walnuts?|pecans?|hazelnuts?|cashews?|pistachio` to `/^(?:almonds?|walnuts?|pecans?|hazelnuts|cashews?|pistachios`
- 66:14 `/^(?:almonds?|walnuts?|pecans?|hazelnuts?|cashews?|pistachio` to `/^(?:almonds?|walnuts?|pecans?|hazelnuts?|cashews|pistachios`
- 66:14 `/^(?:almonds?|walnuts?|pecans?|hazelnuts?|cashews?|pistachio` to `/^(?:almonds?|walnuts?|pecans?|hazelnuts?|cashews?|pistachio`
- 66:14 `/^(?:almonds?|walnuts?|pecans?|hazelnuts?|cashews?|pistachio` to `/^(?:almonds?|walnuts?|pecans?|hazelnuts?|cashews?|pistachio`
- 66:14 `/^(?:almonds?|walnuts?|pecans?|hazelnuts?|cashews?|pistachio` to `/^(?:almonds?|walnuts?|pecans?|hazelnuts?|cashews?|pistachio`
- 66:14 `/^(?:almonds?|walnuts?|pecans?|hazelnuts?|cashews?|pistachio` to `/^(?:almonds?|walnuts?|pecans?|hazelnuts?|cashews?|pistachio`

### Variants of "a number just before the name": the usual ways of writing one behave the same.

- 71:22 `/[\d¼½¾⅓⅔⅛⅜⅝⅞]\s*(?:[a-z.]+\s+)?(?:of\s+)?(?:the\s+)?(?:\w+\` to `/[\d¼½¾⅓⅔⅛⅜⅝⅞]\s(?:[a-z.]+\s+)?(?:of\s+)?(?:the\s+)?(?:\w+\s`
- 71:22 `/[\d¼½¾⅓⅔⅛⅜⅝⅞]\s*(?:[a-z.]+\s+)?(?:of\s+)?(?:the\s+)?(?:\w+\` to `/[\d¼½¾⅓⅔⅛⅜⅝⅞]\s*(?:[a-z.]\s+)?(?:of\s+)?(?:the\s+)?(?:\w+\s`
- 71:22 `/[\d¼½¾⅓⅔⅛⅜⅝⅞]\s*(?:[a-z.]+\s+)?(?:of\s+)?(?:the\s+)?(?:\w+\` to `/[\d¼½¾⅓⅔⅛⅜⅝⅞]\s*(?:[^a-z.]+\s+)?(?:of\s+)?(?:the\s+)?(?:\w+`
- 71:22 `/[\d¼½¾⅓⅔⅛⅜⅝⅞]\s*(?:[a-z.]+\s+)?(?:of\s+)?(?:the\s+)?(?:\w+\` to `/[\d¼½¾⅓⅔⅛⅜⅝⅞]\s*(?:[a-z.]+\s)?(?:of\s+)?(?:the\s+)?(?:\w+\s`
- 71:22 `/[\d¼½¾⅓⅔⅛⅜⅝⅞]\s*(?:[a-z.]+\s+)?(?:of\s+)?(?:the\s+)?(?:\w+\` to `/[\d¼½¾⅓⅔⅛⅜⅝⅞]\s*(?:[a-z.]+\S+)?(?:of\s+)?(?:the\s+)?(?:\w+\`
- 71:22 `/[\d¼½¾⅓⅔⅛⅜⅝⅞]\s*(?:[a-z.]+\s+)?(?:of\s+)?(?:the\s+)?(?:\w+\` to `/[\d¼½¾⅓⅔⅛⅜⅝⅞]\s*(?:[a-z.]+\s+)?(?:of\s)?(?:the\s+)?(?:\w+\s`
- 71:22 `/[\d¼½¾⅓⅔⅛⅜⅝⅞]\s*(?:[a-z.]+\s+)?(?:of\s+)?(?:the\s+)?(?:\w+\` to `/[\d¼½¾⅓⅔⅛⅜⅝⅞]\s*(?:[a-z.]+\s+)?(?:of\S+)?(?:the\s+)?(?:\w+\`
- 71:22 `/[\d¼½¾⅓⅔⅛⅜⅝⅞]\s*(?:[a-z.]+\s+)?(?:of\s+)?(?:the\s+)?(?:\w+\` to `/[\d¼½¾⅓⅔⅛⅜⅝⅞]\s*(?:[a-z.]+\s+)?(?:of\s+)?(?:the\s)?(?:\w+\s`
- 71:22 `/[\d¼½¾⅓⅔⅛⅜⅝⅞]\s*(?:[a-z.]+\s+)?(?:of\s+)?(?:the\s+)?(?:\w+\` to `/[\d¼½¾⅓⅔⅛⅜⅝⅞]\s*(?:[a-z.]+\s+)?(?:of\s+)?(?:the\S+)?(?:\w+\`
- 71:22 `/[\d¼½¾⅓⅔⅛⅜⅝⅞]\s*(?:[a-z.]+\s+)?(?:of\s+)?(?:the\s+)?(?:\w+\` to `/[\d¼½¾⅓⅔⅛⅜⅝⅞]\s*(?:[a-z.]+\s+)?(?:of\s+)?(?:the\s+)?(?:\w\s`
- 71:22 `/[\d¼½¾⅓⅔⅛⅜⅝⅞]\s*(?:[a-z.]+\s+)?(?:of\s+)?(?:the\s+)?(?:\w+\` to `/[\d¼½¾⅓⅔⅛⅜⅝⅞]\s*(?:[a-z.]+\s+)?(?:of\s+)?(?:the\s+)?(?:\W+\`
- 71:22 `/[\d¼½¾⅓⅔⅛⅜⅝⅞]\s*(?:[a-z.]+\s+)?(?:of\s+)?(?:the\s+)?(?:\w+\` to `/[\d¼½¾⅓⅔⅛⅜⅝⅞]\s*(?:[a-z.]+\s+)?(?:of\s+)?(?:the\s+)?(?:\w+\`
- 71:22 `/[\d¼½¾⅓⅔⅛⅜⅝⅞]\s*(?:[a-z.]+\s+)?(?:of\s+)?(?:the\s+)?(?:\w+\` to `/[\d¼½¾⅓⅔⅛⅜⅝⅞]\s*(?:[a-z.]+\s+)?(?:of\s+)?(?:the\s+)?(?:\w+\`
- 72:22 `/[.!?;]\s+(?=\p{Lu})/u` to `/[.!?;]\s(?=\p{Lu})/u`
- 73:22 `/\bthe\s+[\w-]+\s+$/i` to `/\bthe\s[\w-]+\s+$/i`
- 73:22 `/\bthe\s+[\w-]+\s+$/i` to `/\bthe\s+[\w-]+\s$/i`

### Shorter names a step could use: keys under three letters are dropped anyway, and single-word names have no shorter form.

- 80:28 `/\s+/` to `/\s/`
- 82:55 `words[from].length >= 3 || from < words.length - 1` to `true`
- 82:82 `from < words.length - 1` to `false`
- 82:82 `from < words.length - 1` to `from <= words.length - 1`
- 82:82 `from < words.length - 1` to `from >= words.length - 1`
- 82:89 `words.length - 1` to `words.length + 1`
- 83:66 `words[words.length - 2].length >= 3` to `true`
- 85:7 `words.length > 1` to `true`
- 85:7 `words.length > 1` to `words.length >= 1`
- 85:27 `/^vanilla$/i` to `/vanilla$/i`
- 85:27 `/^vanilla$/i` to `/^vanilla/i`
- 85:61 `/^vanilla$/i` to `/vanilla$/i`
- 85:61 `/^vanilla$/i` to `/^vanilla/i`
- 85:86 `''` to `"Stryker was here!"`

### Names under three letters, names with symbols and empty lists that no ingredient has.

- 104:20 `key === item.name` to `false`
- 104:42 `key.length >= 3` to `true`
- 110:20 `[]` to `["Stryker was here"]`
- 112:48 `/\s+/` to `/\s/`
- 112:97 `'\\$&'` to `""`
- 118:80 `words?.has` to `words.has`

### Two mentions that touch, double spaces before a bracket, and an empty last piece that shows nothing.

- 121:30 `lead.index < t.end` to `lead.index <= t.end`
- 121:52 `end > t.cut` to `end >= t.cut`
- 124:12 `/^\s*\(/` to `/^\s\(/`
- 141:7 `at < instruction.length` to `true`
- 141:7 `at < instruction.length` to `at <= instruction.length`

### Names from a reading are already trimmed, and an extra empty entry matches no ingredient.

- 147:52 `row.name.trim()` to `row.name`
- 153:25 `pieces.filter(piece => piece.key)` to `pieces`

## `lib/step-count-words.ts` (12)

### One space or several after the counted word: steps are written with one.

- 15:19 `/^(?:\s*$|\s*[,.;:!?()—–]|\s+(?:and|or|but|to|into|in|on|ont` to `/^(?:\s$|\s*[,.;:!?()—–]|\s+(?:and|or|but|to|into|in|on|onto`
- 15:19 `/^(?:\s*$|\s*[,.;:!?()—–]|\s+(?:and|or|but|to|into|in|on|ont` to `/^(?:\s*$|\s*[,.;:!?()—–]|\s(?:and|or|but|to|into|in|on|onto`
- 15:19 `/^(?:\s*$|\s*[,.;:!?()—–]|\s+(?:and|or|but|to|into|in|on|ont` to `/^(?:\s*$|\s*[,.;:!?()—–]|\s+(?:and|or|but|to|into|in|on|ont`
- 15:19 `/^(?:\s*$|\s*[,.;:!?()—–]|\s+(?:and|or|but|to|into|in|on|ont` to `/^(?:\s*$|\s*[,.;:!?()—–]|\s+(?:and|or|but|to|into|in|on|ont`

### A word that only contains "halves" or "pies" in its middle: no ingredient name does.

- 19:40 `/(lea|loa|hal)ves$/i` to `/(lea|loa|hal)ves/i`
- 19:71 `/(cook|browni|pi|chill|veggi)es$/i` to `/(cook|browni|pi|chill|veggi)es/i`

### Guards for a piece or name that the step reader never produces, or double spaces in a name.

- 33:9 `piece.text === undefined` to `false`
- 36:36 `/\s+/` to `/\s/`
- 36:91 `'\\$&'` to `""`
- 38:9 `!found` to `false`
- 41:18 `/[\p{L}]+$/u.exec(found[0])?.[0]` to `/[\p{L}]+$/u.exec(found[0])[0]`
- 42:9 `!word` to `false`

## `lib/units.ts` (12)

### Trimming and repeated spaces inside a unit word: the line reader hands over one clean word.

- 35:13 `(word ?? '').toLowerCase().replaceAll('.', '').replace(/\s+/` to `(word ?? '').toLowerCase().replaceAll('.', '').replace(/\s+/`
- 35:22 `''` to `"Stryker was here!"`
- 35:68 `/\s+/g` to `/\s/g`

### A range whose two ends are equal, or an empty list that is filtered out: nothing a step says.

- 53:17 `degrees[0] > degrees[1]` to `degrees[0] >= degrees[1]`
- 54:74 `[]` to `["Stryker was here"]`

### The "100c is cups" guard: the pattern already asks three digits or a degree sign, so it changes nothing shown.

- 58:20 `letter === 'C' && !degreeSign && !/celsius/i.test(said) && d` to `false`
- 58:20 `letter === 'C'` to `true`
- 58:20 `letter === 'C'` to `letter !== 'C'`
- 58:31 `'C'` to `""`
- 58:79 `degrees[0] < 100` to `degrees[0] <= 100`
- 59:21 `said.trim()` to `said`

### Sentences split on one space or several give the same notes for steps as written.

- 72:28 `/\n|(?<=[.!?;])\s+/` to `/\n|(?<=[.!?;])\s/`

## `lib/word-amount.ts` (2)

### The words are already lower case, and the stand-in for missing notes matches no amount, as an empty note does.

- 8:54 `'i'` to `""`
- 12:44 `''` to `"Stryker was here!"`
