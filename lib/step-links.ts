// Which ingredients each step uses after an edit, and how much of each. A step
// whose sentences about an ingredient are as they were keeps what Julia read.
// Otherwise the new words decide, and only a wording that says the amount for
// certain gets one: a stated quantity, a named part, the rest, or plain adding.
// Anything else shows no amount, because a wrong amount is worse than none.

import { parseAmount } from './import-review.ts';
import { isHeading, type ReadIngredient, type ReadStep } from './recipe-reading/shape.js';

type Use = ReadStep['uses'][number];
export type EditedStep = { words: string; original: string; uses: Use[] };
export type Mention = { id: string; from: number; to: number };

/**
 * What one step claims of an ingredient: a share of it, 'whole' or 'rest' of
 * what the other steps leave, 'untouched' where it only dusts with it or says
 * not to use it, or 'unsure'.
 */
type Claim = number | 'whole' | 'rest' | 'untouched' | 'unsure';

/** A name as a pattern that finds it one or many: "berries" finds "berry". */
function pattern(name: string): string {
  const escaped = name.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
  if (/(?:ies|y)$/i.test(escaped)) return escaped.replace(/(?:ies|y)$/i, '(?:y|ies)');
  if (/(?:o|ch|sh|ss|x)es$/i.test(escaped)) return escaped.replace(/es$/i, '(?:es)?');
  if (/[^s]s$/i.test(escaped)) return `${escaped}?`;
  return `${escaped}(?:e?s)?`;
}

/** Where a text names ingredients: the longest name wins where two overlap, and a shortened name counts only when one ingredient owns it. */
export function mentions(text: string, ingredients: ReadIngredient[]): Mention[] {
  const listed = ingredients.filter(item => item.name && !isHeading(item));
  const tails = listed.map(({ name }) => name.trim().split(/\s+/).map((_, from, words) => words.slice(from).join(' ')));
  const owners = new Map<string, number>();
  for (const key of tails.flatMap(keys => keys.slice(1))) owners.set(key.toLowerCase(), (owners.get(key.toLowerCase()) ?? 0) + 1);
  const keys = tails.flatMap((names, at) => names.filter((key, from) => from === 0 || (key.length >= 3 && owners.get(key.toLowerCase()) === 1))
    .map(key => ({ key, id: listed[at].id }))).sort((a, b) => b.key.length - a.key.length);
  const found: Mention[] = [];
  for (const { key, id } of keys) {
    for (const match of text.matchAll(new RegExp(`\\b${pattern(key)}\\b`, 'gi'))) {
      const [from, to] = [match.index, match.index + match[0].length];
      if (!found.some(other => from < other.to && to > other.from)) found.push({ id, from, to });
    }
  }
  return found.sort((a, b) => a.from - b.from);
}

const names = (text: string, ingredients: ReadIngredient[]) => new Set(mentions(text, ingredients).map(mention => mention.id));

/** The sentences of a step that name the ingredient, by its old name or its new one. */
function sentencesAbout(text: string, id: string, ingredients: ReadIngredient[][]): string {
  return text.split(/(?<=[.!?])\s+/).map(sentence => sentence.trim())
    .filter(sentence => ingredients.some(list => names(sentence, list).has(id))).join('\n');
}

