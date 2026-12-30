# Mutation audit (JUL-515): what `lib/scale.ts` still misses, and why

Each line is one change Stryker made that no test noticed, with the reason it stays untested.

## Counts

Both counts are on the same `lib/scale.ts` (as of commit 45337b1a), 1,693 changes, including changes no test reaches.

- Before: 419 missed, with `lib/scale.test.ts` as it was before the audit (commit 047174e6, 32 tests), run through
  `pnpm mutation-audit`.
- After: 206 missed (49 tests). The audit run found 209, and three asserts added after it catch three of those, each
  checked by applying the change by hand.

## Not proven

- The 209 came from StrykerJS installed as a dev dependency. A full run of today's tests through `pnpm dlx` stopped at
  94%, because another builder's test suite started. A small run through `pnpm dlx` over the lines of the three added
  asserts passed, and caught all 28 changes there.

Run again from the repository root: `AREA=amounts pnpm mutation-audit --mutate lib/scale.ts`. It takes about half an hour,
so run it only when the server has memory to spare. StrykerJS is fetched by `pnpm dlx`; `scripts/stryker.config.ts`
names the areas.

## Spellings and short forms: the change only matters for a spelling no saved amount has, or gives the same word.

- 43:15 `/^(?:tsps?|tbsps?|tbs|tbls|tbl|c|pts?|qt|oz|lbs?)$/i` to `/(?:tsps?|tbsps?|tbs|tbls|tbl|c|pts?|qt|oz|lbs?)$/i`
- 43:15 `/^(?:tsps?|tbsps?|tbs|tbls|tbl|c|pts?|qt|oz|lbs?)$/i` to `/^(?:tsps?|tbsps?|tbs|tbls|tbl|c|pts|qt|oz|lbs?)$/i`

## Rounding tolerances and the empty amount: the two differ only at an exact floating-point edge or for a written zero.

- 56:7 `number === 0` to `false`
- 57:28 `number + EPSILON` to `number - EPSILON`
- 60:33 `Math.abs(part - rest) <= Math.abs(best - rest) + EPSILON` to `Math.abs(part - rest) < Math.abs(best - rest) + EPSILON`
- 64:40 `Math.abs(number * 2 - Math.round(number * 2)) < 1e-6` to `Math.abs(number * 2 - Math.round(number * 2)) <= 1e-6`
- 64:96 `number > EPSILON` to `true`
- 64:96 `number > EPSILON` to `number >= EPSILON`
- 67:62 `Math.abs(number - Math.floor(number + EPSILON) - part) < 1e-` to `Math.abs(number - Math.floor(number + EPSILON) - part) <= 1e`
- 67:91 `number + EPSILON` to `number - EPSILON`

## Number wording: whole numbers print the same either way; the edge is exactly one plus a rounding tolerance.

- 77:17 `number - Math.floor(number + EPSILON) < 1e-6` to `false`
- 77:17 `number - Math.floor(number + EPSILON) < 1e-6` to `number - Math.floor(number + EPSILON) <= 1e-6`
- 77:17 `number - Math.floor(number + EPSILON)` to `number + Math.floor(number + EPSILON)`
- 77:37 `number + EPSILON` to `number - EPSILON`
- 82:60 `value > 1 + EPSILON` to `value >= 1 + EPSILON`

## Choosing the measure: the other candidates are never nearer, or list order already gives the same answer.

- 95:7 `total < 3 - 1 / 16` to `total <= 3 - 1 / 16`
- 102:22 `near48 + 1` to `near48 - 1`
- 102:42 `near48 - 1` to `near48 + 1`
- 103:22 `value >= 1 / 4 - EPSILON` to `value > 1 / 4 - EPSILON`
- 114:29 `(total / 3) * 2 + EPSILON` to `total / 3 * 2 - EPSILON`
- 115:24 `total < 48` to `total <= 48`
- 115:37 `[halves + 0.5, halves, halves - 0.5].filter(value => value >` to `[halves + 0.5, halves, halves - 0.5]`
- 115:60 `halves - 0.5` to `halves + 0.5`
- 115:90 `value >= 1` to `true`
- 121:38 `off(one) <= least` to `off(one) < least`
- 122:14 `Math.max(...closest.map(one => one.teaspoons))` to `Math.min(...closest.map(one => one.teaspoons))`
- 123:30 `one.teaspoons > up - EPSILON` to `true`
- 123:30 `one.teaspoons > up - EPSILON` to `one.teaspoons >= up - EPSILON`

