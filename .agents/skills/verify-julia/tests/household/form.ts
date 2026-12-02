/** Fills the manual-entry form on `/recipes/new`, leaving the text exactly as typed. */
export async function fillRecipeForm(screen, fields) {
  await screen.getByLabel('Recipe Title').fill(fields.title);
  await screen.getByLabel('Ingredients').fill(fields.ingredients);
  await screen.getByLabel('Instructions').fill(fields.steps);
}
