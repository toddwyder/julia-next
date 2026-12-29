// Estimated weights for cup and spoon amounts, for display only.
//
// Source: U.S. Department of Agriculture, Agricultural Research Service,
// FoodData Central, SR Legacy release of April 2018 (file food_portion.csv),
// public domain (CC0 1.0): https://fdc.nal.usda.gov/api-guide/
// Each row names the food's FDC ID and the portion its grams were read from.
//
// A weight is given only when the words are sure: they must be exactly one of a
// row's names, with nothing else but words that do not change what is measured.
// "oil", "salt", "rice", "oats" and "yogurt" alone cover foods that weigh
// differently, so they are on no row. Anything unknown means no weight.
//
// Nothing is logged when a line is not sure. It is the ordinary answer, not a
// fault, it is asked on every render, and the words are the household's recipe.

// `packed` marks a weight that was measured packed down.
type Weight = { perCup: number; names: string[]; packed?: boolean };

// Spoon portions are given per cup: 48 teaspoons, 16 tablespoons.
const WEIGHTS: Weight[] = [
  { perCup: 125, names: ['flour', 'all purpose flour', 'plain flour', 'white flour', 'unbleached flour', 'unbleached all purpose flour'] }, // 168894, 1 cup
  { perCup: 137, names: ['bread flour'] }, // 168896, 1 cup
  { perCup: 120, names: ['whole wheat flour', 'wholemeal flour'] }, // 168893, 1 cup
  { perCup: 200, names: ['sugar', 'granulated sugar', 'white sugar', 'white granulated sugar'] }, // 169655, 1 cup
  { perCup: 220, packed: true, names: ['brown sugar', 'light brown sugar', 'dark brown sugar'] }, // 168833, 1 cup packed
  { perCup: 120, names: ['powdered sugar', 'confectioners sugar', 'icing sugar'] }, // 169656, 1 cup unsifted
  { perCup: 227, names: ['butter'] }, // 173410, 1 cup
  { perCup: 339, names: ['honey'] }, // 169640, 1 cup
  { perCup: 315, names: ['maple syrup', 'pure maple syrup'] }, // 169661, 1 cup
  { perCup: 337, names: ['molasses'] }, // 168820, 1 cup
  { perCup: 341, names: ['light corn syrup'] }, // 168837, 1 cup
  { perCup: 244, names: ['milk', 'whole milk'] }, // 171265, 1 cup
  { perCup: 245, names: ['buttermilk'] }, // 170874, 1 cup
  { perCup: 238, names: ['heavy cream', 'heavy whipping cream', 'whipping cream'] }, // 170859, 1 cup fluid
  { perCup: 230, names: ['sour cream'] }, // 171257, 1 cup
  { perCup: 245, names: ['plain yogurt', 'plain whole milk yogurt'] }, // 171284, 1 cup
  { perCup: 237, names: ['water'] }, // 174158, 1 cup
  { perCup: 216, names: ['olive oil', 'extra virgin olive oil'] }, // 171413, 1 cup
  { perCup: 218, names: ['vegetable oil', 'canola oil', 'coconut oil'] }, // 171411, 172336, 171412, 1 cup
  { perCup: 185, names: ['white rice', 'long grain white rice', 'brown rice', 'long grain brown rice'] }, // 168877, 169703, 1 cup raw
  { perCup: 81, names: ['rolled oats', 'old fashioned oats', 'old fashioned rolled oats', 'quick oats', 'quick cooking oats'] }, // 173904, 1 cup dry
  { perCup: 86, names: ['cocoa powder', 'unsweetened cocoa powder'] }, // 169593, 1 cup
  { perCup: 128, names: ['cornstarch', 'corn starch'] }, // 169698, 1 cup
  { perCup: 122, names: ['cornmeal'] }, // 169697, 1 cup
  { perCup: 258, names: ['peanut butter', 'smooth peanut butter', 'creamy peanut butter'] }, // 172470, 1 cup
  { perCup: 168, names: ['chocolate chips', 'semisweet chocolate chips', 'semi sweet chocolate chips'] }, // 167976, 1 cup chips
  { perCup: 117, names: ['chopped walnuts'] }, // 170187, 1 cup chopped
  { perCup: 145, names: ['raisins'] }, // 168165, 1 cup not packed
  { perCup: 100, names: ['grated parmesan', 'grated parmesan cheese'] }, // 171247, 1 cup
  { perCup: 113, names: ['shredded cheddar', 'shredded cheddar cheese'] }, // 173414, 1 cup shredded
  { perCup: 205, names: ['shortening', 'vegetable shortening', 'lard'] }, // 173584, 171401, 1 cup
  { perCup: 262, names: ['tomato paste'] }, // 170459, 1 cup
  { perCup: 255, names: ['soy sauce'] }, // 174277, 1 cup
  { perCup: 238, names: ['white vinegar', 'distilled white vinegar'] }, // 172237, 1 cup
  { perCup: 239, names: ['cider vinegar', 'apple cider vinegar'] }, // 173469, 1 cup
  { perCup: 292, names: ['table salt'] }, // 173468, 1 cup
  { perCup: 4.6 * 48, names: ['baking soda', 'baking powder'] }, // 175040, 172803, 1 tsp
  { perCup: 2.6 * 48, names: ['cinnamon', 'ground cinnamon'] }, // 171320, 1 tsp
  { perCup: 208, names: ['vanilla extract', 'pure vanilla extract'] }, // 173471, 1 cup
];

