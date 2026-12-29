// What `pnpm smoke --setup` puts in the test household (scripts/smoke.ts), so that adding recipes
// to the shopping list has something to show. The two recipes overlap on purpose: milk in cups and
// in tablespoons adds up, so do the crushed tomatoes and the carrots, butter by volume and by weight
// stays two lines, and salt is a pantry staple.

type Ingredient = [quantity: number, unit: string | null, name: string, icon: string, line: string];

function recipe(id: string, title: string, createdAt: string, listed: Ingredient[], step: string) {
  return {
    id,
    title,
    ingredients: listed.map(([, , , , line]) => line).join('\n'),
    steps: step,
    createdAt,
    // Read already, so no screen has to ask the AI, which the test account may not do.
    reading: {
      version: 1,
      ingredients: listed.map(([quantity, unit, name, icon], line) => ({ id: `i${line}`, line, quantity, unit, name, notes: null, icon })),
      steps: [{ line: 0, uses: [] }],
    },
  };
}

export const SEED_RECIPES = [
  recipe('smoke-seed-soup', 'Smoke Test Tomato Soup', '2026-01-02T00:00:00.000Z', [
    [1, 'cup', 'milk', 'whole-milk', '1 cup milk'],
    [1, 'cup', 'crushed tomatoes', 'tomatoes', '1 cup crushed tomatoes'],
    [0.5, 'cup', 'butter', 'unsalted-butter', '1/2 cup butter'],
    [2, null, 'carrot', 'carrots', '2 carrots'],
    [1, 'teaspoon', 'salt', 'kosher-salt', '1 teaspoon salt'],
  ], 'Simmer everything until the carrots are soft, then blend.'),
  recipe('smoke-seed-bake', 'Smoke Test Carrot Bake', '2026-01-01T00:00:00.000Z', [
    [4, 'tablespoon', 'milk', 'whole-milk', '4 tablespoons milk'],
    [2, 'cup', 'crushed tomatoes', 'tomatoes', '2 cups crushed tomatoes'],
    [4, 'ounce', 'butter', 'unsalted-butter', '4 ounces butter'],
    [3, null, 'carrot', 'carrots', '3 carrots'],
    [0.5, 'teaspoon', 'salt', 'kosher-salt', '1/2 teaspoon salt'],
  ], 'Layer everything in a dish and bake until the carrots are soft.'),
];

export const SEED_STAPLES = [{ id: 'smoke-seed-salt', name: 'salt', createdAt: '2026-01-01T00:00:00.000Z' }];

/** A value as Firestore's REST interface writes it. */
export function firestoreValue(value: unknown): object {
  if (value === null) return { nullValue: null };
  if (typeof value === 'string') return { stringValue: value };
  if (typeof value === 'number') return Number.isInteger(value) ? { integerValue: String(value) } : { doubleValue: value };
  if (Array.isArray(value)) return { arrayValue: { values: value.map(firestoreValue) } };
  if (typeof value === 'boolean') return { booleanValue: value };
  if (typeof value === 'object') return { mapValue: { fields: firestoreFields(value) } };
  throw new Error(`Firestore has no ${typeof value} here`);
}

export const firestoreFields = (document: object) => Object.fromEntries(Object.entries(document).map(([key, value]) => [key, firestoreValue(value)]));
