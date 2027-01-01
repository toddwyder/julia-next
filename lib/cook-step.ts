// Cook mode's step for a written recipe. Where one step both dusts with an
// ingredient and mixes it in, its amount belongs where it is mixed in, so the
// dusting mention is hidden from the matcher that places amounts. So is a mention inside the name
// of something else, the "tahini" of "tahini dressing". No amount stands on what is not
// there, "no molasses left". Nor does the whole amount stand on what is left over, "the remaining
// molasses"; a share of it the reading worked out stays. The water of a vessel, "a pot of water",
// gives its amount to where water is added, later in the step or in a step the reading gives it to.

import { readingAmounts, writtenCookStep } from './recipe-display.js';
import { isHeading, linesOf, type Reading } from './recipe-reading/shape.js';
import { ingredientsFrom, namedIngredients, wordsOf } from './step-amounts.js';
import { claim, mentions } from './step-links.ts';

// Water said of a vessel or brought to the boil, "a pot of lightly salted water", and water that is not
// what the cook adds next, "salt the water", unless it is whisked in.
const OF_WATER = String.raw`(?:(?:cold|cool|warm|hot|lukewarm|tepid|boiling|boiled|just|simmering|iced?|salted|lightly|well|generously|heavily|very|fresh|clean)[\s,-]+)*water\b`;
const VES = '(?:pot|saucepan|pan|kettle|bowl|basin|tray|dish|bath)';
const VESSEL = [
  String.raw`\b${VES}\s+(?:of|full\s+of|filled\s+with)\s+${OF_WATER}`,
  String.raw`\bfill\s+(?:a|an|the)\s+(?:[\w-]+\s+){0,2}?${VES}\s+with\s+${OF_WATER}`,
  String.raw`\bbring\s+(?:(?:the|some)\s+)?${OF_WATER}(?=\s+(?:up\s+)?to\s+(?:a\s+)?(?:[\w-]+\s+)?(?:boil|simmer))`,
].map(source => new RegExp(source, 'gi'));
const NOT_ADDED = new RegExp(String.raw`\b(?:the|salt|more|extra|little|of|under|running)\s+${OF_WATER}`, 'gi');
const MIXED_IN = /\b(?:whisk|stir|mix|beat)\s+(?:in\s+the\s+water\b|the\s+water(?=\s+(?:into|with)\b))/gi;

type Content = { ingredients: string; steps: string; reading?: Reading };
type Piece = { text?: string; amount?: string; after?: boolean; key?: string };
type Row = { ingredientId: string; name: string; amount?: string; notes?: string | null };

// Up to three words after "no", "without" or "remaining", up to the first word that ends the thing
// named, or says what is being done: "without over-mixing". "without" may have an article first.
const GONE = /\b((?:(?:no|remaining)\s+|without\s+(?:(?:the|a|an)\s+)?))(?:(?!(?:the|a|an|and|or|in|on|of|to|from|then|until|left)\b|[\p{L}-]*ing\b)[\p{L}-]+[^\S\n]*){1,3}/giu;

