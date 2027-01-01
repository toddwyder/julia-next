// What a replay answers the import with, in the browser, so that it needs neither the recipe's site nor
// the site's AI. The recipe is invented: the repository is public, and holds no text of the real page.
// Its name, servings and time are the ones the recording saw, so that its steps still replay.
export const savedImport = (source: string) => ({
  status: 'ok',
  draft: {
    title: 'Chicken Fajitas', yield: '4', totalMinutes: 30, source, leftOut: [],
    ingredients: '2 cups invented beans\n1 invented flatbread',
    steps: 'Warm the invented beans.\nFill the invented flatbread.',
  },
});

export const savedReading = {
  reading: {
    version: 1,
    ingredients: [
      { id: 'beans', line: 0, quantity: 2, unit: 'cup', name: 'invented beans', notes: null },
      { id: 'flatbread', line: 1, quantity: 1, unit: null, name: 'invented flatbread', notes: null },
    ],
    steps: [
      { line: 0, uses: [{ ingredientId: 'beans', share: 1 }] },
      { line: 1, uses: [{ ingredientId: 'flatbread', share: 1 }] },
    ],
  },
};
