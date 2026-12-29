// The one place that says which written ingredient names mean the same thing. `sameName` in
// lib/shopping/list.ts reads it, so staples, combining, voice adding and aisle corrections all
// agree. Only the household's owner adds a family.

/** Each family is said by its first name. Lower case and singular, as `sameName` compares. */
const FAMILIES = [['salt', 'table salt', 'kosher salt', 'sea salt']];

const FIRST = new Map(FAMILIES.flatMap(([first, ...others]) => others.map(other => [other, first])));

/** The name a whole name stands for, so "garlic salt" is not "salt". */
export const meaningOf = (name: string): string => FIRST.get(name) ?? name;
