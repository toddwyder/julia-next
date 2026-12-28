// Which store aisle an item belongs to, from a built-in word list: no AI, no network.

/** The aisles in the order they are walked. `id` is what is stored; firestore.rules lists the same ids. */
export const AISLES = [
  { id: 'produce', label: 'Produce' },
  { id: 'meat', label: 'Meat & Seafood' },
  { id: 'dairy', label: 'Dairy & Eggs' },
  { id: 'bakery', label: 'Bakery' },
  { id: 'pantry', label: 'Pantry / Grains & Pasta' },
  { id: 'baking', label: 'Baking & Spices' },
  { id: 'canned', label: 'Canned & Jarred Goods' },
  { id: 'condiments', label: 'Condiments & Sauces' },
  { id: 'frozen', label: 'Frozen Foods' },
  { id: 'beverages', label: 'Beverages' },
  { id: 'snacks', label: 'Snacks' },
  { id: 'household', label: 'Household & Personal Care' },
  { id: 'misc', label: 'Miscellaneous' },
] as const;

export type AisleId = (typeof AISLES)[number]['id'];

// Singular words and phrases, comma-separated. A plural typed by a person is matched to these.
const WORDS: Record<Exclude<AisleId, 'misc'>, string> = {
  produce: `apple, apricot, artichoke, arugula, asparagus, aubergine, avocado, banana, basil, bean sprout, beet, beetroot, bell pepper, berry, blackberry,
    blueberry, bok choy, broccoli, brussels sprout, cabbage, cantaloupe, carrot, cauliflower, celery, chard, cherry, chive, cilantro, clementine,
    coriander, courgette, cranberry, cucumber, date, dill, eggplant, fennel, fig, fruit, garlic, ginger, grape, grapefruit, green bean, green onion, herb,
    jalapeno, jalapeño, kale, kiwi, leek, lemon, lettuce, lime, mandarin, mango, melon, mint, mushroom, nectarine, okra, onion, orange, papaya, parsley,
    parsnip, peach, pear, peppers, chili pepper, pineapple, plantain, plum, pomegranate, potato, pumpkin, radish, raspberry, rhubarb, rocket, rosemary,
    sage, salad, scallion, shallot, snap pea, spinach, spring onion, squash, strawberry, sweet potato, tangerine, thyme, tomato, turnip, vegetable,
    watercress, watermelon, yam, zucchini, pea, sweetcorn, corn on the cob`,
  meat: `anchovy, bacon, beef, bratwurst, chicken, chorizo, clam, cod, crab, duck, fish, goose, halibut, ham, hamburger, hot dog, lamb, lobster, meat,
    meatball, mince, mussel, oyster, pancetta, pepperoni, pork, prosciutto, rib, salami, salmon, sausage, scallop, seafood, shrimp, prawn, sirloin,
    steak, tilapia, trout, turkey, veal, venison`,
  dairy: `brie, butter, buttermilk, cheddar, cheese, cottage cheese, cream, cream cheese, creme fraiche, curd, egg, feta, ghee, gouda, half and half,
    halloumi, margarine, mascarpone, milk, mozzarella, oat milk, parmesan, ricotta, sour cream, whipping cream, yoghurt, yogurt, almond milk, soy milk, tofu`,
  bakery: `bagel, baguette, bread, brioche, bun, cake, ciabatta, croissant, doughnut, donut, english muffin, muffin, naan, pastry, pie, pita, roll,
    scone, sourdough, tortilla, wrap, flatbread, focaccia, pizza base`,
  pantry: `barley, breadcrumb, bulgur, cereal, couscous, cracker crumb, flax seed, granola, lasagna, lasagne, lentil, macaroni, muesli, noodle, oat,
    oatmeal, orzo, pasta, penne, polenta, porridge, quinoa, ramen, rice, semolina, spaghetti, fettuccine, linguine, rigatoni, gnocchi, split pea,
    dried bean, dried fruit, raisin, almond, cashew, walnut, pecan, peanut, pine nut, nut, seed, pancake mix, stuffing`,
  baking: `allspice, baking powder, baking soda, bay leaf, bicarbonate of soda, black pepper, white pepper, pepper, peppercorn, brown sugar, cardamom,
    cayenne, chili flake, chili powder, chocolate chip, cinnamon, clove, cocoa, cornstarch, cornflour, corn starch, cumin, curry powder, dried basil,
    dried herb, dried oregano, dried thyme, extract, flour, food coloring, garlic powder, icing sugar, mixed spice, nutmeg, onion powder, oregano,
    paprika, saffron, salt, seasoning, shortening, spice, sprinkle, sugar, turmeric, vanilla, yeast, powder`,
  canned: `applesauce, broth, stock, beef stock, chicken stock, vegetable stock, chicken broth, beef broth, vegetable broth, chickpea, canned, tinned, coconut milk, coconut cream, condensed milk,
    evaporated milk, black bean, kidney bean, baked bean, bean, olive, pickle, passata, soup, tomato paste, tomato puree, tomato sauce, pasta sauce,
    marinara, jam, jelly, marmalade, caper, sauerkraut, tuna, sardine, stewed tomato, diced tomato, crushed tomato`,
  condiments: `aioli, balsamic, barbecue sauce, bbq sauce, chutney, dressing, fish sauce, gravy, guacamole, honey, hot sauce, hummus, ketchup, maple syrup,
    mayo, mayonnaise, mustard, nutella, oil, olive oil, vegetable oil, peanut butter, almond butter, pesto, relish, salsa, sauce, soy sauce,
    sriracha, syrup, tahini, vinegar, worcestershire, wasabi, miso`,
  frozen: `frozen, ice, ice cream, ice lolly, popsicle, sorbet, gelato, frozen pea, frozen pizza, pizza, fish finger, fish stick, waffle, french fry, fries`,
  beverages: `ale, beer, beverage, champagne, cider, cocoa drink, coffee, cola, drink, espresso, gin, juice, kombucha, lemonade, orange juice, rum,
    seltzer, soda, soft drink, sparkling water, squash drink, tea, tonic, vodka, water, whiskey, whisky, wine, rice milk, smoothie`,
  snacks: `biscuit, candy, chip, chocolate, cookie, cracker, crisp, dip, granola bar, gum, licorice, marshmallow, popcorn, pretzel, snack, sweet,
    trail mix, fruit snack, jerky, gummy bear`,
  household: `aluminium foil, aluminum foil, bag, bandage, battery, bin liner, bleach, candle, cat food, cat litter, cleaner, cling film, cling wrap,
    conditioner, cotton, deodorant, detergent, diaper, dish soap, dishwasher tablet, dog food, floss, foil, kitchen roll, laundry, lightbulb,
    light bulb, lotion, match, medicine, moisturiser, moisturizer, mouthwash, nappy, napkin, paper towel, parchment paper, baking paper, plaster,
    razor, shampoo, soap, sponge, sunscreen, tampon, pad, tissue, toilet paper, toilet roll, toothbrush, toothpaste, trash bag, wipe, vitamin,
    washing up liquid, fabric softener`,
};

