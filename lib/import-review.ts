import { formatAmount, readingAmounts } from './recipe-display.js';
import type { IngredientEdit } from './recipe-edit.ts';
import { pluralizeName } from './recipe-reading/pluralize.js';
import { isWebAddress, MAX_TITLE_LENGTH, MAX_YIELD_LENGTH } from './recipe-record.js';
import { parseReading } from './recipe-reading/shape.js';
import { flagsFor } from './recipe-reading/validate.js';
import type { Reading, ReadIngredient } from './recipe-reading/shape.js';
import { parseTotalTime, TOTAL_TIME_PROBLEM } from './total-time.ts';
import { unitOf } from './units.ts';

// The words and the checks of the import screens, kept apart from the screens
// so they can be read and tested in one place.

const PASTE = 'Open the recipe, select the whole page, copy it, and paste it here.';

// `paste` means the page is there and Julia cannot get the recipe out of it, so
// the screen sets the link aside and asks for the text. Any other link stays in
// the box to be checked or tried again.
const PROBLEMS = {
  empty: { text: "Paste a link or a recipe's text first." },
  offline: { text: 'Reading a link needs a connection. Your link is still here, so try again when you are back online.' },
  'bad-address': { text: "Julia cannot open that link. Check it, or paste the recipe's text instead." },
  failed: { text: "Julia could not read that link just now. Try again in a moment, or paste the recipe's text instead." },
  blocked: { text: 'This site does not let Julia read its recipes.', paste: true },
  'no-recipe': { text: 'Julia opened that link but could not pick out a recipe.', paste: true },
  'not-a-page': { text: "That link does not open a web page. Use the recipe's own page, or paste its text instead." },
  'not-found': { text: "Julia found no page at that link. Check it, or paste the recipe's text instead." },
  unreachable: { text: "Julia could not reach that site. Check the link, try again in a moment, or paste the recipe's text instead." },
  timeout: { text: "That site took too long to answer. Try again in a moment, or paste the recipe's text instead." },
};

/** `status` is an answer from /api/recipe-import, or empty or offline. */
export function importProblem(status: string) {
  const problem: { text: string; paste?: boolean } = PROBLEMS[status as keyof typeof PROBLEMS] ?? PROBLEMS.failed;
  return { paste: false, ...problem, how: problem.paste ? PASTE : '' };
}

// A box's words as they are stored, and as the AI is given them.
const boxText = (form: FormData, name: string) => String(form.get(name) ?? '').replaceAll('\r\n', '\n').trim();

/** The two texts an AI reading is made from. A reading is current only while both are unchanged. */
export function readingText(form: FormData) {
  return { ingredients: boxText(form, 'ingredients'), steps: boxText(form, 'steps') };
}

/**
 * What the server's answer to a reading comes to on screen: the reading with its
 * flags, or a plain sentence that always names the HTTP status. `body` is the
 * answer's JSON, or null when it was not JSON, and `text` is what was sent.
 */
export function readingAnswer(status: number, body: any, text: { ingredients: string; steps: string }) {
  if (status === 200) {
    const reading = parseReading(body?.reading, text.ingredients, text.steps);
    if (reading) return { reading, flags: flagsFor(reading, text), standIn: body.standIn === true };
  }
  const message = typeof body?.message === 'string' ? body.message
    : status === 200 ? 'The server\'s answer did not match the recipe, so none of it was used.'
      : status === 401 ? 'Julia needs you to sign in again before the AI can read this.'
        : status === 403 ? 'This account may not have recipes read.'
          : 'The AI reading did not work.';
  return { problem: `${message} (HTTP ${status})` };
}

/** How much of an ingredient a step uses, in words. */
export function shareWords(share: number | null) {
  if (share === null) return 'no amount given';
  if (share === 1) return 'uses all';
  if (share === 0.5) return 'uses half';
  return `uses ${formatAmount({ us: { value: share, unit: '' } }, 'us')} of it`;
}

/** An amount as its box shows it, written as the recipe page writes it. */
export function amountText(quantity: number | null) {
  return quantity === null ? '' : formatAmount({ us: { value: quantity, unit: '' } }, 'us');
}

/**
 * What was typed in an amount box: a number above 0, null when the box is
 * empty, and undefined when it is neither. `typed` is such as 2, 2.5, 1/2, 1 1/2 or ½.
 */