// The name of a thing: up to four words, ending at punctuation or where what follows is no part of it:
// "in a small bowl", "and set aside".
// Words are whole, with space between them, so that a long one cannot be split over and over.
const WORD = String.raw`(?!(?:the|a|an|together|by|while|in|on|with|from|of|to|into|for)\b)[\p{L}'’-]+`;
// Where the name of a thing stops.
const END = String.raw`[^\S\n]*(?:[,:.;!?]|$)|[^\S\n]+(?:(?:by|while|in|on|with|from|using|for|then|until)|and\s+(?:set|let|keep|leave|put|chill|refrigerate|reserve))\b`;
const NAME = String.raw`(${WORD}(?:[^\S\n]+${WORD}){0,3}?)(?=${END})`;
// Where a sentence opens, after its number if it has one.
const OPENS = String.raw`(?:^\W*(?:\d+[.)]\s*)?|[.!?;:]\s+)`;
const AN = String.raw`(?:(?:the|a|an|your)\s+)?`;
// A short word or clause before the comma leaves what follows an opening: "Meanwhile," "To serve,".
const LEAD = String.raw`(?:[^\s,.!?;:]+[^\S\n]+){0,5}[^\s,.!?;:]+,\s*`;
// What a step says it is making: "For the X," or "To make X:" opening a sentence, "make the X" or
// "ingredients for X" anywhere. "Start with X:" and "Meanwhile, for the X," count only where the name
// is set off as a label.
// After a short opening "for the X," may as well be a reason, "for the garlic burns easily", so such
// a name takes an amount off only where the step names the ingredient again.
const OPENED = new RegExp(String.raw`${OPENS}${LEAD}for(?:\s+making)?\s+${AN}${NAME}(?=(?:[^\S\n]+(?:in|on|over|with|using)\b[^,.!?;:]*)?[,:])`, 'dgiu');
// "Make a soak for the chickpeas" names what the soak is for, which is not added here either.
const MEANT = new RegExp(String.raw`\b(?:make|prepare)\s+(?:the|a|an|your)\s+[\p{L}'’-]+\s+for\s+${AN}${NAME}`, 'dgiu');
// The step takes all that the thing is made of, so its name is no ingredient the cook handles:
// "tip all the ingredients into a jug". "All the other ingredients", or those of something else, are not that.
const ALL = /(?<!\bof\s)\b(?:all(?:\s+of)?(?:\s+the)?|the)\s+ingredients\b(?!\s+(?:for|of|except|but|from|listed)\b)/iu;
const ALL_FOR = /\bingredients\s+for\s+(?:(?:the|a|an|your)\s+)?([^,.!?;:]+)/giu;
const MAKES = [
  String.raw`${OPENS}(?:to\s+(?:make|prepare|assemble)|for(?:\s+making)?)\s+${AN}${NAME}`,
  String.raw`${OPENS}start\s+with\s+${AN}${NAME}(?=:)`,
  String.raw`\b(?:(?:make|making|prepare|preparing|assemble)\s+(?:the|a|an|your)|ingredients\s+for(?:\s+(?:the|a|an|your))?)\s+${NAME}`,
].map(source => new RegExp(source, 'dgiu')).concat(OPENED, MEANT);
// A noun right after a name that makes another thing of it: "horseradish cream". The second list
// is also part of ingredients' own names, "maple syrup", so the recipe has to show the thing.
const MADE = 'dressing|mixture|cream|filling|glaze|vinaigrette|drizzle|salad|relish|topping|crumb';
const SHOWN = 'sauce|butter|oil|paste|water|brine|base|syrup|marinade|stock|dip|batter';
const HEAD = new RegExp(String.raw`^(?:-[\p{L}]+){0,3}[ -](${MADE}|${SHOWN})s?\b`, 'iu');
const PLAIN = /^(?:the|a|an|your|fresh|large|small|medium|ripe|whole|chopped|sliced|diced|cooked|raw)$/i;

// A clause that says how things stand, not what the cook adds: "until the seeds are brown".
const STATE = /(?<!\b(?:at|such|well)\s)\b(?:until|when|once|as(?!\s+well\b))\b(?:(?!\bthen\b)(?![,;:.!?](?:\s|$))[^])*/gi;

// Words that leave a thing itself: "unsalted butter" is butter, "olive oil" and "soy sauce" are other things.
const STILL = /^(?:unsalted|salted|softened|melted|cold|warm|hot|boiling|lukewarm|iced|plain|fresh|vegan|plant-based|dairy-free)\s+/i;

// An amount put before "beaten egg" would split "fork-beaten".
const COMPOUND = /\p{L}-(?:\p{L}+(?:ed|en)|ground)\s+$/iu;
// The hyphenated word before a name. Most only describe it, "semi-sweet chocolate"; one that holds an
// ingredient is part of the name, and an amount before "paste" would split "tomato-basil paste".
const HYPHENED = /(?<!\S)\S*\p{L}[-‐‑–]\p{L}+(?=\s+$)/u;

type Named = { key: string; id: string | number; words: Set<string> };
type Span = { from: number; to: number };
type Label = [from: number, to: number, opened: boolean];

