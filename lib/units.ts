// Metric and imperial, for display only: nothing here is ever stored in a recipe.
//
// Factors from NIST Handbook 44, Appendix C: 1 US teaspoon = 4.92892159375 ml,
// 1 tablespoon = 3 tsp, 1 fl oz = 2 tbsp, 1 cup = 8 fl oz, 1 pint = 2 cups,
// 1 quart = 2 pints, 1 gallon = 4 quarts; 1 oz = 28.349523125 g, 1 lb = 16 oz.
//
// A volume stays a volume and a weight a weight: no ingredient's density is
// known here, so a cup of flour is said in ml, and in grams only where the
// recipe itself gives the weight too.

export type System = 'written' | 'metric' | 'imperial';
export type Unit = { of: 'us' | 'metric'; kind: 'volume' | 'weight'; size: number };

export const TEASPOON_ML = 4.92892159375;
export const OUNCE_G = 28.349523125;

const UNITS = new Map<string, Unit>();
const add = (of: Unit['of'], kind: Unit['kind'], size: number, ...words: string[]) => words.forEach(word => UNITS.set(word, { of, kind, size }));
add('us', 'volume', TEASPOON_ML, 'teaspoon', 'teaspoons', 'tsp', 'tsps');
add('us', 'volume', TEASPOON_ML * 3, 'tablespoon', 'tablespoons', 'tbsp', 'tbsps', 'tbs', 'tbl', 'tbls');
add('us', 'volume', TEASPOON_ML * 6, 'fl oz', 'floz', 'fluid ounce', 'fluid ounces', 'fluid oz', 'fluidounce', 'fluidounces');
add('us', 'volume', TEASPOON_ML * 48, 'cup', 'cups', 'c');
add('us', 'volume', TEASPOON_ML * 96, 'pint', 'pints', 'pt', 'pts');
add('us', 'volume', TEASPOON_ML * 192, 'quart', 'quarts', 'qt');
add('us', 'volume', TEASPOON_ML * 768, 'gallon', 'gallons');
add('us', 'weight', OUNCE_G, 'ounce', 'ounces', 'oz');
add('us', 'weight', OUNCE_G * 16, 'pound', 'pounds', 'lb', 'lbs');
add('metric', 'volume', 1, 'ml', 'mls', 'milliliter', 'milliliters', 'millilitre', 'millilitres');
add('metric', 'volume', 1000, 'l', 'liter', 'liters', 'litre', 'litres');
add('metric', 'weight', 1, 'g', 'gram', 'grams');
add('metric', 'weight', 1000, 'kg', 'kgs', 'kilogram', 'kilograms');

/** The unit a word names, or null for one that only counts things, such as "clove". */
export const unitOf = (word: string | null | undefined): Unit | null =>
  UNITS.get((word ?? '').toLowerCase().replaceAll('.', '').replace(/\s+/g, ' ').trim()) ?? null;

// ---- temperatures
//
// Said beside the recipe, never written into a step: a sentence keeps its words.

const DEGREES = String.raw`(?:\s*[°º˚]|\s*degrees?\b|\s*deg\b\.?)`;
// "350°F", "350 degrees", "180C", "350-375°F"; a bare letter only straight after three digits.
const TEMPERATURE = new RegExp(String.raw`(?<![\d.,]|\d/)(?:(\d{2,3})(?:${DEGREES}\s*([FC](?![\p{L}]))?)?(\s*(?:-|–|to|or)\s*))?(\d{2,3})(?:(${DEGREES})\s*(fahrenheit\b|celsius\b|centigrade\b|[FC](?![\p{L}]))?|\s?(fahrenheit\b|celsius\b)|(?<=\d{3})\s?([FC])(?![\p{L}]))`, 'giu');

type Temperature = { said: string; scale: 'F' | 'C'; degrees: number[] };

function temperatures(sentence: string): Temperature[] {
  return [...sentence.matchAll(TEMPERATURE)].flatMap(found => {
    const [said, low, lowLetter, , high, degreeSign, ...letters] = found;
    const letter = letters.find(Boolean)?.[0].toUpperCase();
    const degrees = (low ? [low, high] : [high]).map(Number);
    // "350°F or 180°C" is no range: it is one heat in both scales.
    if (low && (degrees[0] > degrees[1] || lowLetter && letter && lowLetter.toUpperCase() !== letter))
      return (['F', 'C'] as const).map(scale => ({ said, scale, degrees: [] }));
    // A number of degrees with no letter is an American oven; a small one is an angle or a proof.
    const scale = letter === 'F' || letter === 'C' ? letter : degreeSign && degrees[0] >= 250 ? 'F' : null;
    // "100c flour" is cups, and "a 90° angle" is no heat.
    if (!scale || (letter === 'C' && !degreeSign && !/celsius/i.test(said) && degrees[0] < 100)) return [];
    return [{ said: said.trim(), scale, degrees }];
  });
}

const toFive = (degrees: number) => Math.round(degrees / 5) * 5;

/**
 * "350°F is 175°C." for every temperature the text gives only in the other
 * scale, rounded to 5 degrees; null when there is none to say.
 */
export function temperatureNote(text: string, system: System): string | null {
  if (system === 'written') return null;
  const target = system === 'metric' ? 'C' : 'F';
  const notes = text.split(/\n|(?<=[.!?;])\s+/).flatMap(sentence => {
    const found = temperatures(sentence);
    // "350°F (175°C)" says it already.
    if (found.some(one => one.scale === target)) return [];
    return found.map(one => {
      const degrees = one.degrees.map(value => toFive(target === 'C' ? (value - 32) * 5 / 9 : value * 9 / 5 + 32));
      return `${one.said} is ${degrees.join('–')}°${target}.`;
    });
  });
  return notes.length ? [...new Set(notes)].join(' ') : null;
}

// ---- the remembered choice

const KEY = 'julia.recipe-ui.v1:units';
type Storage = { getItem: (key: string) => string | null; setItem: (key: string, value: string) => void };

// A choice the device would not keep, held for as long as the page is open.
let unkept: System | null = null;

export function readSystem(storage: Storage): System {
  if (unkept) return unkept;
  try {
    const value = storage.getItem(KEY);
    return value === 'metric' || value === 'imperial' ? value : 'written';
  } catch { return 'written'; }
}

export function saveSystem(storage: Storage, system: System) {
  try {
    storage.setItem(KEY, system);
    // Where storage is refused altogether, writing does nothing and says nothing.
    unkept = storage.getItem(KEY) === system ? null : system;
  } catch { unkept = system; }
}