## Amounts of 10,000 and more: nothing anyone cooks with.

- 141:7 `value >= 10_000` to `false`
- 141:7 `value >= 10_000` to `value > 10_000`

## Trailing dot, empty unit, a zero, or under one ounce in grams: no recipe amount differs.

- 149:77 `/\.$/` to `/\./`
- 168:27 `value === 0` to `false`
- 169:18 `/^(?:gram|kilogram|millilit|lit)/i` to `/(?:gram|kilogram|millilit|lit)/i`
- 171:10 `base < SMALLEST_IMPERIAL_G` to `base <= SMALLEST_IMPERIAL_G`
- 175:111 `''` to `"Stryker was here!"`
- 184:74 `/\.$/` to `/\./`

## Pattern edges (spacing, a second digit, unit order) that real lines do not hit.

- 195:108 `[...MEASURES.keys()].sort((a, b) => b.length - a.length)` to `[...MEASURES.keys()]`
- 195:134 `(a, b) => b.length - a.length` to `() => undefined`
- 195:144 `b.length - a.length` to `b.length + a.length`
- 200:14 `/^\s*(?:-\s*\p{L}|x\s*\d+(?![\d.]|\s*(?:g|kg|ml|l|oz|lb)\b)|` to `/^\s*(?:-\S*\p{L}|x\s*\d+(?![\d.]|\s*(?:g|kg|ml|l|oz|lb)\b)|`
- 204:22 `/(?<![\d/.,])(\d+)\s+and\s+(?=(?:\d{1,2}\/\d{1,2}|[½¼¾⅓⅔⅛⅜⅝⅞` to `/(?<![\d/.,])(\d+)\s+and\s+(?=(?:\d\/\d{1,2}|[½¼¾⅓⅔⅛⅜⅝⅞⅙⅚⅕⅖⅗`
- 211:12 `/(?<![\d/.])(\d+)-(?=[1-7]\/[2-8](?!\d))/g` to `/(?<![\D/.])(\d+)-(?=[1-7]\/[2-8](?!\d))/g`
- 213:12 `/(?<![\d.,])(\d+),(\d{1,2})(?![,.]?\d)/g` to `/(?<![^\d.,])(\d+),(\d{1,2})(?![,.]?\d)/g`
- 213:12 `/(?<![\d.,])(\d+),(\d{1,2})(?![,.]?\d)/g` to `/(?<![\D.,])(\d+),(\d{1,2})(?![,.]?\d)/g`
- 213:12 `/(?<![\d.,])(\d+),(\d{1,2})(?![,.]?\d)/g` to `/(?<![\d.,])(\d+),(\d{1,2})(?![^,.]?\d)/g`

## The size limit and spacing inside one number: the same number is read.

- 218:44 `value <= LIMIT` to `value < LIMIT`
- 223:10 `words.replaceAll(',', '').replace(/([½¼¾⅓⅔⅛⅜⅝⅞⅙⅚⅕⅖⅗⅘])/, ' $` to `words.replaceAll(',', '').replace(/([½¼¾⅓⅔⅛⅜⅝⅞⅙⅚⅕⅖⅗⅘])/, ' $`
- 223:87 `/\s+/` to `/\s/`

## Ranges too large to cook with.

- 233:7 `numbers.some(number => tooBig(number * factor))` to `false`
- 233:7 `numbers.some(number => tooBig(number * factor))` to `numbers.every(number => tooBig(number * factor))`
- 233:20 `number => tooBig(number * factor)` to `() => undefined`
- 233:37 `number * factor` to `number / factor`
- 242:113 `''` to `"Stryker was here!"`

