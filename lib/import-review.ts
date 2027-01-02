import { formatAmount, readingAmounts } from './recipe-display.js';
import { amountSpan, NOTE_BREAK, NUMBER, numberOf, UNIT_WORDS, withoutOldMeasure } from './scale.ts';
import { unitOf } from './units.ts';
import { isWebAddress, MAX_TITLE_LENGTH, MAX_YIELD_LENGTH } from './recipe-record.js';
import { isHeading, parseReading } from './recipe-reading/shape.js';
import { flagsFor } from './recipe-reading/validate.js';
import type { Reading, ReadIngredient } from './recipe-reading/shape.js';
import { parseTotalTime, TOTAL_TIME_PROBLEM } from './total-time.ts';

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

export type IngredientEdit = { quantity?: string; unit?: string; name?: string; icon?: string | null };

/** What the reading says of a row, as a line of a recipe would open: "2 cups". */
function saidAmount(ingredient: ReadIngredient): { amount: string; name: string; notes?: string | null } {
  const [row] = readingAmounts({ version: 1, ingredients: [ingredient], steps: [] }).ingredients;
  const { amount, name, notes } = row as { amount?: string; name: string; notes?: string | null };
  // With no amount the screens show no unit, but the line keeps the one typed.
  return { amount: amount || ingredient.unit || '', name, notes };
}

/** A whole line from the reading alone, for a line that has no words of the recipe to keep. */
function written(ingredient: ReadIngredient): string {
  const { amount, name, notes } = saidAmount(ingredient);
  const aside = notes ? `${/^or\b/i.test(notes) ? ' ' : ', '}${notes}` : '';
  return `${[amount, name].filter(Boolean).join(' ')}${aside}`;
}

const escaped = (words: string) => words.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** `line` with the name it gives changed, or null where it does not give it. */
function renamed(line: string, was: string, is: string): string | null {
  const found = was && new RegExp(`(?<![\\p{L}])${escaped(was)}(?:e?s)?(?![\\p{L}])`, 'iu').exec(line);
  return found ? `${line.slice(0, found.index)}${is}${line.slice(found.index + found[0].length)}` : null;
}

const FIGURE = new RegExp(`(${NUMBER})(?:\\s*-?\\s*(${UNIT_WORDS})(?![\\p{L}])\\.?)?`, 'giu');
const figuresIn = (text: string) => [...text.matchAll(FIGURE)].map(([, number, unit]) => {
  const of = unit ? unitOf(unit) : null;
  return `${numberOf(number)} ${of ? `${of.kind} ${of.size}` : unit ?? ''}`;
});

/** `notes` without what holds only figures that `line` said and `words`, the corrected line, no longer does. */
function withoutGone(notes: string, line: string, words: string): string {
  const left = figuresIn(words);
  const gone = figuresIn(line).filter(figure => {
    const at = left.indexOf(figure);
    if (at >= 0) left.splice(at, 1);
    return at < 0;
  });
  const went = (part: string) => {
    const said = figuresIn(part);
    return said.length > 0 && said.every(figure => gone.includes(figure)) && !/\p{L}/u.test(part.replace(FIGURE, '').replace(/\b(?:or|about|to)\b/gi, ''));
  };
  const parts = notes.replace(/\s*\(([^()]*)\)/g, (aside, inner: string) => (went(inner) ? '' : aside)).split(new RegExp(`(${NOTE_BREAK}\\s*)`));
  const kept = parts.flatMap((part, at) => (at % 2 || went(part) || !part.trim() ? [] : [(at ? parts[at - 1] : '') + part]));
  return kept.join('').replace(/^[\s,;]+/, '');
}

/**
 * One ingredient with the owner's changes, as the reading's row and as the recipe's line, which are
 * both saved. The line is what was typed in place of its whole amount, then the recipe's own words;
 * what only said the old amount again goes from both. `badAmount` is an amount box with no number.
 */
export function applyIngredientEdit(line: string, ingredient: ReadIngredient, edit: IngredientEdit) {
  const changed = { ...ingredient };
  let badAmount = false;
  if (edit.quantity !== undefined && edit.quantity !== amountText(ingredient.quantity)) {
    const quantity = parseAmount(edit.quantity);
    if (quantity === undefined) badAmount = true;
    else changed.quantity = quantity;
  }
  if (edit.unit !== undefined) changed.unit = edit.unit.trim() || null;
  if (edit.name !== undefined) changed.name = edit.name.trim();
  if (edit.icon !== undefined) changed.icon = edit.icon;

  const [was, is] = [unitOf(ingredient.unit), unitOf(changed.unit)];
  const sameUnit = was && is ? was.kind === is.kind && was.size === is.size : changed.unit === ingredient.unit;
  const amountChanged = changed.quantity !== ingredient.quantity || !sameUnit;
  const nameChanged = changed.name !== ingredient.name;
  if (isHeading(ingredient) || !amountChanged && !nameChanged) return { ingredient: changed, line, badAmount };

  let words = line;
  if (amountChanged) {
    const { quantity, unit } = ingredient;
    const span = amountSpan(line, quantity, unit);
    const clean = (text: string) => (quantity === null ? text : withoutOldMeasure(text, quantity, unit));
    const { amount } = saidAmount(changed);
    const number = amountText(changed.quantity);
    // "3 garlic cloves" says its unit further on, so only the number is replaced.
    const typed = span?.numberOnly && sameUnit ? number : amount;
    const said = span?.between && typed.startsWith(number) ? `${number}${span.between}${typed.slice(number.length)}` : typed;
    if (span) words = `${line.slice(0, span.start)}${said}${span.start === span.end && said ? ' ' : ''}${clean(line.slice(span.end))}`;
    else words = said ? `${said} ${clean(line)}` : line;
    if (!said) words = words.replace(/^\s*(?:of\s+)?/i, '');
    if (ingredient.notes) {
      // A figure that went from the line goes from the note too.
      changed.notes = withoutGone(clean(ingredient.notes), line, words).trim() || null;
    }
  }
  // An added line has no words of the recipe to keep.
  if (!line.trim()) return { ingredient: changed, line: written(changed), badAmount };
  // A new name takes the old one's place; where the line does not give it, the line is made anew.
  if (nameChanged) words = renamed(words, ingredient.name, changed.name) ?? written(changed);
  return { ingredient: changed, line: words.replace(/ {2,}/g, ' ').trim(), badAmount };
}

/**
 * The reading and its ingredients' text with the owner's changes laid over them. `edits` holds only
 * what was touched, by ingredient id, so everything else stays exactly as it was read. `badAmounts`
 * names the ingredients whose amount box holds no number; they must not be saved.
 */
export function editedReading(reading: Reading, edits: Record<string, IngredientEdit>, text = '') {
  const badAmounts: string[] = [];
  const lines = text.split('\n');
  const ingredients = reading.ingredients.map(ingredient => {
    const edit = edits[ingredient.id];
    if (!edit) return ingredient;
    const applied = applyIngredientEdit(lines[ingredient.line] ?? '', ingredient, edit);
    if (applied.badAmount) badAmounts.push(ingredient.id);
    if (ingredient.line < lines.length) lines[ingredient.line] = applied.line;
    return applied.ingredient;
  });
  return { reading: { ...reading, ingredients }, badAmounts, ingredients: lines.join('\n') };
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
