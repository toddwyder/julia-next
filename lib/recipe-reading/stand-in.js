// A hand-written stand-in for the AI, for tests and for looking at the screens
// where the real one cannot be reached. It is not an AI: it knows three recipes,
// written for this purpose, and answers every other one the way Google answers a
// place it does not serve.
import { ModelError } from './read-recipe.js';
import { linesOf } from './shape.js';

export const SAMPLE_RECIPE = {
  title: 'Lemon Shortbread',
  ingredients: ['1 cup unsalted butter, softened', '1/2 cup sugar', '2 teaspoons lemon zest', '2 cups flour', '1/4 teaspoon salt'].join('\n'),
  steps: [
    'Beat the butter with half the sugar until pale.',
    'Mix in the lemon zest, then stir in the flour and salt to make a soft dough.',
    'Lightly dust the surface with flour and roll the dough out.',
    'Add more flour if the dough is sticky.',
    'Cut into fingers, scatter the rest of the sugar over the top and bake until pale gold.',
  ].join('\n'),
};

const ingredient = (line, quantity, unit, name, notes = null, icon = null) => ({ id: `i${line + 1}`, line, quantity, unit, name, notes, icon });
const step = (line, uses) => ({ line, uses: uses.map(([ingredientId, share]) => ({ ingredientId, share })) });

export const SAMPLE_ANSWER = {
  ingredients: [
    ingredient(0, 1, 'cup', 'butter', 'unsalted, softened', 'unsalted-butter'),
    ingredient(1, 0.5, 'cup', 'sugar', null, 'white-sugar'),
    ingredient(2, 2, 'teaspoon', 'lemon zest'),
    ingredient(3, 2, 'cup', 'flour', null, 'all-purpose-flour'),
    ingredient(4, 0.25, 'teaspoon', 'salt'),
  ],
  steps: [
    step(0, [['i1', 1], ['i2', 0.5]]),
    step(1, [['i3', 1], ['i4', 1], ['i5', 1]]),
    step(2, [['i4', null]]),
    step(3, [['i4', null]]),
    step(4, [['i2', 0.5]]),
  ],
};

// A heading line, and an either/or line: one clean name, the choice kept in its notes.
export const BANANA_RECIPE = {
  title: 'Banana Loaf',
  ingredients: ['For the batter:', '1 mashed banana', '1/3 cup sour cream or yogurt'].join('\n'),
  steps: ['Beat in the mashed banana and the sour cream or yogurt.', 'Bake until a skewer comes out clean.'].join('\n'),
};

export const BANANA_ANSWER = {
  ingredients: [
    ingredient(0, null, null, 'For the batter', 'heading'),
    ingredient(1, 1, null, 'banana', 'mashed', 'bananas'),
    ingredient(2, 0.333, 'cup', 'sour cream', 'or yogurt'),
  ],
  steps: [step(0, [['i2', 1], ['i3', 1]]), step(1, [])],
};

// Two-word ingredients that the steps name with only some of their words, or more.
export const TOFFEE_RECIPE = {
  title: 'Toffee Sponge',
  ingredients: ['1/3 cup packed dark brown sugar*', '6 tablespoons butter, softened', '1 cup all-purpose flour', '1 teaspoon baking soda', '2 tablespoons extra-virgin olive oil'].join('\n'),
  steps: ['Beat the butter and brown sugar on medium-high speed.', 'Whisk the all-purpose flour with the baking soda.', 'Pour in the olive oil.'].join('\n'),
};

export const TOFFEE_ANSWER = {
  ingredients: [
    ingredient(0, 0.333, 'cup', 'dark brown sugar', 'packed', 'brown-sugar'),
    ingredient(1, 6, 'tablespoon', 'butter', 'softened', 'unsalted-butter'),
    ingredient(2, 1, 'cup', 'flour', 'all-purpose', 'all-purpose-flour'),
    ingredient(3, 1, 'teaspoon', 'baking soda'),
    ingredient(4, 2, 'tablespoon', 'olive oil', 'extra-virgin'),
  ],
  steps: [step(0, [['i2', 1], ['i1', 1]]), step(1, [['i3', 1], ['i4', 1]]), step(2, [['i5', 1]])],
};

const KNOWN = [[SAMPLE_RECIPE, SAMPLE_ANSWER], [BANANA_RECIPE, BANANA_ANSWER], [TOFFEE_RECIPE, TOFFEE_ANSWER]];

export async function standInModel(prompt) {
  const asked = text => prompt.includes(JSON.stringify(linesOf(text)));
  const known = KNOWN.find(([recipe]) => asked(recipe.ingredients) && asked(recipe.steps));
  if (known) return structuredClone(known[1]);
  throw new ModelError('The stand-in does not know this recipe', { status: 400, word: 'FAILED_PRECONDITION', blocked: true });
}
