// Writes lib/ingredient-icons-list.js from the files in public/icons.
// Run it after adding or removing an icon: node scripts/make-ingredient-icons.mjs
import { readdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const at = path => fileURLToPath(new URL(`../${path}`, import.meta.url));
const ids = readdirSync(at('public/icons')).filter(file => file.endsWith('.webp')).map(file => file.slice(0, -5)).sort();
const name = id => id[0].toUpperCase() + id.slice(1).replaceAll('-', ' ');

writeFileSync(at('lib/ingredient-icons-list.js'), [
  '// Written by scripts/make-ingredient-icons.mjs from public/icons. Do not edit by hand.',
  '/** Every icon there is: its id (the file name) and what it shows. */',
  'export const INGREDIENT_ICONS = {',
  ...ids.map(id => `  '${id}': '${name(id)}',`),
  '};',
  '',
].join('\n'));
console.log(`${ids.length} icons listed`);