export function parseAmount(typed: string): number | null | undefined {
  // NFKC spells a fraction sign out, so "1½" is read as "1 1/2".
  const text = typed.replace(/[¼-¾⅐-⅞]/g, sign => ` ${sign.normalize('NFKC')}`)
    .replaceAll('⁄', '/').trim().replace(/\s+/g, ' ').replace(/(\d),(?=\d{3}(?!\d))/g, '$1');
  if (!text) return null;
  const fraction = /^(?:(\d+)[ -])?(\d+)\/(\d+)$/.exec(text);
  const number = fraction ? Number(fraction[1] ?? 0) + Number(fraction[2]) / Number(fraction[3])
    : /^(\d+(\.\d*)?|\.\d+)$/.test(text) ? Number(text) : undefined;
  return number !== undefined && Number.isFinite(number) && number > 0 ? number : undefined;
}

const WORD = /\p{L}+(?:['’]\p{L}+)*/gu;
// Words that only join others, and the short units `unitOf` does not know. Neither is ever kept as a note.
// "e" is what is left of "e.g.", as "g" is a unit.
const JOINING = /^(?:of|a|an|the|and|or|to|plus|about|x|e)$/;
const SHORT_UNIT = /^(?:t|c|tbs|tbl|gms?)$/;

const folded = (word: string) => word.toLowerCase().replaceAll('’', "'");
const sameWord = (one: string, other: string) => one === other || pluralizeName(one, 2) === other || pluralizeName(other, 2) === one;

/**
 * The note as the Edit and review screens open it: the one Julia read, then the words of the line
 * that neither the name, the unit nor that note holds, so that a rewritten line loses none of them.
 * It compares words and never looks for an amount.
 */
export function openedNote({ name, unit, notes }: ReadIngredient, line: string): string | null {
  const held = [name, unit, notes].join(' ').match(WORD)?.map(folded) ?? [];
  const runs: { start: number; end: number }[] = [];
  for (const found of line.matchAll(WORD)) {
    const word = folded(found[0]);
    const at = held.findIndex(other => sameWord(word, other));
    if (at >= 0) held.splice(at, 1);
    if (at >= 0 || JOINING.test(word) || SHORT_UNIT.test(word) || unitOf(word)) continue;
    const run = { start: found.index, end: found.index + found[0].length };
    const last = runs.at(-1);
    // Words that stood together stay together.
    if (last && /^[\s-]+$/.test(line.slice(last.end, run.start))) last.end = run.end;
    else runs.push(run);
  }
  return [notes, ...runs.map(({ start, end }) => line.slice(start, end))].filter(Boolean).join(', ') || null;
}

/** A note with a figure has a box of its own: any other is only shown. */
export const holdsFigure = (note: string | null) => /[\d¼-¾⅐-⅞]/.test(note ?? '');

/** An ingredient as a line of the recipe, for one whose boxes were changed. */
export function writtenLine(ingredient: ReadIngredient): string {
  const [row] = readingAmounts({ version: 1, ingredients: [ingredient], steps: [] }).ingredients;
  const { amount = '', name, notes } = row as { amount?: string; name: string; notes?: string | null };
  const aside = notes ? `${/^or\b/i.test(notes) ? ' ' : ', '}${notes}` : '';
  // With no amount the screens show no unit, but the line keeps the one typed.
  return `${[amount || ingredient.unit, name].filter(Boolean).join(' ')}${aside}`;
}

/**
 * One ingredient with what was typed in its boxes. `line` is its words, '' for a new one. Where a box
 * was `reworded` the note is the one on screen; otherwise the ingredient's note is left as it was.
 * With `badAmount` the amount box holds no number, and the result must not be saved.
 */
export function editedIngredient(ingredient: ReadIngredient, edit: IngredientEdit, line: string) {
  const read = { ...ingredient };
  let badAmount = false;
  if (edit.quantity !== undefined && edit.quantity !== amountText(ingredient.quantity)) {
    const quantity = parseAmount(edit.quantity);
    if (quantity === undefined) badAmount = true;
    else read.quantity = quantity;
  }
  if (edit.unit !== undefined) read.unit = edit.unit.trim() || null;
  if (edit.name !== undefined) read.name = edit.name.trim();
  if (edit.icon !== undefined) read.icon = edit.icon;
  const opened = openedNote(ingredient, line);
  const note = edit.notes === undefined ? opened : edit.notes.trim() || null;
  const reworded = read.quantity !== ingredient.quantity || read.unit !== ingredient.unit || read.name !== ingredient.name || note !== opened;
  // The one note that would turn the line into a heading.
  if (reworded) read.notes = note === 'heading' ? 'Heading' : note;
  return { read, reworded, badAmount };
}

/**
 * The reading and the ingredient lines with the owner's changes laid over them. `edits` holds only what
 * was touched, by ingredient id, so everything else stays exactly as it was read and written.
 * `badAmounts` and `unnamed` name the ingredients that must not be saved as they are.
 */
export function editedReading(reading: Reading, edits: Record<string, IngredientEdit>, text: string) {
  const lines = text.split('\n');
  const badAmounts: string[] = [];
  const unnamed: string[] = [];
  const ingredients = reading.ingredients.map(ingredient => {
    const edit = edits[ingredient.id];
    if (!edit) return ingredient;
    const { read, reworded, badAmount } = editedIngredient(ingredient, edit, lines[ingredient.line]);
    if (badAmount) badAmounts.push(ingredient.id);
    if (reworded) {
      // A line with no name is not written: it could come out empty, and the reading would not fit.
      if (read.name) lines[ingredient.line] = writtenLine(read);
      else unnamed.push(ingredient.id);
    }
    return read;
  });
  return { reading: { ...reading, ingredients }, ingredients: lines.join('\n'), badAmounts, unnamed };
}

const either = new Intl.ListFormat('en-GB', { type: 'disjunction' });

/** One plain sentence or two about what the draft lacks, or '' when it lacks nothing. */
export function missingNote(draft: { title?: string; yield?: string; totalMinutes?: number | null; ingredients: string; steps: string; unsure?: boolean; doubts?: string[] }) {
  if (!draft.ingredients && !draft.steps) {
    return 'Julia could not tell which lines are the ingredients and which are the steps. Everything you pasted is under Left out, so copy the parts you want into the boxes.';
  }
  const missing = [
    !draft.title && 'a title', !draft.yield && 'how many it serves', !draft.totalMinutes && 'the total time',
    !draft.ingredients && 'the ingredients', !draft.steps && 'the preparation',
  ].filter((part): part is string => Boolean(part));
  return [
    draft.unsure && !draft.doubts?.length && 'Some lines that look like part of this recipe did not fit. Look through Left out before you keep it.',
    missing.length && `Julia did not find ${either.format(missing)}. Add what you know, and leave the rest blank.`,
  ].filter(Boolean).join(' ');
}

type Words = { field: string; text: string };
type Fields = { title: string; ingredients: string; steps: string; yield?: string; totalMinutes?: number; source?: string };
type Checked =
  | { fields: Fields; ask?: Words; problem?: undefined }
  | { problem: Words; fields?: undefined; ask?: undefined };

/**
 * Turns the review form into the fields to store, or names the first field to fix.
 * A recipe kept without its ingredients or its steps is allowed but rarely
 * meant, so `ask` names the empty box and what to say before keeping it anyway.
 */
export function fieldsToKeep(form: FormData): Checked {
  const text = (name: string) => boxText(form, name);
  const [title, made, minutes, ingredients, steps, link] = ['title', 'yield', 'totalMinutes', 'ingredients', 'steps', 'source'].map(text);
  const source = link && !/^[a-z]+:/i.test(link) ? `https://${link}` : link;
  const wrong = (field: string, message: string): Checked => ({ problem: { field, text: message } });
  if (!title) return wrong('title', 'Give the recipe a title before you keep it.');
  if (title.length > MAX_TITLE_LENGTH) return wrong('title', 'That title is too long. Shorten it before you keep the recipe.');
  if (made.length > MAX_YIELD_LENGTH) return wrong('yield', 'Shorten how many it serves to a few words, such as 4 servings.');
  const totalMinutes = parseTotalTime(minutes);
  if (totalMinutes === undefined) return wrong('totalMinutes', TOTAL_TIME_PROBLEM);
  if (!ingredients && !steps) return wrong('ingredients', 'Add the ingredients or the preparation before you keep it.');
  if (source && !(isWebAddress(source) && new URL(source).hostname.includes('.'))) return wrong('source', 'That is not a web link. Fix it, or leave it blank.');
  const empty = !ingredients ? ['ingredients', 'ingredients'] : !steps ? ['steps', 'preparation'] : null;
  const ask = empty && { field: empty[0], text: `This recipe has no ${empty[1]}. Add ${empty[0] === 'steps' ? 'it' : 'them'} below, or press Keep again to keep the recipe without.` };
  return { ...(ask ? { ask } : {}), fields: { title, ingredients, steps, ...(made ? { yield: made } : {}), ...(totalMinutes === null ? {} : { totalMinutes }), ...(source ? { source } : {}) } };
}