## Numbers too large to cook with; a single part is already handled before this.

- 258:15 `parts.length > 1` to `true`
- 258:15 `parts.length > 1` to `parts.length >= 1`
- 258:80 `number * factor` to `number / factor`

## A recipe that says "degree" or "preheat" in a cup line: written only in contrived lines.

- 270:14 `/°|\b(?:degrees?|temperature|oven|proof(?:ing)?|(?:pre)?heat` to `/°|\b(?:degrees|temperature|oven|proof(?:ing)?|(?:pre)?heat(`
- 270:14 `/°|\b(?:degrees?|temperature|oven|proof(?:ing)?|(?:pre)?heat` to `/°|\b(?:degrees?|temperature|oven|proof(?:ing)?|(?:pre)?heat`

## Both spellings give the same plural or singular for kitchen words.

- 277:27 `word.toLowerCase()` to `word.toUpperCase()`
- 278:7 `piece` to `false`
- 279:34 `/ies$/` to `/ies/`
- 279:61 `/es$/` to `/es/`
- 281:10 `quantity > 1` to `true`
- 281:10 `quantity > 1` to `quantity >= 1`

## Splitting a counted line into size, name and preparation: differs only for spacing or nouns no recipe counts.

- 286:15 `/^((?:\s*\([^)]*\))?\s*(?:\d+-\p{L}+\s+)*)([^,(;]*)([\s\S]*)` to `/((?:\s*\([^)]*\))?\s*(?:\d+-\p{L}+\s+)*)([^,(;]*)([\s\S]*)$`
- 286:15 `/^((?:\s*\([^)]*\))?\s*(?:\d+-\p{L}+\s+)*)([^,(;]*)([\s\S]*)` to `/^((?:\s*\([^)]*\))?\s*(?:\d+-\p{L}+\s+)*)([^,(;]*)([\s\S]*)`
- 286:15 `/^((?:\s*\([^)]*\))?\s*(?:\d+-\p{L}+\s+)*)([^,(;]*)([\s\S]*)` to `/^((?:\s\([^)]*\))?\s*(?:\d+-\p{L}+\s+)*)([^,(;]*)([\s\S]*)$`
- 286:15 `/^((?:\s*\([^)]*\))?\s*(?:\d+-\p{L}+\s+)*)([^,(;]*)([\s\S]*)` to `/^((?:\s*\([^)]*\))?\s(?:\d+-\p{L}+\s+)*)([^,(;]*)([\s\S]*)$`
- 286:15 `/^((?:\s*\([^)]*\))?\s*(?:\d+-\p{L}+\s+)*)([^,(;]*)([\s\S]*)` to `/^((?:\s*\([^)]*\))?\S*(?:\d+-\p{L}+\s+)*)([^,(;]*)([\s\S]*)`
- 286:15 `/^((?:\s*\([^)]*\))?\s*(?:\d+-\p{L}+\s+)*)([^,(;]*)([\s\S]*)` to `/^((?:\s*\([^)]*\))?\s*(?:\d-\p{L}+\s+)*)([^,(;]*)([\s\S]*)$`
- 286:15 `/^((?:\s*\([^)]*\))?\s*(?:\d+-\p{L}+\s+)*)([^,(;]*)([\s\S]*)` to `/^((?:\s*\([^)]*\))?\s*(?:\D+-\p{L}+\s+)*)([^,(;]*)([\s\S]*)`
- 286:15 `/^((?:\s*\([^)]*\))?\s*(?:\d+-\p{L}+\s+)*)([^,(;]*)([\s\S]*)` to `/^((?:\s*\([^)]*\))?\s*(?:\d+-\p{L}\s+)*)([^,(;]*)([\s\S]*)$`
- 286:15 `/^((?:\s*\([^)]*\))?\s*(?:\d+-\p{L}+\s+)*)([^,(;]*)([\s\S]*)` to `/^((?:\s*\([^)]*\))?\s*(?:\d+-\P{L}+\s+)*)([^,(;]*)([\s\S]*)`
- 286:15 `/^((?:\s*\([^)]*\))?\s*(?:\d+-\p{L}+\s+)*)([^,(;]*)([\s\S]*)` to `/^((?:\s*\([^)]*\))?\s*(?:\d+-\p{L}+\s)*)([^,(;]*)([\s\S]*)$`
- 286:15 `/^((?:\s*\([^)]*\))?\s*(?:\d+-\p{L}+\s+)*)([^,(;]*)([\s\S]*)` to `/^((?:\s*\([^)]*\))?\s*(?:\d+-\p{L}+\S+)*)([^,(;]*)([\s\S]*)`
- 290:21 `/^(?:\p{L}+ly|(?!(?:seed|bread)$)[\p{L}-]+ed|beaten|frozen|t` to `/(?:\p{L}+ly|(?!(?:seed|bread)$)[\p{L}-]+ed|beaten|frozen|th`
- 290:21 `/^(?:\p{L}+ly|(?!(?:seed|bread)$)[\p{L}-]+ed|beaten|frozen|t` to `/^(?:\p{L}+ly|(?!(?:seed|bread)$)[\p{L}-]+ed|beaten|frozen|t`
- 290:21 `/^(?:\p{L}+ly|(?!(?:seed|bread)$)[\p{L}-]+ed|beaten|frozen|t` to `/^(?:\p{L}+ly|(?!(?:seed|bread))[\p{L}-]+ed|beaten|frozen|th`
- 295:28 `/(\s+)/` to `/(\s)/`
- 295:28 `/(\s+)/` to `/(\S+)/`
- 297:7 `!filled.length` to `false`
- 300:10 `named.length > 1` to `true`
- 300:10 `named.length > 1` to `named.length >= 1`