type Entry = { words: string[]; aisle: AisleId };

const ENTRIES: Entry[] = Object.entries(WORDS).flatMap(([aisle, list]) =>
  list.split(',').map(phrase => ({ words: phrase.trim().split(/\s+/), aisle: aisle as AisleId })));

/** The spellings of a typed word that may name a listed one: itself, and without a plural ending. */
function spellings(word: string): string[] {
  return [word, word.replace(/ies$/, 'y'), word.replace(/es$/, ''), word.replace(/s$/, ''), word.replace(/ves$/, 'f')];
}

/**
 * The aisle for a typed name. Only whole words match. A match inside a longer one is dropped, so
 * "peanut butter" is not butter; of what is left the one ending last wins, so "chocolate milk" is
 * milk. A frozen, canned or tinned thing is in that aisle whatever it is.
 */
export function aisleFor(name: string): AisleId {
  const typed = (name.toLowerCase().match(/\p{L}+/gu) ?? []).map(spellings);
  if (typed.some(forms => forms[0] === 'frozen')) return 'frozen';
  if (typed.some(forms => forms[0] === 'canned' || forms[0] === 'tinned')) return 'canned';
  const found: { start: number; end: number; exact: number; aisle: AisleId }[] = [];
  for (const { words, aisle } of ENTRIES) {
    for (let start = 0; start + words.length <= typed.length; start += 1) {
      if (!words.every((word, at) => typed[start + at].includes(word))) continue;
      found.push({ start, end: start + words.length, exact: words.filter((word, at) => typed[start + at][0] === word).length, aisle });
    }
  }
  const outer = found.filter(match => !found.some(other => other.start <= match.start && other.end >= match.end && other.end - other.start > match.end - match.start));
  outer.sort((a, b) => b.end - a.end || b.exact - a.exact);
  return outer[0]?.aisle ?? 'misc';
}
