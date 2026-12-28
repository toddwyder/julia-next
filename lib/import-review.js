import { formatAmount } from './recipe-display.js';
import { isWebAddress, MAX_TITLE_LENGTH, MAX_TOTAL_MINUTES, MAX_YIELD_LENGTH } from './recipe-record.js';
import { parseReading } from './recipe-reading/shape.js';
import { flagsFor } from './recipe-reading/validate.js';

// The words and the checks of the import screens, kept apart from the screens
// so they can be read and tested in one place.

const PASTE = 'Open the recipe, select the whole page, copy it, and paste it here.';

// `paste` means the page is there and Julia cannot get the recipe out of it, so
// the screen sets the link aside and asks for the text. Any other link stays in
// the box to be checked or tried again.
const PROBLEMS = {
  empty: { text: "Paste a link or a recipe's text first." },
  'other-button': { text: 'That button was not made in this browser, so Julia has not read the page. Make it again in Settings, under Browser button, or press Read recipe to read the link.' },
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

/** @param {string} status an answer from /api/recipe-import, or empty or offline */
export function importProblem(status) {
  const problem = PROBLEMS[status] ?? PROBLEMS.failed;
  return { paste: false, ...problem, how: problem.paste ? PASTE : '' };
}

// A box's words as they are stored, and as the AI is given them.
const boxText = (form, name) => String(form.get(name) ?? '').replaceAll('\r\n', '\n').trim();

/** The two texts an AI reading is made from. A reading is current only while both are unchanged. */
export function readingText(form) {
  return { ingredients: boxText(form, 'ingredients'), steps: boxText(form, 'steps') };
}

/**
 * What the server's answer to a reading comes to on screen: the reading with its
 * flags, or a plain sentence that always names the HTTP status.
 * @param {number} status
 * @param {any} body the answer's JSON, or null when it was not JSON
 * @param {{ ingredients: string, steps: string }} text what was sent
 */
export function readingAnswer(status, body, text) {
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
export function shareWords(share) {
  if (share === null) return 'no amount given';
  if (share === 1) return 'uses all';
  if (share === 0.5) return 'uses half';
  return `uses ${formatAmount({ us: { value: share, unit: '' } }, 'us')} of it`;
}

/** An amount as its box shows it, written as the recipe page writes it. */
export function amountText(quantity) {
  return quantity === null ? '' : formatAmount({ us: { value: quantity, unit: '' } }, 'us');
}

/**
 * What was typed in an amount box: a number above 0, null when the box is
 * empty, and undefined when it is neither.
 * @param {string} typed such as 2, 2.5, 1/2, 1 1/2 or ½
 */
export function parseAmount(typed) {
  // NFKC spells a fraction sign out, so "1½" is read as "1 1/2".
  const text = typed.replace(/[¼-¾⅐-⅞]/g, sign => ` ${sign.normalize('NFKC')}`)
    .replaceAll('⁄', '/').trim().replace(/\s+/g, ' ').replace(/(\d),(?=\d{3}(?!\d))/g, '$1');
  if (!text) return null;
  const fraction = /^(?:(\d+)[ -])?(\d+)\/(\d+)$/.exec(text);
  const number = fraction ? Number(fraction[1] ?? 0) + fraction[2] / fraction[3]
    : /^(\d+(\.\d*)?|\.\d+)$/.test(text) ? Number(text) : undefined;
  return Number.isFinite(number) && number > 0 ? number : undefined;
}

/**
 * The reading with the owner's changes laid over it. `edits` holds only what was
 * touched, by ingredient id, so everything else stays exactly as it was read.
 * `badAmounts` names the ingredients whose amount box holds no number; they keep
 * the amount that was read and must not be saved.
 * @param {import('./recipe-reading/shape.js').Reading} reading
 * @param {Record<string, { quantity?: string, unit?: string, name?: string, icon?: string | null }>} edits
 */
export function editedReading(reading, edits) {
  const badAmounts = [];
  const ingredients = reading.ingredients.map(ingredient => {
    const edit = edits[ingredient.id];
    if (!edit) return ingredient;
    const changed = { ...ingredient };
    if (edit.quantity !== undefined && edit.quantity !== amountText(ingredient.quantity)) {
      const quantity = parseAmount(edit.quantity);
      if (quantity === undefined) badAmounts.push(ingredient.id);
      else changed.quantity = quantity;
    }
    if (edit.unit !== undefined) changed.unit = edit.unit.trim() || null;
    if (edit.name !== undefined) changed.name = edit.name.trim();
    if (edit.icon !== undefined) changed.icon = edit.icon;
    return changed;
  });
  return { reading: { ...reading, ingredients }, badAmounts };
}

const either = new Intl.ListFormat('en-GB', { type: 'disjunction' });

/** One plain sentence or two about what the draft lacks, or '' when it lacks nothing. */
export function missingNote(draft) {
  if (!draft.ingredients && !draft.steps) {
    return 'Julia could not tell which lines are the ingredients and which are the steps. Everything you pasted is under Left out, so copy the parts you want into the boxes.';
  }
  const missing = [
    !draft.title && 'a title', !draft.yield && 'how many it serves', !draft.totalMinutes && 'the total time',
    !draft.ingredients && 'the ingredients', !draft.steps && 'the preparation',
  ].filter(Boolean);
  return [
    draft.unsure && !draft.doubts?.length && 'Some lines that look like part of this recipe did not fit. Look through Left out before you keep it.',
    missing.length && `Julia did not find ${either.format(missing)}. Add what you know, and leave the rest blank.`,
  ].filter(Boolean).join(' ');
}

/**
 * Turns the review form into the fields to store, or names the first field to fix.
 * A recipe kept without its ingredients or its steps is allowed but rarely
 * meant, so `ask` names the empty box and what to say before keeping it anyway.
 * @param {FormData} form
 * @returns {{ fields: object, ask?: { field: string, text: string } } | { problem: { field: string, text: string } }}
 */
export function fieldsToKeep(form) {
  const text = name => boxText(form, name);
  const [title, made, minutes, ingredients, steps, link] = ['title', 'yield', 'totalMinutes', 'ingredients', 'steps', 'source'].map(text);
  const source = link && !/^[a-z]+:/i.test(link) ? `https://${link}` : link;
  const wrong = (field, message) => ({ problem: { field, text: message } });
  if (!title) return wrong('title', 'Give the recipe a title before you keep it.');
  if (title.length > MAX_TITLE_LENGTH) return wrong('title', 'That title is too long. Shorten it before you keep the recipe.');
  if (made.length > MAX_YIELD_LENGTH) return wrong('yield', 'Shorten how many it serves to a few words, such as 4 servings.');
  const totalMinutes = Number(/^(\d+)\s*(?:min|mins|minutes)?$/i.exec(minutes)?.[1]);
  if (minutes && !(totalMinutes >= 1 && totalMinutes <= MAX_TOTAL_MINUTES)) return wrong('totalMinutes', 'Write the total time as a number of minutes, such as 45, or leave it blank.');
  if (!ingredients && !steps) return wrong('ingredients', 'Add the ingredients or the preparation before you keep it.');
  if (source && !(isWebAddress(source) && new URL(source).hostname.includes('.'))) return wrong('source', 'That is not a web link. Fix it, or leave it blank.');
  const empty = !ingredients ? ['ingredients', 'ingredients'] : !steps ? ['steps', 'preparation'] : null;
  const ask = empty && { field: empty[0], text: `This recipe has no ${empty[1]}. Add ${empty[0] === 'steps' ? 'it' : 'them'} below, or press Keep again to keep the recipe without.` };
  return { ...(ask ? { ask } : {}), fields: { title, ingredients, steps, ...(made ? { yield: made } : {}), ...(minutes ? { totalMinutes } : {}), ...(source ? { source } : {}) } };
}