## A repeated amount at the recipe's own size, or a container word that only the unit list reaches: the same words are shown.

- 314:26 `/^(?:cans?|tins?|packages?|packets?|jars?|bottles?)$/i` to `/(?:cans?|tins?|packages?|packets?|jars?|bottles?)$/i`
- 314:26 `/^(?:cans?|tins?|packages?|packets?|jars?|bottles?)$/i` to `/^(?:cans?|tins?|packages?|packets?|jars?|bottles?)/i`
- 320:16 `factor === 1 && !converts(numberOf(low), unit, system)` to `false`
- 320:32 `!converts(numberOf(low), unit, system)` to `converts(numberOf(low), unit, system)`
- 322:10 `same === null` to `false`

## One bracket pattern covers for the other, or "written" returns the words unchanged either way.

- 345:69 `'iu'` to `""`
- 345:104 `'iu'` to `""`
- 368:7 `system === 'written'` to `false`
- 368:18 `'written'` to `""`

## Note rewriting guards: the text comes out the same; a semicolon with no space is not how notes are written.

- 380:43 `factor === 1 && system === 'written'` to `false`
- 380:70 `'written'` to `""`
- 384:60 `system === 'written'` to `false`
- 384:71 `'written'` to `""`
- 388:22 `/(;\s*|,\s+)/` to `/(;\s|,\s+)/`
- 388:22 `/(;\s*|,\s+)/` to `/(;\S*|,\s+)/`
- 388:22 `/(;\s*|,\s+)/` to `/(;\s*|,\s)/`
- 392:9 `factor === 1 && !converts(numberOf(low), of, system)` to `false`
- 394:12 `same === null` to `false`

## A note's restated amount: fields nobody reads, spacing, or a note with nothing else to clean.