const singular = (word: string) => word.toLowerCase().replace(/ies$/, 'y').replace(/(?<=[^s])s$/, '');
const plain = (word: string) => word.toLowerCase().replace(/[ -]/g, '');

/** What the matcher that places amounts looks for in this step. */
function matcherFor(content: Content, stepId: string): Named[] {
  if (!content.reading) return ingredientsFrom(content.ingredients);
  const lines = content.ingredients.split('\n');
  const words = new Map(content.reading.ingredients.map(({ id, line, name }) => [id, wordsOf(`${lines[line]} ${name}`)]));
  return namedIngredients(readingAmounts(content.reading).steps.get(stepId) ?? []).map((item: Omit<Named, 'words'>) => ({ ...item, words: words.get(String(item.id))! }));
}

const labels = (text: string) => MAKES.flatMap(pattern => [...text.matchAll(pattern)]
  .map((match): Label => [...match.indices![1]!, pattern === OPENED || pattern === MEANT]));

/** Whether the recipe shows `head` as a thing of its own: made in a step, a heading, or an ingredient that is that thing by itself. */
function shown(content: Content, head: string, id: string | number): boolean {
  const word = new RegExp(String.raw`\b${head}s?\b`, 'i');
  const lines = content.ingredients.split('\n');
  const listed = content.reading
    ? content.reading.ingredients.map(item => ({ id: item.id as string | number, name: item.name, heading: isHeading(item) }))
    // The longest name of each comes first, and is its own.
    : ingredientsFrom(content.ingredients).filter((item: Named, i: number, all: Named[]) => all.findIndex(one => one.id === item.id) === i)
      .map((item: Named) => ({ id: item.id, name: item.key, heading: false }));
  return listed.some((item: { id: string | number; name: string; heading: boolean }) => item.heading ? word.test(item.name) : item.id !== id && singular(item.name.trim().replace(STILL, '')) === head)
    || lines.some(line => /:\s*$/.test(line) && word.test(line))
    || linesOf(content.steps).some(({ text }: { text: string }) => labels(text).some(([from, to]) => word.test(text.slice(from, to))));
}

/** Whether the clause that names the thing says it is made of all the ingredients it takes. */
function madeOfAll(instruction: string, from: number, to: number): boolean {
  const ends = [...instruction.matchAll(/\bthen\b|[.!?;](?=\s|$)/gi)].map(match => match.index);
  const clause = instruction.slice(ends.filter(end => end < from).at(-1) ?? 0, ends.find(end => end >= to));
  const name = instruction.slice(from, to).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return ALL.test(clause) || [...clause.matchAll(ALL_FOR)].some(match => new RegExp(`\\b${name}(?=${END})`, 'i').test(match[1]!.trim()));
}