const PER_CUP = new Map(WEIGHTS.flatMap(({ perCup, names }) => names.map(name => [name, perCup])));
const PACKED = new Set(WEIGHTS.flatMap(({ packed, names }) => packed ? names : []));
// Said of an ingredient not weighed packed, these mean more of it in the cup than the table knows.
const PACKING = ['packed', 'firmly'];

// Around the name these change nothing about what is in the cup. "sifted",
// "cooked", "whipped", "chopped" and the like are left out on purpose.
const AROUND = new Set(['of', 'unsalted', 'salted', 'softened', 'chilled', 'cold', 'warm', 'lukewarm', 'boiling', 'firmly', 'packed', 'organic', 'fresh', 'uncooked', 'divided', 'optional']);
// After a comma or in brackets, what the amount is for may be said too.
const ASIDE = new Set([...AROUND, 'melted', 'and', 'cooled', 'plus', 'more', 'for', 'to', 'dusting', 'serving', 'serve', 'the', 'topping', 'at', 'room', 'temperature', 'as', 'needed', 'spooned', 'leveled', 'levelled']);

const wordsIn = (text: string) => text.toLowerCase().replace(/['’]/g, '').split(/[^\p{L}\p{N}]+/u).filter(Boolean);

// "melted chocolate chips" is measured melted and weighs more; a fat weighs the same either way.
const FATS = new Set(['butter', 'coconut oil', 'shortening', 'vegetable shortening', 'lard']);

// "1 cup (2 sticks) butter" says the same butter twice; it is no other ingredient.
const STICKS = /\(\s*[\d½¼¾\s./]+sticks?\s*\)/gi;

/** Grams in a cup of the ingredient `words` names, or null when it is not sure. */
export function gramsPerCup(words: string): number | null {
  const [name, ...asides] = words.replace(STICKS, ' ').split(/[,;()]/);
  if (!asides.every(aside => wordsIn(aside).every(word => ASIDE.has(word)))) return null;
  const said = wordsIn(name);
  // "for dusting" and the like may also follow the name with no comma.
  for (let first = 0; first < said.length; first++) {
    const before = said.slice(0, first);
    if (before.some(word => !AROUND.has(word) && word !== 'melted')) break;
    for (let end = said.length; end > first; end--) {
      const named = said.slice(first, end).join(' ');
      const perCup = PER_CUP.get(named);
      if (perCup && (FATS.has(named) || !before.includes('melted')) && said.slice(end).every(word => ASIDE.has(word))) {
        return PACKED.has(named) || !wordsIn(words).some(word => PACKING.includes(word)) ? perCup : null;
      }
    }
  }
  return null;
}

// No estimate is truer than this: the nearest 5 g, then 1 g, then half a gram.
const rounded = (grams: number) => grams >= 50 ? Math.round(grams / 5) * 5 : grams >= 5 ? Math.round(grams) : Math.max(0.5, Math.round(grams * 2) / 2);

const CUP_ML = 4.92892159375 * 48;

/** "about 125 g", or "about 125–250 g" for two ends of a range given in millilitres. */
export function aboutGrams(millilitres: number[], perCup: number): string {
  const [low, high] = millilitres.map(ml => rounded(ml / CUP_ML * perCup).toLocaleString('en'));
  return `about ${high && high !== low ? `${low}–${high}` : low} g`;
}