- 399:32 `unitOf(one.unit)?.kind === 'weight'` to `true`
- 399:32 `unitOf(one.unit)?.kind` to `unitOf(one.unit).kind`
- 400:33 `unitOf(one.unit)?.kind` to `unitOf(one.unit).kind`
- 400:72 `unitOf(one.unit)!.size !== TEASPOON_ML` to `true`
- 401:56 `system === 'metric'` to `true`
- 401:126 `[]` to `["Stryker was here"]`
- 411:29 `/(;\s*|,\s+)/` to `/(;\s|,\s+)/`
- 411:29 `/(;\s*|,\s+)/` to `/(;\S*|,\s+)/`
- 411:29 `/(;\s*|,\s+)/` to `/(;\s*|,\s)/`
- 414:19 `index % 2 === 0` to `true`
- 416:39 `' '` to `""`
- 419:7 `!others.length` to `false`
- 420:52 `' '` to `""`
- 423:72 `/([,;]\s*){2,}/g` to `/([,;]\s){2,}/g`
- 424:10 `chosen === lead` to `false`
- 427:22 `/^\s*(?:°|degrees?(?![\p{L}])|[CF](?![\p{L}])|(?:seconds?|se` to `/^\s(?:°|degrees?(?![\p{L}])|[CF](?![\p{L}])|(?:seconds?|sec`
- 427:22 `/^\s*(?:°|degrees?(?![\p{L}])|[CF](?![\p{L}])|(?:seconds?|se` to `/^\s*(?:°|degrees?(?![^\p{L}])|[CF](?![\p{L}])|(?:seconds?|s`
- 427:22 `/^\s*(?:°|degrees?(?![\p{L}])|[CF](?![\p{L}])|(?:seconds?|se` to `/^\s*(?:°|degrees?(?![\P{L}])|[CF](?![\p{L}])|(?:seconds?|se`

## Spacing and decimal forms before the counted word.

- 429:19 `/^(?:\s*\([^)]*\))?\s*(?:\d+(?:\.\d+)?-)?\p{L}/u` to `/^(?:\s\([^)]*\))?\s*(?:\d+(?:\.\d+)?-)?\p{L}/u`
- 429:19 `/^(?:\s*\([^)]*\))?\s*(?:\d+(?:\.\d+)?-)?\p{L}/u` to `/^(?:\s*\([^)]*\))?\s(?:\d+(?:\.\d+)?-)?\p{L}/u`
- 429:19 `/^(?:\s*\([^)]*\))?\s*(?:\d+(?:\.\d+)?-)?\p{L}/u` to `/^(?:\s*\([^)]*\))?\s*(?:\d+(?:\.\d)?-)?\p{L}/u`
- 429:19 `/^(?:\s*\([^)]*\))?\s*(?:\d+(?:\.\d+)?-)?\p{L}/u` to `/^(?:\s*\([^)]*\))?\s*(?:\d+(?:\.\D+)?-)?\p{L}/u`

## The weight estimate: absent units and spacing cannot occur once an amount has been read.

- 446:7 `unit?.kind !== 'volume'` to `false`
- 446:7 `unit?.kind` to `unit.kind`
- 447:15 `total || figures.high` to `false`
- 447:15 `total || figures.high` to `total && figures.high`
- 451:42 `/\s(?:plus|\+)\s+(?=[\d½¼¾⅓⅔⅛⅜⅝⅞])/i` to `/\s(?:plus|\+)\s(?=[\d½¼¾⅓⅔⅛⅜⅝⅞])/i`
- 460:89 `''` to `"Stryker was here!"`

## Numbers too large to cook with.

- 474:46 `[low, high ?? low].some(words => tooBig(numberOf(words) * fa` to `[low, high ?? low].every(words => tooBig(numberOf(words) * f`
- 474:86 `numberOf(words) * factor` to `numberOf(words) / factor`

## Which of two equal figures is picked, sticks beside a weight, or a mixed amount: the shown text is the same.