/** The mentions that are part of another thing's name, which gets no amount. */
function partsOfThings(content: Content, stepId: string, instruction: string): Span[] {
  const matcher = matcherFor(content, stepId);
  const found: (Span & Named)[] = [];
  // The same names, longest first, as the matcher itself finds them.
  for (const item of matcher) {
    const name = item.key.split(/\s+/).map(word => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+');
    for (const match of instruction.matchAll(new RegExp(`\\b${name}(?:e?s)?\\b`, 'gi'))) {
      const [from, to] = [match.index, match.index + match[0].length];
      if (!found.some(other => from < other.to && to > other.from)) found.push({ ...item, from, to });
    }
  }
  const spans = labels(instruction);
  // A thing of several words keeps its name wherever the step says it again.
  for (const [from, to, opened] of spans.slice()) {
    const name = instruction.slice(from, to).trim();
    if (!/[\s-]/.test(name)) continue;
    const again = new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
    for (const match of instruction.matchAll(again)) if (match.index !== from) spans.push([match.index, match.index + name.length, opened]);
  }
  const inSpan = ({ from }: Span) => spans.find(([start, end]) => from >= start && from < end);
  const states = [...instruction.matchAll(STATE)].map(match => [match.index, match.index + match[0].length]);
  const inState = ({ from }: Span) => states.some(([start, end]) => from >= start && from < end);
  found.sort((a, b) => a.from - b.from);
  const things: Span[] = [];
  for (const mention of found) {
    // "X-water" names another thing. The names are matched longest first, so an ingredient's own hyphen
    // is inside its mention.
    if (/^[-‐‑–](?=\p{L})/u.test(instruction.slice(mention.to))) {
      things.push(mention);
      continue;
    }
    const after = HEAD.exec(instruction.slice(mention.to));
    const head = after?.[1].toLowerCase();
    if (head && !mention.words.has(head) && (new RegExp(`^(?:${MADE})$`).test(head) || shown(content, head, mention.id))) {
      // The noun goes too, or an ingredient called "butter" would put its amount on "garlic butter".
      const end = mention.to + after![0].length;
      things.push(mention, { from: end - after![1].length, to: end });
      continue;
    }
    const span = inSpan(mention);
    if (!span) continue;
    if (madeOfAll(instruction, span[0], span[1])) {
      things.push(mention);
      continue;
    }
    const own = new Set(instruction.slice(mention.from, mention.to).split(/[\s-]+/).map(singular));
    const extra = instruction.slice(span[0], span[1]).split(/[\s-]+/).filter(Boolean)
      .some(word => !PLAIN.test(word) && !own.has(singular(word)) && !mention.words.has(plain(word)));
    if ((extra && spans.some(([start, end, opened]) => !opened && mention.from >= start && mention.from < end))
      || found.some(other => other.id === mention.id && !inSpan(other) && !inState(other))) things.push(mention);
  }
  // The "garlic" of "wild garlic" is that other ingredient's, where this one is named by itself later
  // in the same sentence.
  const sentences = [...instruction.matchAll(/[.!?](?=\s|$)/g)].map(match => match.index);
  const sentence = (at: number) => sentences.filter(end => end < at).length;
  const another = ({ id, key, from }: Span & Named) => {
    const word = /([\p{L}'’-]+)[^\S\n]+$/u.exec(instruction.slice(0, from))?.[1];
    // A word that leaves the thing itself makes no other thing: "melted butter".
    return !!word && !STILL.test(`${word} `) && !PLAIN.test(word) && !!content.reading?.ingredients.some(one => one.id !== id && ` ${one.name} `.toLowerCase().includes(` ${word} ${key} `.toLowerCase()));
  };
  things.push(...found.filter(mention => another(mention) && found.some(other => other.id === mention.id && other.from > mention.from && sentence(other.from) === sentence(mention.from)
    && !inState(other) && !another(other))));
  // The amount only leaves a vessel's water for a better place, never for none.
  const ends = (pattern: RegExp) => [...instruction.matchAll(pattern)].map(match => match.index + match[0].length);
  const vessel = new Set(VESSEL.flatMap(ends));
  const mixed = new Set(ends(MIXED_IN));
  const passing = new Set(ends(NOT_ADDED).filter(end => !mixed.has(end)));
  for (const id of new Set(found.map(mention => mention.id))) {
    const [first, ...later] = found.filter(mention => mention.id === id && !things.includes(mention));
    if (!first || !vessel.has(first.to)) continue;
    const better = later.find(mention => !vessel.has(mention.to) && !passing.has(mention.to) && !inState(mention));
    // Else to another step the reading gives it to, one that fills no vessel.
    const elsewhere = content.reading?.steps.some(({ line, uses }) => `written-${line}` !== stepId && uses.some(use => use.ingredientId === id)
      && !VESSEL.some(pattern => content.steps.split('\n')[line]!.search(pattern) >= 0));
    if (better) things.push(first, ...later.filter(mention => mention.from < better.from));
    else if (elsewhere) things.push(first, ...later);
  }
  // An amount moved off a thing does not land where nothing is added or inside a word; it is listed
  // under the step.
  const moved = new Set(found.filter((mention, i) => things.includes(mention) && found.findIndex(other => other.id === mention.id) === i).map(mention => mention.id));
  const splits = ({ from }: Span) => {
    const word = HYPHENED.exec(instruction.slice(0, from));
    return COMPOUND.test(instruction.slice(0, from)) || (!!word && found.some(other => other.from >= word.index && other.to <= from));
  };
  things.push(...found.filter(mention => moved.has(mention.id) && !things.includes(mention) && (inState(mention) || splits(mention))));
  return things.sort((a, b) => a.from - b.from).filter((one, i, all) => !i || one.from >= all[i - 1].to);
}

export function cookStep(content: Content, step: { id: string; instruction: string }): { pieces: Piece[]; rows?: Row[] } {
  const { instruction } = step;
  const ingredients = content.reading?.ingredients ?? [];
  // Each clause of the step, judged on its own.
  const clauses = instruction.split(/(\bthen\b|[.!?;](?=\s|$))/i);
  let at = 0;
  const found = clauses.map(clause => {
    const start = at;
    at += clause.length;
    return mentions(clause, ingredients).map(mention => ({
      id: mention.id, from: start + mention.from, to: start + mention.to,
      untouched: claim(clause, ingredients.find(item => item.id === mention.id)!, ingredients) === 'untouched',
    }));
  }).flat().sort((a, b) => a.from - b.from);
  const dusting = found.filter(({ id, untouched }) => untouched && found.some(other => other.id === id && !other.untouched));
  const things = partsOfThings(content, step.id, instruction);
  const hide = [...things, ...dusting.filter(one => !things.some(thing => one.from < thing.to && one.to > thing.from))];
  let masked = instruction;
  const hidden: string[] = [];
  for (const { from, to } of hide.sort((a, b) => a.from - b.from)) {
    hidden.push(instruction.slice(from, to));
    masked = masked.slice(0, from) + '_'.repeat(to - from) + masked.slice(to);
  }
  const cooked = writtenCookStep(content, { ...step, instruction: masked }) as { pieces: Piece[]; rows?: Row[] };
  // The hidden words go back into the pieces in the order they came out.
  const placed = cooked.pieces.map(piece => (piece.text === undefined ? piece : { ...piece, text: piece.text.replace(/_+/g, () => hidden.shift()!) }));
  // An amount placed on what is said to be absent is taken away, and not given to a later mention.
  const gone = [...instruction.matchAll(GONE)]
    // "without the butter burning" is about what happens to the butter, which is there.
    .filter(match => !(/^without/i.test(match[1]) && /^[\p{L}-]*ing\b/u.test(instruction.slice(match.index + match[0].length))))
    .map(match => ({
    from: match.index + match[1].length, to: match.index + match[0].trimEnd().length, left: /^remaining/i.test(match[1]),
  }));
  const named = namedIngredients(cooked.rows ?? []);
  const uses = content.reading?.steps.find(({ line }) => `written-${line}` === step.id)?.uses ?? [];
  /** Whether the amount is all of the ingredient, and no share of it worked out for this step. */
  const whole = (piece: Piece) => {
    const id = named.find((item: { key: string; amount?: string }) => item.key === piece.key && item.amount === piece.amount)?.id;
    return (uses.find(use => use.ingredientId === id)?.share ?? 1) >= 1;
  };
  // Where each piece of text stands in the step: an amount before a name may have taken the place of "the".
  let read = 0;
  const spans = placed.map(piece => {
    if (piece.text === undefined) return null;
    const from = instruction.indexOf(piece.text, read);
    read = from + piece.text.length;
    return { from, to: read };
  });
  const dropped = placed.map((piece, i) => {
    if (piece.text !== undefined) return false;
    // After the name it sits at the name's end, and before the name at its start.
    const at = piece.after ? spans[i - 1]?.to : spans[i + 1]?.from;
    return at !== undefined && gone.some(({ from, to, left }) => (piece.after ? at > from && at <= to : at >= from && at < to) && (!left || whole(piece)));
  });
  const pieces = placed.flatMap((piece, i) => {
    if (dropped[i]) return [];
    // A "the" that the amount had taken the place of goes back with it gone.
    if (!dropped[i - 1] || placed[i - 1].after || !spans[i - 2] || !spans[i]) return [piece];
    return [{ ...piece, text: instruction.slice(spans[i - 2]!.to, spans[i]!.from) + piece.text }];
  });
  return { ...cooked, pieces };
}