const NEGATED = /\b(?:not|never|without|no)\b|n['’]t\b/i;
// Words that put something on a tin or a plate and not into the food.
const ASIDE_VERB = /\b(?:dust|grease|line|coat|serve|garnish|decorate)(?:d|s|ing)?\b|\b(?:flour|butter|oil)\s+(?:the|a|your)\s+(?:[\w-]+\s+)?(?:surface|counter|board|pan|tin|table|dish|sheet|worktop)\b/i;
const ASIDE_AFTER = /^\s*(?:,\s*)?(?:for\s+(?:dusting|greasing|serving|sprinkling|garnish\w*)|to\s+(?:dust|serve|taste|grease|garnish)|as needed|if needed)\b/i;
// The last verb before a mention that puts it into the food.
const ADDS = /\b(?:add|stir|mix|fold|whisk|beat|pour|combine|sift|toss|melt|cream|rub|knead|blend|incorporate|scatter|sprinkle|tip)\b(?:\s+(?:in|together|over)\b)?/gi;
// The only words that may describe an ingredient between a verb and its name. Any
// other word ("twice", "most", "remaining", "in") may change how much is meant.
const DESCRIBES = /^(?:melted|softened|chopped|ripe|large|small|medium|fresh|freshly|ground|dried|unsalted|salted|minced|mashed|diced|sliced|beaten|packed|grated|shredded|toasted|cooked|raw|whole|crushed|peeled|sifted|cold|warm|hot|lightly|finely|roughly|dark|light|brown|white|golden|caster|granulated|icing|plain|all-purpose|extra-virgin)$/i;
// What follows the name may hold some of it back.
const HELD_BACK = /^[^.!?;]*\b(?:except|reserv\w*|save|saving|keep|keeping|hold|holding|all but|minus|less)\b/i;
// "the flour, about half of it": a part named after the ingredient.
const PART_AFTER = /^\s*(?:,|but\b|only\b)[^.!?;]*?(?:\b(?:only|half|halves|quarters?|thirds?|most|some)\b|\ba (?:little|bit)\b)/i;
// "flour mixture" is not the flour.
const OTHER_THING = /^\s+(?:mixture|paste|water|sauce|syrup|dough|batter)\b/i;

const NUMBER = '(?:\\d+\\s+\\d+\\/\\d+|\\d+\\/\\d+|\\d*\\.\\d+|\\d+\\s*[¼½¾⅓⅔⅛⅜⅝⅞]|\\d+|[¼½¾⅓⅔⅛⅜⅝⅞])';
const PARTS: [string, number][] = [['half', 1 / 2], ['(?:a|one) half', 1 / 2], ['(?:a|one) quarter', 1 / 4], ['three[ -]quarters', 3 / 4], ['(?:a|one) third', 1 / 3], ['two[ -]thirds', 2 / 3]];
const oneUnit = (unit: string) => unit.toLowerCase().replace(/\.$/, '').replace(/(?<=ch|sh|s|x)es$|s$/, '');
const QUANTITY_WORD = /\d|[¼½¾⅓⅔⅛⅜⅝⅞]|\b(?:half|quarter|third|thirds|quarters|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|dozen|cup|cups|spoons?|teaspoons?|tablespoons?|grams?|ounces?|pounds?)\b/i;
// Words between a quantity and the name; only ones that describe it keep the quantity its own.
const MODS = '((?:[\\w-]+\\s+){0,2})';
const describes = (words: string[], { name }: ReadIngredient) => {
  const own = name.toLowerCase().split(/\s+/);
  return words.every(word => DESCRIBES.test(word) || own.includes(word.toLowerCase()));
};

/** The share a quantity written right before the name stands for, or 'unsure', or null when none is written. */
function stated(before: string, ingredient: ReadIngredient): number | 'unsure' | null {
  const { quantity, unit } = ingredient;
  const of = '(?:of\\s+)?(?:(?:the|your)\\s+)?';
  // A part of the ingredient itself: "half the flour", "a quarter of the flour".
  for (const [words, share] of PARTS) {
    const part = new RegExp(`(?:^|\\s)(?<![\\d.]\\s*)(?<!\\bother\\s)${words}\\s+(?:of\\s+)?(?:the|your)\\s+${MODS}$`, 'i').exec(before);
    if (part && describes(part[1].split(/\s+/).filter(Boolean), ingredient) && !new RegExp(`${NUMBER}\\s*(?:and\\s+)?${words}`, 'i').test(before)) return share;
  }
  // A measure: "0.25 cups", "half a cup of", "a cup of", or a bare count of counted things.
  const lead = '(?:^|(?<=\\s))';
  const measured = new RegExp(`${lead}(${NUMBER}|half an?|a quarter(?: of an?)?|an?)\\s+([a-z]+\\.?)\\s+${of}${MODS}$`, 'i').exec(before);
  const counted = new RegExp(`${lead}(${NUMBER})\\s+(?:(?:large|small|medium|ripe|whole)\\s+)?$`, 'i').exec(before);
  const found = unit === null ? counted : measured && oneUnit(measured[2]) === oneUnit(unit) ? measured : null;
  if (found && quantity !== null && describes(found[3]?.split(/\s+/).filter(Boolean) ?? [], ingredient)) {
    // "1-2 cups", "2 to 3 cups", "1 and a half cups": what comes first changes the amount.
    if (/(?:\d|[¼½¾⅓⅔⅛⅜⅝⅞]|\b(?:and|to|or))\s*(?:-|–)?\s*$/i.test(before.slice(0, found.index))) return 'unsure';
    const written = found[1].toLowerCase();
    const number = written.startsWith('half') ? 0.5 : written.startsWith('a quarter') ? 0.25 : /^an?$/.test(written) ? 1 : parseAmount(found[1]);
    const share = number ? number / quantity : 0;
    return share > 0 && share <= 1.001 ? Math.min(1, share) : 'unsure';
  }
  return null;
}

/** What one mention of an ingredient claims of it. */
function claimAt(words: string, { from, to }: Mention, ingredient: ReadIngredient): Claim {
  // A full stop or comma ends a clause only before a space, so "0.25" stays whole.
  const clause = words.slice(0, from).split(/[.!?;](?=\s|$)|\bthen\b/i).at(-1)!.trimStart();
  const after = words.slice(to);
  if (NEGATED.test(clause)) return 'untouched';
  if (ASIDE_AFTER.test(after)) return 'untouched';
  if (HELD_BACK.test(after) || PART_AFTER.test(after.split(/\bthen\b|\band\b/i)[0]) || OTHER_THING.test(after) || /^\s*\(|^\s*,?\s*(?:about\s+)?\d/.test(after)) return 'unsure';

  const verb = [...clause.matchAll(ADDS)].at(-1);
  const aside = ASIDE_VERB.exec(verb ? clause.slice(verb.index + verb[0].length) : clause);
  const verbAsThing = new RegExp(`^\\s+(?:the|a|your)\\s+(?:[\\w-]+\\s+)?(?:surface|counter|board|pan|tin|table|dish|sheet|worktop)\\b`, 'i').test(after);
  if (aside || verbAsThing) return 'untouched';

  const said = stated(clause, ingredient);
  if (said !== null) return said;
  // What follows the verb, or the last comma: "the butter with half the caster ".
  const object = verb ? clause.slice(verb.index + verb[0].length) : clause;
  const item = object.split(/,|\band\b|\bwith\b|&/i).at(-1)!.trim();
  if (/\b(?:rest|remaining|remainder)\b/i.test(item)) return /^(?:(?:the|your)\s+)?(?:rest of (?:the|your)|remaining)(?:\s+[\w-]+){0,2}$/i.test(item) ? 'rest' : 'unsure';
  if (QUANTITY_WORD.test(item)) return 'unsure';
  if (!verb) return 'unsure';
  // "half the butter and flour", "a cup each of flour and sugar": an earlier part may carry over.
  if (/\beach\b/i.test(object) || (!/^(?:the|your)\b/i.test(item) && /\b(?:half|quarter|third|thirds|quarters|rest|remaining|some|most|part)\b/i.test(object))) return 'unsure';
  const plain = item.replace(/^(?:all(?:\s+of)?(?:\s+|$))?(?:(?:the|your)(?:\s+|$))?/i, '').split(/\s+/).filter(Boolean);
  return describes(plain, ingredient) ? 'whole' : 'unsure';
}

/** What a step's words claim of an ingredient over all its mentions. */
export function claim(words: string, ingredient: ReadIngredient, ingredients: ReadIngredient[]): Claim {
  const claims = [...new Set(mentions(words, ingredients).filter(mention => mention.id === ingredient.id)
    .map(mention => claimAt(words, mention, ingredient)))].filter(found => found !== 'untouched');
  return claims.length === 0 ? 'untouched' : claims.length === 1 ? claims[0] : 'unsure';
}

const same = (one: string, other: string) => new RegExp(`^${pattern(one)}$`, 'i').test(other.trim());

/**
 * `before` is what Julia read of the ingredients, `after` what they are now, and
 * `totals` the share of each that all the steps took together when opened.
 */
export function linkSteps(steps: EditedStep[], before: ReadIngredient[], after: ReadIngredient[], totals: Record<string, number>): Use[][] {
  const live = new Map(after.filter(item => !isHeading(item)).map(item => [item.id, item]));
  const old = new Map(before.map(item => [item.id, item]));
  const resized = (id: string) => old.has(id) && (old.get(id)!.quantity !== live.get(id)!.quantity || old.get(id)!.unit !== live.get(id)!.unit);

  // Each step's uses in the order it had them: `share` as Julia read it, or `claim` from the new words.
  type Slot = { id: string; share?: number | null; claim?: Claim };
  const slots: Slot[][] = steps.map(({ words, original, uses }) => {
    const then = names(original, before);
    const now = names(words, after);
    const stillOld = names(words, before);
    const used = new Set(uses.map(use => use.ingredientId));
    const reworded = (id: string) => sentencesAbout(original, id, [before]) !== sentencesAbout(words, id, [before, after]);
    // Two ingredients renamed to one name must not both show in a step.
    const twin = (id: string) => uses.some(use => use.ingredientId !== id && live.has(use.ingredientId) && same(live.get(use.ingredientId)!.name, live.get(id)!.name));
    const gained = [...now].filter(id => !used.has(id) && !twin(id) && (!old.has(id) || !then.has(id) || reworded(id)));
    const read = (id: string) => claim(words, live.get(id)!, now.has(id) ? after : before);
    return [
      ...uses.filter(({ ingredientId: id }) => live.has(id) && !(then.has(id) && !stillOld.has(id) && !now.has(id))).map(({ ingredientId: id, share }) => {
        // A quantity written in the words is a part of the whole, so a new whole changes it.
        const fixed = !reworded(id) && !(resized(id) && share !== 1 && typeof read(id) === 'number');
        return fixed ? { id, share } : { id, claim: read(id) };
      }),
      ...gained.map(id => ({ id, claim: read(id) })),
    ];
  });

  const all = slots.flat();
  const others = (mine: Slot) => all.filter(slot => slot !== mine && slot.id === mine.id);
  const taken = (mine: Slot) => others(mine).reduce((sum, slot) => sum + (slot.share ?? (typeof slot.claim === 'number' ? slot.claim : 0)), 0);
  // "The rest" that Julia read no longer holds when the other steps now take something else.
  for (const slot of all) {
    if (slot.share == null || !live.has(slot.id) || totals[slot.id] === undefined) continue;
    const step = steps[slots.findIndex(list => list.includes(slot))];
    if (claim(step.words, live.get(slot.id)!, after) === 'rest' && Math.abs(taken(slot) - (totals[slot.id] - slot.share)) > 0.001) {
      slot.claim = 'rest';
      delete slot.share;
    }
  }
  // The whole or the rest is given only when exactly one step asks and every other is certain.
  const shareOf = (slot: Slot): number | null => {
    if (slot.share !== undefined) return slot.share;
    if (typeof slot.claim === 'number') return slot.claim;
    const rivals = others(slot).filter(other => other.claim === 'whole' || other.claim === 'rest' || other.claim === 'unsure');
    if (rivals.length) return null;
    const left = 1 - taken(slot);
    if (slot.claim === 'whole') return taken(slot) === 0 ? 1 : null;
    return slot.claim === 'rest' && taken(slot) > 0 && left > 0.001 ? left : null;
  };
  return slots.map(step => step.map(slot => ({ ingredientId: slot.id, share: shareOf(slot) })));
}