- 482:70 `more?.length` to `more.length`
- 484:23 `line.slice(lead.length + matched.length - (more?.length ?? 0` to `line`
- 484:34 `lead.length + matched.length - (more?.length ?? 0)` to `lead.length + matched.length + (more?.length ?? 0)`
- 484:66 `more?.length ?? 0` to `more?.length && 0`
- 484:66 `more?.length` to `more.length`
- 500:11 `system === 'metric' && others.some(other => unitOf(other.uni` to `true`
- 500:11 `system === 'metric' && others.some(other => unitOf(other.uni` to `system === 'metric' || others.some(other => unitOf(other.uni`
- 500:11 `system === 'metric'` to `true`
- 500:55 `unitOf(other.unit)?.kind === 'weight'` to `true`
- 500:55 `unitOf(other.unit)?.kind === 'weight'` to `unitOf(other.unit)?.kind !== 'weight'`
- 500:128 `/^sticks?$/i` to `/sticks?$/i`
- 500:128 `/^sticks?$/i` to `/^sticks?/i`
- 500:128 `/^sticks?$/i` to `/^sticks$/i`
- 501:30 `others.every(other => unitOf(other.unit) && !maybeCelsius(ot` to `others.some(other => unitOf(other.unit) && !maybeCelsius(oth`
- 506:15 `system === 'metric'` to `true`
- 512:17 `chosen.low === low && chosen.unit === unit` to `chosen.low === low || chosen.unit === unit`
- 512:17 `chosen.low === low` to `true`
- 512:39 `chosen.unit === unit` to `true`
- 515:38 `chosen.join && chosen.high` to `chosen.join || chosen.high`
- 517:9 `converted === null` to `false`
- 519:19 `figures.length > 1` to `true`
- 519:19 `figures.length > 1` to `figures.length >= 1`
- 519:41 `unitOf(chosen.unit)?.kind` to `unitOf(chosen.unit).kind`
- 523:21 `given || weight` to `true`
- 525:29 `mixed === null` to `false`
- 526:58 `unitOf(one.unit)?.kind` to `unitOf(one.unit).kind`
- 528:78 `[]` to `["Stryker was here"]`
- 533:69 `after.trim()` to `after`

## Parts that are not amounts pass through unchanged either way; the eighth-of-a-cup tolerance edge is no real number.

- 547:47 `/(\s+plus\s+|\s+\+\s+)/i` to `/(\splus\s+|\s+\+\s+)/i`
- 547:47 `/(\s+plus\s+|\s+\+\s+)/i` to `/(\s+plus\s|\s+\+\s+)/i`
- 547:47 `/(\s+plus\s+|\s+\+\s+)/i` to `/(\s+plus\s+|\s\+\s+)/i`
- 547:47 `/(\s+plus\s+|\s+\+\s+)/i` to `/(\s+plus\s+|\s+\+\s)/i`
- 547:103 `index % 2 === 0` to `true`
- 556:7 `factor === 1 && system === 'written'` to `false`
- 556:34 `'written'` to `""`
- 559:63 `[]` to `["Stryker was here"]`
- 565:61 `Math.abs(numberOf(words) * 8 % 2 - 1) < 0.03` to `Math.abs(numberOf(words) * 8 % 2 - 1) <= 0.03`

## "written" and any unknown system are read the same here.

- 574:77 `'written'` to `""`

## Exactly twice the recipe plus a rounding tolerance.

- 602:10 `factor > 2 + EPSILON` to `factor >= 2 + EPSILON`

## A note range: empty fallbacks that change nothing shown, or a quantity exactly 0.01 away.

- 620:114 `'written'` to `""`
- 624:106 `''` to `"Stryker was here!"`
- 624:132 `''` to `"Stryker was here!"`
- 625:16 `Math.abs(numberOf(low) - quantity) > 0.01` to `Math.abs(numberOf(low) - quantity) >= 0.01`
- 626:48 `written || unit` to `written && unit`
- 627:42 `gap || ' '` to `true`
- 627:42 `gap || ' '` to `gap && ' '`
- 627:49 `' '` to `""`
- 627:73 `''` to `"Stryker was here!"`
- 628:57 `/^[\s,;]+/` to `/[\s,;]+/`
- 629:10 `amount === null` to `false`
- 629:45 `amount.trim()` to `amount`

## Capital and spacing variants of pan and time words that give the same notice.

