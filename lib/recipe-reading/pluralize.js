// For display only: a counted name such as "egg" agrees with the number shown
// beside it. The stored name is never changed.

// The last words of names that are not counted.
const UNCOUNTED = new Set(['rice', 'flour', 'salt', 'sugar', 'water', 'milk', 'butter', 'oil', 'garlic', 'cream', 'juice', 'zest']);

// The first ending that fits wins. A lone final "s" is taken to be plural already.
const ENDINGS = [
  [/(lea|loa|wol)f$/i, '$1ves'],
  [/(kni)fe$/i, '$1ves'],
  [/(potato|tomato|mango|avocado)$/i, '$1es'],
  [/(ss|x|z|ch|sh)$/i, '$1es'],
  [/(s)$/i, '$1'],
  [/([^aeiou])y$/i, '$1ies'],
  [/$/, 's'],
];

/** `name` as said of `quantity` of them: plural above one, otherwise as it is. */
export function pluralizeName(name, quantity) {
  if (!name || !(quantity > 1) || UNCOUNTED.has(name.split(/\s+/).pop().toLowerCase())) return name;
  const [ending, plural] = ENDINGS.find(([fits]) => fits.test(name));
  return name.replace(ending, plural);
}
