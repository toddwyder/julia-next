import { isHeading } from './recipe-reading/shape.js';

// Folds singular and plural to one key, simply. The key is never shown, so it
// need not be a word: "cookie" and "cookies" both become "cooky".
const fold = name => name.toLowerCase().trim().replace(/\s+/g, ' ')
  .replace(/ie?s?$/, ending => (ending === 'i' || ending === 'is' ? ending : 'y'))
  .replace(/(o|ch|sh|ss|x)es$/, '$1')
  .replace(/([^su])s$/, '$1');

// A note such as "juice of" names a different thing to picture than the food itself.
const partOf = notes => /\b(?:juice|zest|peel|rind)(?: and (?:juice|zest|peel|rind))? of\b/i.exec(notes ?? '')?.[0].toLowerCase();

/**
 * The icons still to be made: every ingredient an AI was asked about and had no
 * icon for, counted over all the readings, most often first. An ingredient with
 * no `icon` at all was never asked about and is not counted.
 * @param {{ content: { reading?: import('./recipe-reading/shape.js').Reading } }[]} recipes
 * @returns {{ name: string, count: number }[]}
 */
export function missingIcons(recipes) {
  const found = new Map();
  for (const { content } of recipes) {
    for (const ingredient of content.reading?.ingredients ?? []) {
      if (ingredient.icon !== null || isHeading(ingredient) || !ingredient.name) continue;
      const part = partOf(ingredient.notes);
      const label = name => (part ? `${name} (${part})` : name);
      const key = label(fold(ingredient.name));
      const entry = found.get(key) ?? { name: label(ingredient.name.toLowerCase().trim()), count: 0 };
      entry.count += 1;
      found.set(key, entry);
    }
  }
  return [...found.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

/** The list as plain text, one "name — count" to a line. */
export const missingIconsText = list => list.map(({ name, count }) => `${name} — ${count}`).join('\n');