- 636:137 `'iu'` to `""`
- 640:189 `'iu'` to `""`
- 642:20 `/(?:\d|\ban?\b|half an)\s*(?:-\s*)?(?:seconds?|secs?|minutes` to `/(?:\d|\ban?\b|half an)\s*(?:-\S*)?(?:seconds?|secs?|minutes`
- 642:20 `/(?:\d|\ban?\b|half an)\s*(?:-\s*)?(?:seconds?|secs?|minutes` to `/(?:\d|\ban?\b|half an)\s*(?:-\s*)?(?:seconds?|secs?|minutes`

## A negative yield such as "-4": no recipe page writes one, and the variants differ only there.

- 663:40 `''` to `"Stryker was here!"`
- 667:7 `/(?<![\d\s])\s*[-−]\s*$|^\s*[-−]\s*$/` to `/(?<![\d\s])\s*[-−]\s*|^\s*[-−]\s*$/`
- 667:7 `/(?<![\d\s])\s*[-−]\s*$|^\s*[-−]\s*$/` to `/(?<=[\d\s])\s*[-−]\s*$|^\s*[-−]\s*$/`
- 667:7 `/(?<![\d\s])\s*[-−]\s*$|^\s*[-−]\s*$/` to `/(?<![^\d\s])\s*[-−]\s*$|^\s*[-−]\s*$/`
- 667:7 `/(?<![\d\s])\s*[-−]\s*$|^\s*[-−]\s*$/` to `/(?<![\D\s])\s*[-−]\s*$|^\s*[-−]\s*$/`
- 667:7 `/(?<![\d\s])\s*[-−]\s*$|^\s*[-−]\s*$/` to `/(?<![\d\S])\s*[-−]\s*$|^\s*[-−]\s*$/`
- 667:7 `/(?<![\d\s])\s*[-−]\s*$|^\s*[-−]\s*$/` to `/(?<![\d\s])\s[-−]\s*$|^\s*[-−]\s*$/`
- 667:7 `/(?<![\d\s])\s*[-−]\s*$|^\s*[-−]\s*$/` to `/(?<![\d\s])\S*[-−]\s*$|^\s*[-−]\s*$/`
- 667:7 `/(?<![\d\s])\s*[-−]\s*$|^\s*[-−]\s*$/` to `/(?<![\d\s])\s*[-−]\s$|^\s*[-−]\s*$/`
- 667:7 `/(?<![\d\s])\s*[-−]\s*$|^\s*[-−]\s*$/` to `/(?<![\d\s])\s*[-−]\S*$|^\s*[-−]\s*$/`
- 667:7 `/(?<![\d\s])\s*[-−]\s*$|^\s*[-−]\s*$/` to `/(?<![\d\s])\s*[-−]\s*$|\s*[-−]\s*$/`
- 667:7 `/(?<![\d\s])\s*[-−]\s*$|^\s*[-−]\s*$/` to `/(?<![\d\s])\s*[-−]\s*$|^\s*[-−]\s*/`
- 667:7 `/(?<![\d\s])\s*[-−]\s*$|^\s*[-−]\s*$/` to `/(?<![\d\s])\s*[-−]\s*$|^\s[-−]\s*$/`
- 667:7 `/(?<![\d\s])\s*[-−]\s*$|^\s*[-−]\s*$/` to `/(?<![\d\s])\s*[-−]\s*$|^\S*[-−]\s*$/`
- 667:7 `/(?<![\d\s])\s*[-−]\s*$|^\s*[-−]\s*$/` to `/(?<![\d\s])\s*[-−]\s*$|^\s*[^-−]\s*$/`
- 667:7 `/(?<![\d\s])\s*[-−]\s*$|^\s*[-−]\s*$/` to `/(?<![\d\s])\s*[-−]\s*$|^\s*[-−]\s$/`
- 667:7 `/(?<![\d\s])\s*[-−]\s*$|^\s*[-−]\s*$/` to `/(?<![\d\s])\s*[-−]\s*$|^\s*[-−]\S*$/`
- 668:28 `found.length > 1` to `true`
- 668:28 `found.length > 1` to `found.length >= 1`
- 668:55 `[]` to `["Stryker was here"]`
