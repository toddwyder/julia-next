// A recipe kept as written may say "flour 1/2 cup". The recipe screen says it amount first. Only
// what is shown changes, and only for a line that is plainly a name and then a measured amount;
// every other line, and the kept words themselves, stay as typed.

const NUMBER = '(?:\\d+(?:\\.\\d+)?(?:(?:\\s+and\\s+|\\s+&\\s+|\\s+)?(?:\\d+[/⁄]\\d+|[¼½¾⅓⅔⅛⅜⅝⅞])|[/⁄]\\d+)?|[¼½¾⅓⅔⅛⅜⅝⅞])';
const UNIT = '(?:cups?|tablespoons?|teaspoons?|tbsps?|tsps?|ounces?|oz|pounds?|lbs?|grams?|g|kg|ml|liters?|litres?|cloves?|cans?|sticks?|slices?|sprigs?|pinch(?:es)?)';
const AMOUNT = `${NUMBER}(?:\\s*(?:-|–|to)\\s*${NUMBER})?\\s*${UNIT}\\.?`;
// A name, an optional colon or dash, the amount, then nothing or an aside after a comma.
const TRAILING = new RegExp(`^(\\s*)(\\p{L}[\\p{L}'’ -]*?)(?:\\s*[:–]\\s*|\\s+-\\s+|\\s+)(${AMOUNT})(\\s*,.*|\\s*)$`, 'iu');
// Words that leave the amount belonging to what follows them: "flour plus 2 tbsp", "about 1 cup".
const JOINING = /(?:^|\s)(?:a|an|about|add|and|another|approximately|for|into|makes|of|or|plus|than|to|use|x|yields?)$/i;

export function amountFirst(line: string): string {
  const found = TRAILING.exec(line);
  if (!found) return line;
  const [, indent, name, amount, aside] = found;
  return JOINING.test(name) ? line : `${indent}${amount} ${name}${aside}`;
}
