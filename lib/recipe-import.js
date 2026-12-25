import { decode } from 'html-entities';

/**
 * Reads a pasted link, a recipe page or copied text into a draft for the Keep
 * screen. Pure: no network, no storage, runs in the browser and in Node.
 *
 * Nothing is invented, reworded or reordered. The only characters removed are
 * list marks ("•", "1.", "Step 2") and spare whitespace. A line whose whole text
 * is not in a field is listed in `leftOut`, even when a fact was read from it,
 * so the draft always accounts for everything that was pasted. `unsure` is true
 * when `leftOut` holds lines that may be more of the same recipe, and `doubts`
 * repeats the few left-out lines worth a look before the recipe is kept.
 *
 * Input is untrusted and can be megabytes, so every pattern here runs in time
 * proportional to its input: patterns with open-ended parts are only tried on
 * short lines (see `short`), and long searches use indexOf.
 *
 * @typedef {{ title: string, ingredients: string, steps: string, yield: string,
 *   totalMinutes: number | null, source: string, leftOut: string[], unsure: boolean, doubts: string[] }} Draft
 */

const MAX_MINUTES = 100_000;
const MAX_YIELD = 200;
const INVISIBLE = /[\u0000-\u0008\u00ad\u200b\u200e\u200f\u2060\ufeff]/g;
const tidy = text => text.replace(INVISIBLE, '').replace(/\s+/g, ' ').trim();
const wordsOf = text => text.split(' ').filter(Boolean);
const emptyDraft = () => ({ title: '', ingredients: '', steps: '', yield: '', totalMinutes: null, source: '', leftOut: [], unsure: false, doubts: [] });

// ---------------------------------------------------------------- addresses

function webAddress(text) {
  if (!/^\s*https?:/i.test(text)) return null;
  try {
    const url = new URL(text);
    return /^https?:$/.test(url.protocol) && url.hostname ? url : null;
  } catch { return null; }
}

const BARE_ADDRESS = /^(?:[a-z0-9-]{1,63}\.){1,8}[a-z]{2,24}(?::\d{1,5})?(?:[/?#]\S*)?$/i;

function unwrapAddress(word) {
  let text = word.replace(/^[<([{"'“‘]+/, '');
  for (;;) {
    const last = text.at(-1);
    if (last === ')' && text.split(')').length <= text.split('(').length) return text;
    if (!last || !'.,;:!?\'"”’>])}'.includes(last)) return text;
    text = text.slice(0, -1);
  }
}

function addressIn(word, alone) {
  const start = word.search(/https?:\/\//i);
  if (start >= 0) return webAddress(unwrapAddress(word.slice(start)));
  const bare = unwrapAddress(word);
  if (!BARE_ADDRESS.test(bare) || !(alone || /^www\./i.test(bare) || bare.includes('/'))) return null;
  return webAddress(`https://${bare}`);
}

/**
 * @param {unknown} raw
 * @returns {{ kind: 'empty' } | { kind: 'link', url: string } | { kind: 'text', text: string }}
 */
export function readImportInput(raw) {
  const text = String(raw ?? '').replace(/^[\s\u200b\u2060]+/, '').trim();
  if (!tidy(text)) return { kind: 'empty' };
  if (text.length <= 2500 && !/[\r\n\u2028\u2029]/.test(text)) {
    const words = text.split(/\s+/);
    const found = words.map(word => ({ word, url: addressIn(word, words.length === 1) })).filter(({ url }) => url);
    const around = text.length - found.reduce((sum, { word }) => sum + word.length, 0);
    if (new Set(found.map(({ url }) => url.href)).size === 1 && around <= 200) return { kind: 'link', url: found[0].url.href };
  }
  return { kind: 'text', text };
}

const TRACKING = /^(?:utm_.*|fbclid|gclid|gclsrc|dclid|gbraid|wbraid|msclkid|yclid|twclid|ttclid|igsh|igshid|mc_cid|mc_eid|mkt_tok|srsltid|vero_id|_ga|_gl|_hsenc|_hsmi|__s)$/i;

function addressKey(address) {
  const text = String(address ?? '').trim();
  const url = webAddress(text) ?? (BARE_ADDRESS.test(text) ? webAddress(`https://${text}`) : null);
  if (!url) return null;
  const query = [...url.searchParams].filter(([name]) => !TRACKING.test(name)).map(pair => pair.map(encodeURIComponent).join('=')).sort().join('&');
  let end = url.pathname.length;
  while (url.pathname[end - 1] === '/') end -= 1;
  return `${url.hostname.replace(/^www\./, '')}:${url.port}${url.pathname.slice(0, end)}?${query}`;
}

/** Whether two addresses are the same page, whatever way each was shared. */
export function sameSource(a, b) {
  const key = addressKey(a);
  return key !== null && key === addressKey(b);
}

// ------------------------------------------------------------- recipe pages

const BLOCK = 'p|br|li|ul|ol|div|h[1-6]|tr|table|section|article|blockquote|dl|dd|dt|hr';
const BLOCK_TAG = new RegExp(`</?(?:${BLOCK})\\b[^<>]*>`, 'i');
const BLOCK_TAGS = new RegExp(BLOCK_TAG.source, 'gi');
const ESCAPED_TAG = new RegExp(`&lt;/?(?:${BLOCK}|a|b|i|em|strong|span)\\b`, 'i');
const decodeText = text => decode(text, { level: 'html5', scope: 'strict' });

/** The lines a reader would see in an HTML or plain string from recipe data. */
function linesOfHtml(value, { newlinesBreak }) {
  let text = String(value).replace(/\r\n?/g, '\n');
  if (ESCAPED_TAG.test(text)) text = decodeText(text);
  if (!newlinesBreak || BLOCK_TAG.test(text)) text = text.replace(/\n[ \t]*(?=(\n?))/g, (_, next) => next || ' ');
  text = decodeText(text.replace(BLOCK_TAGS, '\n').replace(/<\/?[a-z][^<>]*>/gi, ''));
  if (/&(?:#\d{1,7}|#x[\da-f]{1,6}|[a-z]{2,30}\d{0,2});/i.test(text)) text = decodeText(text);
  return text.split('\n').map(tidy).filter(Boolean);
}

/** The first stated text in a schema.org value: a string, a number, an @value or a list of them. */
function rawText(value, depth = 0) {
  if (depth > 12) return '';
  if (Array.isArray(value)) {
    for (const item of value) { const text = rawText(item, depth + 1); if (text) return text; }
    return '';
  }
  if (value && typeof value === 'object') return rawText(value['@value'], depth + 1);
  return typeof value === 'string' || typeof value === 'number' ? String(value) : '';
}
const statedText = value => linesOfHtml(rawText(value), { newlinesBreak: false }).join(' ');

function scriptTagEnd(html, from) {
  let quote = '';
  for (let at = from; at < html.length && at < from + 4000; at += 1) {
    const char = html[at];
    if (quote) { if (char === quote) quote = ''; } else if (char === '"' || char === "'") quote = char;
    else if (char === '>') return at;
    else if (char === '<') return -1;
  }
  return -1;
}

const isRecipeScript = attributes => [...attributes.matchAll(/([^\s=/>"']+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g)]
  .some(([, name, double, single, bare]) => name.toLowerCase() === 'type' && /^\s*application\/ld\+json\s*(?:;|$)/i.test(decodeText(double ?? single ?? bare)));

function recipeScripts(html) {
  const found = [];
  const open = /<!--|<script(?=[\s/>])/gi;
  const close = /<\/script/gi;
  for (let match = open.exec(html); match; match = open.exec(html)) {
    if (match[0] === '<!--') {
      const end = html.indexOf('-->', open.lastIndex);
      if (end < 0) return [...found, ...recipeScripts(html.slice(open.lastIndex).replaceAll('<!--', ''))];
      open.lastIndex = end;
      continue;
    }
    const tagEnd = scriptTagEnd(html, open.lastIndex);
    if (tagEnd < 0) continue;
    close.lastIndex = tagEnd;
    const end = close.exec(html)?.index ?? html.length;
    if (isRecipeScript(html.slice(match.index + 7, tagEnd))) found.push(html.slice(tagEnd + 1, end));
    open.lastIndex = end;
  }
  return found;
}

/** Repairs only what sites really get wrong: raw control characters in strings and trailing commas. */
function repairJson(text) {
  let out = '';
  let inString = false;
  for (let at = 0; at < text.length; at += 1) {
    const char = text[at];
    if (inString) {
      if (char === '\\') { out += char + (text[at + 1] ?? ''); at += 1; continue; }
      if (char === '"') inString = false;
      out += char < ' ' ? JSON.stringify(char).slice(1, -1) : char;
    } else if (char === ',') {
      let next = at + 1;
      while (/\s/.test(text[next] ?? '')) next += 1;
      if (text[next] !== ']' && text[next] !== '}') out += char;
    } else {
      if (char === '"') inString = true;
      out += char;
    }
  }
  return out;
}

function parseBlock(script) {
  if (!script.includes('Recipe')) return null;
  const start = script.search(/[[{]/);
  const end = Math.max(script.lastIndexOf('}'), script.lastIndexOf(']'));
  // A CDATA wrapper has brackets of its own; the data starts at the first brace or list after it.
  const wrapped = script.indexOf('<![CDATA[');
  const body = wrapped >= 0 ? script.slice(wrapped + 9, script.lastIndexOf(']]>') > wrapped ? script.lastIndexOf(']]>') : undefined).replace(/\/\/\s*$/, '') : start >= 0 ? script.slice(start, end + 1) : '';
  try { return JSON.parse(body); } catch { /* try the repair */ }
  try { return JSON.parse(repairJson(body)); } catch { return null; }
}

const typesOf = node => [node['@type']].flat().filter(type => typeof type === 'string').map(type => type.replace(/^(?:https?:\/\/schema\.org\/|schema:)/i, ''));

function recipeNodes(data) {
  const found = [];
  const waiting = [data];
  while (waiting.length) {
    const node = waiting.pop();
    if (!node || typeof node !== 'object') continue;
    if (!Array.isArray(node) && typesOf(node).includes('Recipe')) found.push(node);
    const children = Object.values(node);
    for (let at = children.length - 1; at >= 0; at -= 1) waiting.push(children[at]);
  }
  return found;
}

const comparable = text => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const withColon = name => /[.:!?…]$/.test(name) ? name : `${name}:`;

function instructionLines(value, depth = 0) {
  if (value === null || value === undefined || depth > 12) return [];
  if (Array.isArray(value)) return value.length === 1 && typeof value[0] === 'string' ? instructionLines(value[0], depth + 1) : value.flatMap(item => typeof item === 'string' ? linesOfHtml(item, { newlinesBreak: false }) : instructionLines(item, depth + 1));
  if (typeof value !== 'object') return typeof value === 'string' ? linesOfHtml(value, { newlinesBreak: true }) : [];
  if ('@value' in value) return instructionLines(value['@value'], depth + 1);
  const name = statedText(value.name);
  const written = linesOfHtml(rawText(value.text) || rawText(value.description), { newlinesBreak: false });
  const nested = ['itemListElement', 'steps', 'item'].flatMap(key => instructionLines(value[key], depth + 1));
  const said = comparable(written.join(' '));
  const body = [...written, ...nested.filter(line => !said.includes(comparable(line)))];
  if (!name || /^step \d+$/.test(comparable(name))) return body;
  if (!body.length) return typesOf(value).includes('ItemList') ? [] : [name];
  if (typesOf(value).includes('HowToSection')) return [withColon(name), ...body];
  if (typesOf(value).includes('ItemList') || comparable(body[0]).startsWith(comparable(name))) return body;
  return [`${withColon(name)} ${body[0]}`, ...body.slice(1)];
}

/** Drops "1." marks only when every line carries the next number, so a quantity is never taken for one. */
function withoutNumbers(lines) {
  const marks = lines.map(line => /^(?:step\s*)?(\d{1,3})[.):]\s*(?=\D)/i.exec(line));
  return lines.length > 1 && marks.every((mark, index) => mark && Number(mark[1]) === index + 1) ? lines.map((line, index) => line.slice(marks[index][0].length)) : lines;
}

function ingredientLines(value) {
  const items = Array.isArray(value) ? value : [value];
  const textOf = item => rawText(item && typeof item === 'object' && !Array.isArray(item) ? item.text ?? item.name ?? item : item);
  return items.flatMap(item => linesOfHtml(textOf(item), { newlinesBreak: items.length === 1 })).map(stripMark).map(unwrapNote).filter(Boolean);
}

/** Recipe plugins put a cook's note in brackets even when it already opens with a comma or its own bracket: "salt (, flaky)". */
function unwrapNote(line) {
  if (!line.endsWith(')')) return line;
  let start = line.length - 1;
  for (let open = 1; open && start > 0;) {
    start -= 1;
    if (line[start] === ')') open += 1;
    else if (line[start] === '(') open -= 1;
  }
  const item = line.slice(0, start).trimEnd();
  const note = line.slice(start + 1, -1).trim();
  if (!item || line[start] !== '(' || !/^[,(]/.test(note)) return line;
  const words = note.replace(/^,\s*/, '');
  return words === note ? `${item} ${note}` : words ? `${item}, ${words}` : item;
}

function pageYield(value) {
  const stated = [value].flat().map(item => item && typeof item === 'object' && 'value' in item ? [item.value, item.unitText].map(statedText).filter(Boolean).join(' ') : statedText(item)).filter(text => text && !/^0+$/.test(text));
  return stated.reduce((best, text) => text.length > best.length ? text : best, '');
}

function isoMinutes(value) {
  const match = /^P(?:(\d+)W)?(?:(\d+)Y)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)D)?(?:T(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?)?$/i.exec(statedText(value));
  if (!match) return null;
  const [weeks, years, months, days, hours, minutes, seconds] = match.slice(1).map(part => Number(part ?? 0));
  return years || months ? null : wholeMinutes(weeks * 10080 + days * 1440 + hours * 60 + minutes + seconds / 60);
}

function wholeMinutes(value) {
  const minutes = Math.round(value);
  return minutes >= 1 && minutes <= MAX_MINUTES ? minutes : null;
}

const addTimes = (prep, cook) => prep && cook ? wholeMinutes(prep + cook) : null;

function draftFromNode(node, url) {
  const stated = pageYield(node.recipeYield ?? node.yield);
  return {
    title: statedText(node.name) || statedText(node.headline),
    ingredients: ingredientLines(node.recipeIngredient ?? node.ingredients).join('\n'),
    steps: withoutNumbers(instructionLines(node.recipeInstructions)).join('\n'),
    yield: stated.length <= MAX_YIELD ? stated : '',
    totalMinutes: isoMinutes(node.totalTime) ?? addTimes(isoMinutes(node.prepTime), isoMinutes(node.cookTime)),
    source: webAddress(url)?.href ?? '',
    leftOut: stated.length <= MAX_YIELD ? [] : [stated],
    unsure: false,
    doubts: [],
  };
}

function belongsTo(node, url) {
  return [node.url, node['@id'], node.mainEntityOfPage].flat().flatMap(value => value && typeof value === 'object' ? [value['@id'], value.url] : [value])
    .some(value => {
      if (typeof value !== 'string' || !value || value.startsWith('#')) return false;
      try { return sameSource(new URL(value, url).href, url); } catch { return false; }
    });
}

/**
 * Reads the schema.org recipe a page publishes.
 * @param {string} html
 * @param {string} url The address the page was read from.
 * @returns {{ kind: 'recipe', draft: Draft } | { kind: 'none' }}
 */
export function readRecipePage(html, url) {
  const found = recipeScripts(String(html ?? '')).flatMap(script => recipeNodes(parseBlock(script)))
    .map(node => ({ draft: draftFromNode(node, url), here: belongsTo(node, url) }))
    .filter(({ draft }) => draft.ingredients || draft.steps);
  if (!found.length) return { kind: 'none' };
  const facts = ({ draft }) => ['ingredients', 'steps', 'title', 'yield', 'totalMinutes'].filter(field => draft[field]).length;
  const mine = found.some(({ here }) => here) ? found.filter(({ here }) => here) : found;
  return { kind: 'recipe', draft: mine.reduce((best, next) => facts(next) > facts(best) ? next : best).draft };
}

// ------------------------------------------------------------- copied text
//
// A paste is cut into pieces (one per line, more where a phone glued lines
// together). Each piece is judged on its own, the ingredients heading that is
// really followed by ingredients is chosen, and everything else hangs off that.

const short = (text, limit = 120) => text.length <= limit;
const FRACTION = '½⅓⅔¼¾⅕⅖⅗⅘⅙⅚⅐⅛⅜⅝⅞⅑⅒';
const NUMBER = `(?:\\d+(?:[.,/]\\d+)?(?:[ -]\\d+/\\d+)?(?: ?[${FRACTION}])?|[${FRACTION}])`;
const AMOUNT = `${NUMBER}(?: ?(?:-|–|—|to|or) ?${NUMBER})?`;
const ROUGHLY = '(?:about |around |approx(?:\\.|imately)? |roughly |heaped |scant |generous |~ ?)?';
const UNIT = '(?:cups?|c\\.|tablespoons?|tbsps?|tbs|teaspoons?|tsps?|fluid ounces?|fl\\.? ?oz|ounces?|oz|pounds?|lbs?|kilograms?|kilos?|kgs?|grams?|gms?|gr?|mg|milliliters?|millilitres?|mls?|cl|dl|liters?|litres?|l|pints?|pts?|quarts?|qts?|gallons?|cloves?|cans?|tins?|jars?|packets?|packages?|pkgs?|packs?|sticks?|slices?|sprigs?|stalks?|ribs?|bunch(?:es)?|handfuls?|pinch(?:es)?|dash(?:es)?|heads?|knobs?|sheets?|sachets?|rashers?|fillets?|pieces?|inch(?:es)?|cm|small|medium|large|big|ears?|strips?|drops?|punnets?|bulbs?|blocks?|bags?|box(?:es)?|bottles?|cubes?)(?![a-z])';
const STRONG_QUANTITY = new RegExp(`^${ROUGHLY}(?:${AMOUNT} ?(?:x ?${NUMBER} ?)?-?\\(?(?:${AMOUNT}[ -]?)?${UNIT}|(?:an?|one|two|three|four|half an?|a few|several|a couple of) (?:(?:good|big|small|large|generous|heaped|little) )?(?:pinch|handful|dash|splash|knob|drizzle|bunch|clove|sprig|glug|squeeze|tin|can|stick|cup|tablespoon|teaspoon|pound|ounce|slice|piece|dozen|small|large|medium)(?:s|es)?(?![a-z]))`, 'i');
const STARTS_WITH_NUMBER = new RegExp(`^${ROUGHLY}${AMOUNT}`, 'i');
const BARE_AMOUNT = new RegExp(`^${ROUGHLY}${AMOUNT}(?: ?${UNIT}\\.?)?$`, 'i');
const ENDS_WITH_QUANTITY = new RegExp(`[ (:–-]${AMOUNT} ?${UNIT}\\.?\\)?$`, 'i');
const COUNTS_SOMETHING_ELSE = /^[\d.,\s–-]+(?:to \d+ )?(?:%|\+|k\b|minutes?\b|mins?\b|hours?\b|hrs?\b|days?\b(?![- ]old)|weeks?\b|months?\b|years?\b|servings?\b|portions?\b|stars?\b(?! anise)|ratings?\b|reviews?\b|votes?\b|comments?\b|replies\b|likes\b|shares\b|saves\b|calories\b|cals?\b|kcal\b|people\b|recipes\b|ingredients?\b|steps?\b|am\b|pm\b|x\b|\/ ?5\b|out of\b|from\b|ways\b|best\b|easy\b|things\b|reasons\b|tips\b|ideas\b|°)/i;

/** Splits letters glued to the next word or number, to recognise labels. Never used for what is shown. */
const deglue = text => !/[a-z\d)½¼¾][A-Z]|[A-Za-z][\d½¼¾⅓⅔]/.test(text) ? text : text.replace(/([a-z\d)½¼¾])(?=[A-Z])/g, '$1 ').replace(/([A-Za-z])(?=[\d½¼¾⅓⅔])/g, '$1 ');
const plain = text => deglue(text.slice(0, 200)).toLowerCase().replace(/[’‘]/g, "'").replace(/^[^\p{L}\p{N}½¼¾©★☆⭐(]+/u, '').replace(/[\s:*_#.–—-]+$/, '');

const MARK = /^(?:[▢☐☑□■▪●•◦‣·✓✔❑❏]|\[[ xX]?\]|[-–—*](?= )|[-–—*](?=[\d½¼¾⅓⅔⅛]))\s*/;
function stripMark(text) {
  let rest = text;
  while (MARK.test(rest)) rest = rest.replace(MARK, '');
  return rest;
}

const SOME = /^(?:an? (?:few|couple of|little|bit of)|juice of|(?:grated )?zest of|zest and juice of) \S/i;

function isQuantity(text) {
  const line = stripMark(text);
  if (SOME.test(line)) return wordsOf(line).length <= 12 && !/[.!?]$/.test(line);
  if (line.length > 220 || !/\p{L}/u.test(line) || isDate(line)) return false;
  if (STRONG_QUANTITY.test(line)) return wordsOf(line).length <= 35;
  return STARTS_WITH_NUMBER.test(line) && !COUNTS_SOMETHING_ELSE.test(line) && !/^(?:\d{1,2}[.):] ?\D|\d\ufe0f?\u20e3|(?:19|20)\d\d\b)/.test(line)
    && wordsOf(line).length <= (/[.!?]$/.test(line) ? 14 : 25);
}
const isStrongQuantity = text => isQuantity(text) && STRONG_QUANTITY.test(stripMark(text));
const NUTRIENT = /^(?:calories|energy|(?:total |saturated |trans |unsaturated )?fat|saturates|polyunsat|monounsat|carb|protein|sodium|fib(?:er|re)|sugars|cholesterol|potassium|vitamin|iron|calcium|of which)/i;
const isIngredientLike = text => isQuantity(text) || (short(text) && ENDS_WITH_QUANTITY.test(text) && !NUTRIENT.test(text) && wordsOf(text).length <= 12 && !isStep(text));

// ---- headings

const WIDGETS = /(?:[\s|/,·]+(?:us(?: customary)?|metric|imperial|original|cups|grams|scale|(?:\d+(?:[./]\d+)?|[½¼⅓⅔¾]) ?x|cook mode.*|keep (?:your |the )?screen.*|(?:hide|show) (?:images|photos|media|pictures)|print|video|copy|\(\d+\)|(?:de)?select all|check all))+$/;
const INGREDIENTS = /^(?:(?:the |recipe )?ingredients?(?: list| needed|(?: that)? you(?:'ll| will)? need)?|what (?:you(?:'ll| will)? need)|you(?:'ll| will) need|shopping list)$/;
const METHOD = /^(?:(?:(?:cooking|baking|preparation|recipe|the|full) )?(?:method|directions?|instructions?|procedure|steps)|preparation|(?:method|steps) of preparation|step[- ]by[- ]step(?: .{1,30})?|what to do|how to (?:make|cook|bake|prepare) .{1,60})$/;

/** `named` means it heads one part of the recipe: "Ingredients for the filling".
 * @returns {null | { kind: 'ingredients' | 'method', named?: boolean, facts?: object[] }} */
function headingOf(text) {
  if (!short(text, 90)) return null;
  const name = plain(text).replace(WIDGETS, '').replace(/[\s:]+$/, '');
  if (INGREDIENTS.test(name)) return { kind: 'ingredients' };
  if (METHOD.test(name)) return { kind: 'method' };
  if (/^(?:method|directions|instructions) for (?:the|a|an) /.test(name)) return { kind: 'method', named: true };
  const rest = /^(?:the )?ingredients?[\s,:(–-]+(.+?)\)?$/.exec(plain(text));
  if (!rest) return null;
  if (/^for (?:the|a|an) /.test(rest[1])) return { kind: 'ingredients', named: true };
  const facts = factsOf(rest[1].replace(/^for (?=\d)/, 'serves '));
  return facts ? { kind: 'ingredients', facts } : null;
}

// ---- things on a page that are not the recipe

const SCALE = '(?:\\d+(?:[./]\\d+)?|[½¼⅓⅔¾]) ?x';
/** "Shop our cookbook", "Browse all recipes": the site asking for something. */
const INVITATION = /^(?:shop|buy|get|order|pre-?order|browse|discover|join|try|download|visit|support|see|find|read|explore|give|become|start|claim|win|enter|meet) (?:our|my|the|your|all|a|an|us|more|now|new|this)\b/;
/** Buttons, switches and notices: never part of a recipe, wherever they turn up. */
const FURNITURE = new RegExp(`^(?:${[
  'ads?', 'advertis(?:e)?ments?.*', '(?:story |article |content |recipe )?continues? (?:below|after|reading).*', 'scroll (?:down |to ).*', 'skip (?:to|ad).*', 'jump to.*', '(?:go|back) to (?:the )?(?:recipe|top)',
  '(?:print|save|saved|pin|share|email|rate|bookmark|like|tweet|text|send|copy|download)(?: (?:(?:this |the |all )?(?:recipe|link|page|post|article|ingredients|list|it)|this|to|on|via|now|for later|with)\\b.{0,60})?',
  '(?:un)?mute', 'play(?: video)?', 'pause', 'watch(?: (?:(?:the |our )?video|how|now|this|us)\\b.*)?', 'videos?(?: player.*)?', 'loading(?:[.:…].*| \\w+)?', 'loaded(?:[.:… ]+\\d.*)?', 'current time.*', '[\\d:]{3,8} ?/ ?[\\d:]{3,8}', '\\d{1,2}:\\d\\d',
  'cook mode.*', 'keep (?:your |the )?screen.*', 'prevent your screen.*', 'us(?: customary)?(?:[ /|-]+metric)?', 'metric(?:[ /|-]+us(?: customary)?)?', 'imperial', 'original', 'scale', 'units?',
  `(?:scale:? ?)?(?:${SCALE}[ ,|/]*)+`, 'original recipe.*', 'oops.*', 'ingredient substitution.*', '(?:view|open|see) (?:my |your )?shopping list', '(?:de)?select all.*', '(?:un)?check all', 'add (?:all )?(?:ingredients )?to (?:my |your |the )?(?:shopping |grocery )?(?:list|cart|basket|trolley)', '(?:shop|get|buy|order) (?:the |all |these |your )?ingredients.*', 'powered by.*', 'local offers', '\\d{5} change',
  '(?:hide|show|toggle|view) (?:all |the |step )?(?:images?|photos?|media|pictures|steps|more|less|comments).*', 'close', 'open menu', 'menu', 'search', 'log ?in', 'sign ?in', 'register', 'my account',
  'subscribe.*', 'sign up.*', '(?:our |the )?newsletters?.*', '(?:enter )?your email.*', 'follow (?:us|me|along).*', 'facebook', 'pinterest', 'instagram', 'twitter', 'x', 'youtube', 'tiktok', 'whatsapp', 'flipboard',
  'we may earn.*', 'as an .{1,20}associate.*', '(?:read|learn|see|view) (?:more|all).*', '(?:cookie|privacy) (?:policy|notice|settings|preferences|choices).*', 'accept(?: all)?(?: cookies)?', 'terms (?:of|and|&) .*', '©.*', '\\(c\\) .*', 'copyright.*', 'all rights reserved.*', 'mark as (?:cooked|complete|made)', 'i made (?:it|this)',
].join('|')})$`);
const FURNITURE_PHRASE = /\b(?:newsletter|your inbox|subscrib|affiliate|all rights reserved|screen from (?:going dark|sleeping)|this site uses cookies|we use cookies|earn a (?:small )?commission|sign up)\b/i;
const isFurniture = text => (short(text) && FURNITURE.test(plain(text)) && !(/\.$/.test(text) && isStep(text))) || (short(text, 400) && FURNITURE_PHRASE.test(text));

const NAMES = "(?:[A-Z][\\w'’.&-]*)(?: (?:[A-Z][\\w'’.&-]*|and|of|the|&)){0,5}";
const SLASH_CREDIT = new RegExp(`^${NAMES} ?/ ?${NAMES}$`);
const STUDIO_CREDIT = new RegExp(`^${NAMES} (?:Studios?|Photography|Test Kitchen)$`);
function isCredit(text) {
  if (!short(text, 160)) return false;
  if (/^(?:(?:photo(?:graph|grapher|graphy)?s?|images?|illustrations?|food styl\w+|prop styl\w+|video) (?:credits?|by|courtesy)|credits?:|photo(?:graph|grapher)?s?:|images?:|courtesy of|getty images)/i.test(text)) return true;
  return short(text, 90) && STUDIO_CREDIT.test(text) || short(text, 90) && SLASH_CREDIT.test(text) && wordsOf(text.replace('/', ' ')).length >= 3;
}

const MONTH = '(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)(?:[a-z]{0,6})\\.?';
const DATE = new RegExp(`^(?:(?:first |last )?(?:published|updated|posted|modified)(?: on| at)?:? ?)?(?:(?:mon|tue|wed|thu|fri|sat|sun)[a-z]{0,6},? )?(?:${MONTH} \\d{1,2}(?:st|nd|rd|th)?(?:,? \\d{4})?|\\d{1,2}(?:st|nd|rd|th)? ${MONTH}(?:,? \\d{4})?|\\d{1,4}[/.-]\\d{1,2}[/.-]\\d{2,4})(?:$|[ ,|·•-].{0,30}$)`, 'i');
const isDate = text => short(text, 80) && (DATE.test(deglue(text)) || /^(?:(?:updated|posted) )?(?:\d+|an?|last) (?:minute|hour|day|week|month|year)s? ago\b/i.test(text));
/** "Updated March 3, 2025" is the site's own; a bare date under the steps is a reader's. */
const isStamp = text => isDate(text) && /^(?:last |first )?(?:updated|published|modified)\b/i.test(text) && !/\bat \d/.test(text);
const BYLINE = /^(?:(?:[Rr]ecipe|RECIPE|[Ww]ritten|[Ss]tory|[Tt]ext|[Ww]ords|[Pp]osted|[Dd]eveloped|[Ss]ubmitted)(?: and photos?)? )?(?:by|By|BY):?(?: \p{Lu}.*)?$|^(?:Recipe )?[Cc]ourtesy of /u;
/** The menu "By Course", "By Ingredient" names nobody. */
const isByline = text => short(text, 90) && BYLINE.test(deglue(text)) && !/^by (?:ingredients?|course|cuisine|category|diet|occasion|season|method|meal|type)\b/i.test(text);
const isRating = text => short(text, 60) && /^(?:rat(?:ed|ing):? ?|a star rating of )?(?:[★☆⭐]+.*|\d(?:\.\d+)?(?: ?\/ ?5| out of 5| stars?| from \d| by \d).*|\(?[\d,.]+k?\)?(?: (?:ratings?|reviews?|comments?|votes?|saves|photos))?|\d(?:\.\d+)? ?\([\d,]+\).*)$/i.test(text);

// Many food words open a heading too ("Nutritional yeast", "More olive oil"), so each
// pattern says how its heading goes on, and never just "anything".

/** Headings that end a recipe on any paste, a typed note included. */
const AFTERWORD = /^(?:(?:(?:recipe|cook'?s'?|chef'?s'?|baker'?s'?|editor'?s'?|my|private|cooking|dietary|helpful|extra) )?notes?(?: and tips| & tips)?|(?:(?:recipe|expert|top|pro|cooking|baking|our|my|chef'?s|cook'?s|kitchen|test kitchen|serving) )?tips?|(?:(?:recipe|expert|top|pro|cooking|baking|our|my|chef'?s) )?tips(?:(?: and| &) .*| for .*)|(?:recipe |flavou?r |easy )?(?:variations|substitutions|swaps)(?:(?: and| &) .*)?|nutrition(?:al)?(?: ?[:(].*| (?:facts?|info|information|analysis|values?|data|label|breakdown|per)\b.*)?|per serving.*|amount per.*|(?:special |recommended |kitchen )?(?:equipment|tools)(?: needed)?|(?:storage|storing|freezing|reheating|make[- ]ahead)(?: ?[:,(&].*| (?:and|tips?|instructions?|directions|notes?|info|information|advice|options?|leftovers|the)\b.*)?|(?:how|where) to (?:store|freeze|reheat|serve).*|to store|leftovers|serving suggestions?|you(?:'ll| will) also need|recipe (?:facts|details|info|video))$/;
const READING = '(?:recipes?|posts?|articles?|stories|videos?|pages?|reads?|reading|content|links?|topics?|ideas|guides?|products?|searches|dishes|dinners?|desserts?|meals?|favou?rites)';
/** Headings over links to other recipes. */
const OTHER_RECIPES = new RegExp(`^(?:(?:you (?:may|might)|you'll) (?:also |just )?(?:like|love|enjoy|want).*|related(?: to)?|(?:more|related|similar|other|other great|our best|our favou?rite|latest|recent|featured|recommended|popular|trending)(?: [^,]*)? ${READING}(?: .*)?|more (?:from|like|in|on|about|great|ways|to (?:explore|read|love|try|cook|discover|see|watch))\\b.*|recommended(?: for you)?|(?:similar|latest|recent|featured)|keep reading|explore.*|what to (?:serve|eat|drink|read|cook|make).*|goes well with|serve (?:it |this )?with|get inspired)$`);
/** Adverts and players that sites drop into the middle of a recipe, with the titles they promote below. */
const PROMOTION = /^(?:watch(?: (?:next|now|more|this|(?:the |our )?videos?))?|(?:up|play|read|coming) next|next up|(?:most )?(?:popular|viewed|read|loved|shared|trending)(?: (?:now|right now|today|this (?:week|month)|on|in|at)\b.*)?|editors?'?s?'? (?:picks?|choice)|(?:sponsored|promoted|paid)(?: (?:content|links?|stories|by|post)\b.*)?|from our (?:partners?|sponsors?|shop)|(?:don't|do not) miss(?: (?:this|these|out))?)$/;
/** One link on one line: "Related: 30 Cozy Barley Recipes". What comes under it has nothing to do with it. */
const LINK_IN_PASSING = /^(?:related(?: \w+)?|see also|also (?:see|try|read)|read (?:next|more|this)|watch(?: \w+)?|(?:up|try) next|next up|you (?:may|might) also (?:like|love|enjoy)|recommended|shop|sponsored|don't miss)(?: ?[:|] ?| [–—-] )\S/;
/** What readers and the site add under a recipe: nothing below it is the recipe's own, whatever it looks like. */
const REPLIES = /^(?:(?:\d[\d,]* |all |view |add a |top |reader |leave a |post a |write a |latest |most helpful )*(?:comments?|reviews?|ratings?|responses|questions|reply|replies)(?: \(?[\d,]+\)?|\s*\(.*\)| & .*| and .*|, .*)?|leave (?:a|your|us) .*\b(?:comment|reply|review|rating|note|response|message|question|feedback|star)s?\b.*|(?:rate|review) (?:this|the|it).*|(?:did|have|if) you (?:make|made|try|tried|love|cooked?|like).*|how (?:was|did) (?:it|this|your).*|tried this .*|reader interactions|discussion about .*)$/;
/** Other headings that end a recipe on a web page. */
const PAGE_AFTERWORD = /^(?:filed under.*|tags?|tagged.*|categor(?:y|ies).*|course|cuisine|keywords?|diet|author|about (?:the author|me|us).*|meet .*|faqs?|frequently asked.*|why (?:this|it|you).*|source|recipe (?:from|by|courtesy).*|this recipe (?:was|appears|originally).*|calories.*|nutrient.*|part of (?:this|our|the) .*|primary sidebar|footer|archives|welcome\b.*|(?:hi|hello|hey)\b.* i'm .*)$/;
const PAGE_AFTERWORD_INLINE = /^(?:calories|course|cuisine|keywords?|categor(?:y|ies)|tags?|author|diet|filed under|posted in|serving size) ?:|^(?:if|did|have) you (?:make|made|bake|baked|try|tried|cook|cooked|love|loved|like|liked|give|gave)\b.{0,80}\b(?:tag|let (?:me|us)|comment|rat(?:e|ing)|review|photo|hear|tell|reply|share)\b/i;

const headingLike = text => short(text, 90) && wordsOf(text).length <= 10 && !/[.]$/.test(text);
const isLinkInPassing = text => headingLike(text) && LINK_IN_PASSING.test(plain(text));
const isPromotion = text => headingLike(text) && PROMOTION.test(plain(text));

/** Why the recipe stops at this line, or null: 'notes' of its own, 'replies' from readers, 'others' for links to other recipes. */
function endOf(text, wholePage) {
  if (!short(text, 300)) return null;
  const heading = headingLike(text) ? plain(text) : '';
  if (AFTERWORD.test(heading) || (short(text, 90) && /^(?:recipe |cook'?s )?(?:notes|tips|nutrition(?: facts| information)?|storage|equipment) ?:/i.test(text))) return 'notes';
  if (!wholePage) return null;
  if (REPLIES.test(heading)) return 'replies';
  if (OTHER_RECIPES.test(heading)) return 'others';
  return PAGE_AFTERWORD.test(heading) || PAGE_AFTERWORD_INLINE.test(text) ? 'notes' : null;
}
const endsRecipe = (text, wholePage) => endOf(text, wholePage) !== null;

// ---- facts: servings and time

const LABELS = [
  ['total', 'total(?: cook(?:ing)?)?(?: time)?|ready in|time|takes'],
  ['prep', 'prep(?:aration)?(?: time)?|hands[- ]on(?: time)?'],
  ['cook', '(?:cook|bake|cooking|baking)(?: time)?'],
  ['other', '(?:active|inactive|chill(?:ing)?|rest(?:ing)?|cool(?:ing)?|marinat(?:e|ing)|ris(?:e|ing)|prov(?:e|ing)|proof(?:ing)?|soak(?:ing)?|additional|freez(?:e|ing)|stand(?:ing)?|setting|roast(?:ing)?)(?: time)?'],
  ['serves', 'serves|servings'],
  ['makes', 'yields?|makes'],
];
const LABEL = LABELS.map(([, pattern]) => `(${pattern})`).join('|');
const FACT_START = new RegExp(`\\b(?:${LABEL})\\b(?: ?[:–-] ?| )(?=(?:about|approx(?:\\.|imately)?|around|up to|under|~)? ?[\\d${FRACTION}]|(?:one|two|three|four|five|six|eight|ten|twelve|a|an) )`, 'gi');
const LABEL_ONLY = new RegExp(`^(?:${LABEL}) ?:?$`, 'i');
const TIME_UNIT = '(days?|d|hours?|hrs?|h|minutes?|mins?|m|seconds?|secs?|s)(?![a-z])\\.?';
// A page read aloud repeats its units: "10 minutes mins".
const TIME_PART = new RegExp(`(?:, ?| ?and | )?(\\d+(?:\\.\\d+)?(?: \\d/\\d)?|\\d/\\d|\\d* ?[${FRACTION}]) ?${TIME_UNIT}(?: ?(?:hours?|hrs?|minutes?|mins?|days?)(?![a-z])\\.?)*`, 'iy');
const FRACTION_VALUES = { '½': 1 / 2, '⅓': 1 / 3, '⅔': 2 / 3, '¼': 1 / 4, '¾': 3 / 4, '⅕': 1 / 5, '⅖': 2 / 5, '⅗': 3 / 5, '⅘': 4 / 5, '⅙': 1 / 6, '⅚': 5 / 6, '⅛': 1 / 8, '⅜': 3 / 8, '⅝': 5 / 8, '⅞': 7 / 8 };

function numberOf(text) {
  return text.trim().split(/ |(?=[^\d./])/).filter(Boolean).reduce((sum, part) => {
    const [top, bottom] = part.split('/');
    return sum + (FRACTION_VALUES[part] ?? (bottom ? Number(top) / Number(bottom) : Number(top)));
  }, 0);
}

/** Minutes for one exact stated time; null for ranges, "plus overnight" and anything else unsure. */
function statedMinutes(text) {
  const time = text.replace(/^(?:about|approx(?:\.|imately)?|around|~) ?/i, '').trim();
  let at = 0;
  let minutes = 0;
  while (at < time.length) {
    TIME_PART.lastIndex = at;
    const part = TIME_PART.exec(time);
    if (!part) return null;
    const unit = part[2][0].toLowerCase();
    minutes += numberOf(part[1]) * { d: 1440, h: 60, m: 1, s: 1 / 60 }[unit];
    at = TIME_PART.lastIndex;
  }
  return wholeMinutes(minutes);
}
const isTime = text => short(text, 60) && /^\D{0,15}[\d½¼¾⅓⅔]/.test(text) && /\d\s*(?:days?|d|hours?|hrs?|h|minutes?|mins?|m)(?![a-z])/i.test(text.replace(/[½¼¾⅓⅔]/g, '1'));
const isYield = text => short(text, 80) && wordsOf(text).length <= 10 && !(/[.!]$/.test(text) && wordsOf(text).length > 5) && !isTime(text) && !(/^an? /i.test(text) && (text.includes(',') || wordsOf(text).length > 5));
const kindOf = match => LABELS[match.slice(1, LABELS.length + 1).findIndex(Boolean)][0];

/** "(Serves 4)" loses the bracket that closes nothing; "4 serving(s)" keeps its own. */
const withoutLooseBracket = text => text.endsWith(')') && text.split(')').length > text.split('(').length ? text.slice(0, -1) : text;

/** Reads a line made only of facts ("Prep 10 mins | Serves 4"), glued or not; null for any other line. */
function factsOf(text) {
  if (!short(text, 200) || !/[\d½¼¾⅓⅔]|\b(?:one|two|three|four|five|six|eight|ten|twelve|an?)\b/i.test(text)) return null;
  const line = deglue(text).replace(/^[^\p{L}\d]+/u, '');
  const portions = /^\d+(?: ?(?:-|–|to) ?\d+)? (?:servings?|portions?)(?=\)?$)/i.exec(line);
  if (portions) return [{ kind: 'serves', value: portions[0] }];
  const starts = [...line.matchAll(FACT_START)];
  if (!starts.length || starts[0].index !== 0) return null;
  const facts = starts.map((start, index) => ({
    kind: kindOf(start),
    value: withoutLooseBracket(line.slice(start.index + start[0].length, starts[index + 1]?.index).replace(/^[\s:]+|[\s|•·,;./(–—-]+$/g, '')),
  }));
  return facts.every(({ kind, value }) => value && (kind === 'serves' || kind === 'makes' ? isYield(value) : isTime(value))) ? facts : null;
}

function labelOf(text) {
  const match = short(text, 40) && LABEL_ONLY.exec(deglue(text).trim());
  if (match) return kindOf(match);
  if (/^prep(?:aration)? (?:and|&) cook(?:ing)? time ?:?$/i.test(text)) return null; // heads both times, and is neither
  return short(text, 40) && /^(?:\p{L}[\p{L}-]* ){1,3}time ?:?$/iu.test(text) ? 'other' : null;
}
/** "Infusing: 2 hrs": a time under a name not known here, so prep and cook are not the whole of it. */
const OTHER_TIME = /^\p{L}[\p{L} -]{2,30}(?: time ?:? ?|: ?)(?=\D{0,8}[\d½¼¾])/iu;
const fitsLabel = (kind, text) => kind === 'serves' || kind === 'makes' ? /^\D{0,8}\d/.test(text) && isYield(text) : isTime(text);

/** Facts in lines from..to, including labels and values on separate lines, whichever comes first. */
function collectFacts(pieces, from, to) {
  const facts = [];
  for (let at = from; at < to; at += 1) {
    const { text } = pieces[at];
    const stated = factsOf(text) ?? headingOf(text)?.facts;
    if (stated) { facts.push(...stated); continue; }
    if (short(text, 60) && (/^\(?(?:plus|\+) /i.test(text) || isTime(text.replace(OTHER_TIME, CUT).split(CUT)[1] ?? '') || (/^\p{L}[\p{L} -]{2,30}:$/u.test(text) && !labelOf(text) && at + 1 < to && isTime(pieces[at + 1].text)))) facts.push({ kind: 'other', value: text });
    if (!labelOf(text)) continue;
    const previous = pieces[at - 1]?.text ?? '';
    const valueFirst = !text.endsWith(':') && at > from && !labelOf(previous) && !isDate(previous) && fitsLabel(labelOf(text), previous);
    let end = at;
    const labels = [];
    // Follow the run of label, value, label, value (or the reverse) to its end.
    while (end < to && labelOf(pieces[end].text)) {
      const kind = labelOf(pieces[end].text);
      const after = end + 1 < to ? pieces[end + 1].text : '';
      labels.push({ kind, before: pieces[end - 1]?.text ?? '', after: fitsLabel(kind, after) ? after : null });
      end += after && !labelOf(after) && /\d/.test(after) && short(after, 60) ? 2 : 1;
    }
    const forward = labels.every(({ after }) => after !== null);
    if (forward && valueFirst && /[a-z]/i.test(previous)) {
      // Values before and after every label: which goes with which is a guess, so none is taken.
      facts.push(...labels.filter(({ kind }) => kind !== 'serves' && kind !== 'makes').map(({ kind }) => ({ kind, value: '' })));
      at = end - 1;
      continue;
    }
    for (const { kind, before, after } of labels) {
      if (!valueFirst || forward) { if (after !== null) facts.push({ kind, value: after }); } else if (fitsLabel(kind, before)) facts.push({ kind, value: before });
    }
    at = end - 1;
  }
  return facts;
}

/** One value when every statement of it agrees, else null: a page that contradicts itself is left to the person. */
function agreed(values, same = value => value) {
  return values.length && new Set(values.map(same)).size === 1 ? values.reduce((best, value) => String(value).length > String(best).length ? value : best) : null;
}

function yieldFrom(facts) {
  for (const kind of ['serves', 'makes']) {
    const stated = facts.filter(fact => fact.kind === kind).map(({ value }) => value);
    if (stated.length) return agreed(stated, value => (value.match(/\d+/g) ?? [value.toLowerCase()]).join('-')) ?? '';
  }
  return '';
}

function minutesFrom(facts) {
  const minutes = kind => agreed(facts.filter(fact => fact.kind === kind).map(({ value }) => statedMinutes(value)));
  if (facts.some(({ kind }) => kind === 'total')) return minutes('total');
  return facts.some(({ kind }) => kind === 'other') ? null : addTimes(minutes('prep'), minutes('cook'));
}

// ---- cooking sentences

const VERBS = new Set('add adjust allow arrange assemble bake baste beat blanch blend blitz bloom boil braise bring broil brown brush bubble build carve char check chill chop clarify close coat combine cook cool copy cover crack cream crimp crumble crush cube cure cut dab decorate deep-fry deglaze deseed dice dip discard dissolve divide dollop dot double drain drape dredge dress drizzle drop dry dump dust ease empty emulsify enjoy fill finish flake flatten flip fluff fold form freeze frost fry garnish gather get glaze grate grease grill grind heat increase infuse insert invert keep knead knock ladle lay layer leave let line loosen lower make marinate mash massage measure melt microwave mince mist mix mound move nestle open pack paint pan-fry parboil pat peel pick pierce pinch pipe place plate plunge poach pop portion pound pour pre-heat prebake preheat prepare press prick process prop pull pulse punch puree purée push put raise reduce refrigerate reheat remove render repeat reserve rest return rinse roast roll rotate rub sandwich saute sauté save scald scatter scoop score scrape scrub seal sear season separate serve set shake shape shred shuck sieve sift simmer skewer skim slather slice slide slip smash smear smooth snip soak soften spike split spoon spray spread sprinkle spritz squash squeeze stack stand steam steep stew stir store strain stretch strip stuff sweat swirl take tap taste tear temper tent thaw thin throw tie tilt tip toast top toss transfer trickle trim truss tuck turn twist uncover unmold unmould unroll unwrap use wait warm wash watch weigh whip whirl whisk whizz wilt wipe work wrap wring blot brine char clean core dimple douse dunk halve heap hollow hull husk lift lock macerate moisten nudge pile proof prove run scramble segment smother spin sterilise sterilize torch tumble unfold'.split(' '));
/** Foods that are verbs only before "the" or "a": "Oil a tin", never "Salt and pepper". */
const NOUN_VERBS = new Set('butter flour ice oil pit prep quarter salt seed shell stem zest'.split(' '));
/** Verbs that are as often the name of a food ("toast, to serve"): only a step when the next word shows it. */
const FOOD_VERBS = new Set('brown chill cool cream cube crumble dice dust fry glaze grill mash mince pinch press roast roll score slice spray stuff thin toast top warm whip'.split(' '));
const FOLLOWS_VERB = /^(?:the|a|an|in|into|with|until|each|all|both|your|it|them|this|together|over|under|on|to|and|or|off|out|down|well|gently|once|again|overnight|for|any|half|remaining|some|every|\d.*|\w+ly)$/;
const OPENERS = new Set('in on off to with using when while once after as at if meanwhile next then now finally first second third last before working for until immediately gently carefully lightly quickly slowly thoroughly generously alternatively during from by just continue start begin do don\'t slowly keeping'.split(' '));
const FIRST_PERSON = /^(?:i|i'm|i've|i'd|we|we've|my|our|made|loved?|delicious|thanks?|thank|great|amazing|wow|yum+y?|awesome|perfect|excellent|fantastic|so good|can (?:i|you)|this (?:was|recipe|is my|is the|looks))\b/i;
const word = text => text.toLowerCase().replace(/’/g, "'").replace(/^[^\p{L}\d]+|[^\p{L}\d]+$/gu, '');

function inTitleCase(text) {
  const long = wordsOf(text).filter(part => /^\p{L}{4}/u.test(part));
  return long.length > 0 && long.filter(part => /^\p{Lu}/u.test(part)).length > long.length * 0.6;
}

/** Whether a line reads as an instruction to a cook. */
function isStep(text) {
  const line = stripMark(text);
  const sentence = /[.!:;)…]$/.test(line);
  const words = wordsOf(line.slice(0, 1200));
  if (/\?$/.test(line) || FIRST_PERSON.test(line) || (!sentence && words.length > 1 && inTitleCase(line) && line !== line.toUpperCase())) return false;
  const leadIn = /^([^:.]{1,60}): (.+)$/s.exec(line.slice(0, 1200));
  if (leadIn && wordsOf(leadIn[1]).length <= 6 && isStep(leadIn[2])) return true;
  const [first, second] = [word(words[0] ?? ''), word(words[1] ?? '')];
  if (NOUN_VERBS.has(first)) return /^(?:the|a|an|your|both|each)$/.test(second) && words.length >= 3;
  if (VERBS.has(first)) {
    if (/,$/.test(words[0])) return sentence && words.length >= 4;
    if (FOOD_VERBS.has(first) && words.length > 1 && !(FOLLOWS_VERB.test(second) && !(second === 'for' && !/^\d/.test(words[2] ?? '')))) return sentence && words.length >= 5;
    return sentence || words.length >= 3;
  }
  return OPENERS.has(first) && words.length >= 4 && words.some(part => VERBS.has(word(part)));
}

/** A step number at the start of a line: { number, rest }, or null. "2 cups" is never one. */
function stepNumber(text, expected) {
  const line = stripMark(text);
  const keycap = /^(\d)\ufe0f?\u20e3 ?/u.exec(line);
  if (keycap) return { number: Number(keycap[1]), rest: line.slice(keycap[0].length) };
  const match = /^step ?(\d{1,2})(?!\d)(?: ?(?:of|\/) ?\d{1,2}(?!\d))? ?[.:)–—-]? ?/i.exec(line) ?? /^(\d{1,2})(?:[.)] |[.)](?=[^\s\d])|: | [–—-] (?=\p{Lu})|[.):]?$)/u.exec(line);
  if (match) return { number: Number(match[1]), rest: line.slice(match[0].length) };
  const bare = /^(\d{1,2}) ?(?=\p{Lu})/u.exec(line);
  return bare && Number(bare[1]) === expected && isStep(line.slice(bare[0].length)) ? { number: expected, rest: line.slice(bare[0].length) } : null;
}

// ---- cutting a paste into pieces

const CUT = '\u0000';
const GLUED_HEADING = /([a-z\d.!?)½¼¾])(Ingredients|Method|Directions|Instructions|Preparation)(?=:|[A-Z\d½¼¾⅓⅔▢☐□]|$)/g;
const GLUED_FACT = /([a-z\d.!?)])((?:Serves|Servings|Yield|Makes|(?:Prep(?:aration)?|Cook(?:ing)?|Total|Active)(?: Time)?):? ?)(?=\d)/g;
const GLUED_AFTERWORD = /([.!?)])((?:Recipe )?(?:Notes?|Nutrition(?: Facts| Information)?|Tips|Storage|Comments|Reviews|Equipment|Special Equipment))(?=[A-Z\d:(]|$)/g;
const GLUED_BYLINE = /([a-z!?)])((?:By [A-Z][a-z]+ [A-Z]|(?:Updated|Published|Posted)(?: on)?:? [A-Z\d]))/g;
const GLUED_BUTTON = /([a-z\d)])(?=(?:Jump to|Cook Mode|(?:Print|Save|Rate|Pin) Recipe)\b)/g;
const AMOUNT_AFTER_LETTER = new RegExp(`([a-z)])(?=${NUMBER} ?\\S)`, 'g');

function cutCredit(text) {
  const tail = Math.max(0, text.length - 110);
  const end = /[.!?)] ?(?=\p{Lu})/gu;
  end.lastIndex = tail;
  for (let match = end.exec(text); match; match = end.exec(text)) {
    const at = match.index + match[0].length;
    if (isCredit(text.slice(at)) && (!match[0].endsWith(' ') || !text.slice(at).includes('/'))) return `${text.slice(0, at)}${CUT}${text.slice(at)}`;
  }
  return text;
}

/** "1. Mix.2. Bake." is two steps; the next number must follow the end of a sentence, or a letter it is glued to. */
function cutNumbered(text) {
  if (!/^(?:step )?1[.):]/i.test(text)) return text;
  let out = '';
  let from = 0;
  for (let number = 2; number < 60; number += 1) {
    const next = new RegExp(`(?:[.!?)] ?|\\p{Ll})(?=(?:Step ?)?${number}[.):] ?\\p{Lu})`, 'gu');
    next.lastIndex = from;
    const match = next.exec(text);
    if (!match) break;
    const end = match.index + match[0].length;
    out += text.slice(from, end) + CUT;
    from = end;
  }
  return out + text.slice(from);
}

/** "2 cups flour1 egg" is two ingredients when every part starts with a quantity. */
function cutIngredients(text) {
  if (!short(text, 5000) || !isQuantityStart(text)) return text;
  const parts = text.replace(AMOUNT_AFTER_LETTER, `$1${CUT}`).split(CUT);
  return parts.length > 1 && parts.every(part => isQuantity(part) && !BARE_AMOUNT.test(part)) && parts.some(isStrongQuantity) ? parts.join(CUT) : text;
}
const isQuantityStart = text => STARTS_WITH_NUMBER.test(stripMark(text));

/** A heading with the start of its section on the same line: "Method: Heat", "Ingredients2 cups flour". */
function cutHeading(text) {
  const match = /^([#*_ ]*(?:ingredients|method|directions|instructions|preparation)[*_]*)( ?: ?[*_]*| ?)(?=\S)/i.exec(text);
  if (!match || headingOf(text) || factsOf(text)) return text;
  const rest = text.slice(match[0].length);
  const separated = match[2].includes(':');
  const glued = match[2] === '' && /^[\p{Lu}\d½¼¾⅓⅔▢☐□•]/u.test(rest);
  const starts = /ingredients/i.test(match[1]) ? separated || MARK.test(rest) || isStrongQuantity(rest) || (glued && isQuantity(rest))
    : !isTime(rest) && (stepNumber(rest, 1)?.rest || ((separated || glued) && wordsOf(rest).length >= 3));
  return starts ? `${match[0]}${CUT}${rest}` : text;
}

/** What every place to cut has in common, so that ordinary lines skip the work. */
const MAY_NEED_CUTTING = /\S[▢☐□❑]|•.*•|[a-z\d.!?)½¼¾][A-Z½⅓⅔¼¾]|[a-z)]\d|:|[.!?)] ?[\d\p{Lu}]|^[#*_ ]*(?:[Ii]ngredients|INGREDIENTS|[Mm]ethod|METHOD|[Dd]irections|DIRECTIONS|[Ii]nstructions|INSTRUCTIONS|[Pp]reparation|PREPARATION)/u;

function cut(line) {
  if (!MAY_NEED_CUTTING.test(line)) return [line];
  let text = line.replace(GLUED_HEADING, `$1${CUT}$2`).replace(GLUED_FACT, `$1${CUT}$2`).replace(GLUED_AFTERWORD, `$1${CUT}$2`).replace(GLUED_BYLINE, `$1${CUT}$2`).replace(GLUED_BUTTON, `$1${CUT}`).replace(/(\S) ?(?=[▢☐□❑])/g, `$1${CUT}`);
  if (/^[#*_ ]*ingredients/i.test(text)) text = text.replace(/(\S) (?=(?:Method|Directions|Instructions|Preparation): )/g, `$1${CUT}`);
  if (/\bIngredients:/.test(text) && /\b(?:Method|Directions|Instructions|Preparation):/.test(text)) {
    text = text.replace(/(\S) (?=(?:Ingredients|Method|Directions|Instructions|Preparation):)/g, `$1${CUT}`).replace(/^([^\u0000]{3,100}?) (?=(?:Serves|Makes) \d{1,3}\u0000)/, `$1${CUT}`);
  }
  text = text.split(CUT).map(cutHeading).join(CUT);
  if (/(?:^|\u0000)•/.test(text)) text = text.replace(/([^\u0000]) ?(?=• )/g, `$1${CUT}`);
  return text.split(CUT).flatMap(part => cutNumbered(part).split(CUT)).flatMap(part => cutCredit(part).split(CUT)).flatMap(part => cutIngredients(part).split(CUT)).map(part => part.trim()).filter(Boolean);
}

/** @returns {{ text: string, line: number, whole: string, gap: boolean }[]} gap: a blank line stands before it. */
function piecesOf(raw) {
  const pieces = [];
  let gap = false;
  raw.replace(/\r\n?|[\v\f\u0085\u2028\u2029]/g, '\n').split('\n').forEach((rawLine, line) => {
    const whole = tidy(rawLine);
    if (!whole) { gap = true; return; }
    cut(whole).forEach((text, index) => pieces.push({ text, line, whole, gap: gap && index === 0 }));
    gap = false;
  });
  // Phones and mail put a blank line after every line; then a blank line says nothing.
  if (pieces.filter(piece => piece.gap).length > pieces.length * 0.8) pieces.forEach(piece => { piece.gap = false; });
  return pieces;
}

// ---- choosing the recipe

const isProse = text => wordsOf(text).length > 15 || (/[.!?]$/.test(text) && wordsOf(text).length >= 6);
/** A sentence to the reader, unlike a long ingredient such as "Tortillas, lime wedges and salsa, to serve." */
const isRemark = text => /[.!?]$/.test(text) && /\b(?:you|you'll|you're|i|i'm|we|it|it's|is|are|this|these|can|will|don't)\b/i.test(text.replace(/’/g, "'"));
const isAside = text => isFurniture(text) || isCredit(text) || isDate(text) || isByline(text);
/** "Dough being rolled out." above a photo credit: a caption, unless it tells the cook how something should be. */
const isCaption = (text, below) => below !== undefined && isCredit(below) && !/\b(?:will|should|is|are|may|might|can|must|won't|don't|do|it's|you|be)\b/i.test(text) && !isStep(text);
const servingFacts = text => factsOf(text)?.some(({ kind }, _, all) => kind !== 'cook' && kind !== 'other' || all.length > 1) ?? false;

/** "2" or "2 cups" alone on a line, with what it measures on the next. */
function isLoneAmount(pieces, at) {
  const next = pieces[at + 1]?.text;
  return next !== undefined && BARE_AMOUNT.test(stripMark(pieces[at].text)) && /^\p{L}/u.test(next) && !isQuantity(next) && !isFurniture(next) && !headingOf(next) && !labelOf(next);
}

/** "For the whipped feta", or a word that is a part of a dish and never the whole: the name of one part of a recipe. */
const FOR_THE = /^(?:for|to make) (?:the|a|an) \p{L}[^.!?]*$/iu;
const COMPONENT = /^(?:the )?(?:toppings?|filling|sauce|dressing|garnish|frosting|icing|glaze|crust|base|marinade|dough|batter|pastry|meringue|crumble|syrup|gravy)$/;
const isPartName = text => short(text, 60) && (FOR_THE.test(text) || COMPONENT.test(plain(text)));

/** The part name standing above the heading at `at`, or null. */
function partNameAbove(pieces, at) {
  let above = at - 1;
  while (above >= 0 && above > at - 4 && isAside(pieces[above].text)) above -= 1;
  return above >= 0 && isPartName(pieces[above].text) ? above : null;
}

/** Whether the part name at `at` opens a part with ingredients of its own. */
function opensPart(pieces, at) {
  if (!isPartName(pieces[at].text)) return false;
  let below = at + 1;
  while (below < pieces.length && below < at + 4 && isAside(pieces[below].text)) below += 1;
  return below < pieces.length && headingOf(pieces[below].text)?.kind === 'ingredients';
}

const HOLDS_QUANTITY = new RegExp(`(?:^|[ (,–-])${AMOUNT}[ -]?${UNIT}`, 'i');
const PANTRY = /\b(?:salt|pepper|oil|bread|leaves|handful|bunch|pinch|sprigs?|to taste|(?:to|for) (?:serve|serving|garnish))\b/i;
const TOOLS = /\b(?:equipment|tools|you(?:'ll| will) also need)\b/;
const COOKWARE = /\b(?:pans?|pots?|ovens?|skillets?|bowls?|dish(?:es)?|trays?|(?:baking|cookie|sheet) (?:sheets?|pans?)|moulds?|molds?|racks?|braisers?|blenders?|processors?|mixers?|thermometers?|ramekins?|griddles?|whisks?|rolling pins?|spatulas?|scales?|graters?|peelers?|knife|knives|tongs|foil|parchment)\b/i;
/** Whether a line below a box of notes, tools, nutrition or links is an ingredient all the same. */
function isMissedIngredient(pieces, at) {
  const { text } = pieces[at];
  if (!isQuantity(text) || (!isStrongQuantity(text) && inTitleCase(text) && text !== text.toUpperCase()) || /[.!?]$|=|\b(?:is|are|can (?:be|also|replace|stand|go)|equals|makes|works?)\b/i.test(text)) return false;
  const beside = BARE_AMOUNT.test(stripMark(text)) ? [pieces[at - 1], pieces[at + 1]].map(piece => piece?.text ?? '') : [text.replace(STARTS_WITH_NUMBER, '').replace(/^ ?(?:g|mg|kcal|grams?)\b ?/i, '')];
  return !beside.some(line => NUTRIENT.test(line)) && !COOKWARE.test(text);
}

/** Whether a line left out below a box in the list may belong to it: by its amount, by its place under a note, or because the method uses it. */
function mayBeIngredient(pieces, at, box, cooked) {
  const { text } = pieces[at];
  if (isMissedIngredient(pieces, at)) return true;
  if (/[.!?]$/.test(text) || COOKWARE.test(text) || NUTRIENT.test(text) || /\b(?:calories|fat|protein|carb\w*)\b/i.test(text)) return false;
  if (short(text, 160) && HOLDS_QUANTITY.test(text) && !BARE_AMOUNT.test(text)) return true;
  const words = [...wordsIn(text)];
  return isBareLine(text) && (isNoteBox(pieces[box].text) || PANTRY.test(text) || (words.length > 0 && words.every(part => cooked.has(part))));
}

/** A box whose own words are sentences, so that "Salt" below them is no part of it. */
const isNoteBox = text => endOf(text, true) === 'notes' && !TOOLS.test(plain(text)) && !/nutri|calorie|serving|amount/i.test(text);
const isBareLine = text => wordsOf(text).length <= 8 && !/[.!?]$/.test(text) && !isAside(text) && !labelOf(text) && !factsOf(text) && !headingOf(text) && !endsRecipe(text, true);

/** A box or an advert between two ingredients: the list goes on at the next amount, or at the bare "Salt" just above it. */
function resumeList(pieces, at, to, bounded) {
  let box = at;
  for (let next = at + 1; next < Math.min(to, at + 25); next += 1) {
    const { text } = pieces[next];
    if (headingOf(text)?.kind === 'method' || (!bounded && ((isInstruction(text) && !ADVICE.test(text)) || stepNumber(text, 1) || endOf(text, true) === 'replies'))) return null;
    if (isPromotion(text) || endsRecipe(text, true)) { box = next; continue; }
    if (!isMissedIngredient(pieces, next)) continue;
    let first = next;
    if (isNoteBox(pieces[box].text)) while (first - 1 > (/: ?\S/.test(pieces[box].text) ? box : box + 1) && isBareLine(pieces[first - 1].text)) first -= 1;
    return first;
  }
  return null;
}

/** The ingredient lines after `from`. `bounded` means a method heading stands at `to`. */
function readIngredients(pieces, from, to, { wholePage, bounded }) {
  const picked = [];
  let at = from;
  for (; at < to; at += 1) {
    const { text } = pieces[at];
    if (headingOf(text)?.kind === 'ingredients') { if (headingOf(text).named) picked.push(at); continue; }
    if (labelOf(text)) { if (at + 1 < to && fitsLabel(labelOf(text), pieces[at + 1].text)) at += 1; continue; }
    if (factsOf(text)) continue;
    if (wholePage && (isLinkInPassing(text) || INVITATION.test(plain(text)))) continue;
    if ((endsRecipe(text, wholePage) && !/^serve /.test(plain(text))) || (wholePage && isPromotion(text))) {
      const next = resumeList(pieces, at, to, bounded);
      if (next === null) break;
      at = next - 1;
      continue;
    }
    if (isFurniture(text) || (wholePage && /^(?:photo|image|credit)/i.test(text) && isCredit(text))) continue;
    if (isQuantity(text) || isLoneAmount(pieces, at)) { picked.push(at); continue; }
    if (/^[$£€] ?\d/.test(text) || (wholePage && /^(?:[\w'’]+ ){0,2}(?:notes?|tips?) ?: ?\S/i.test(text))) continue;
    if (statedMinutes(text) !== null || (wholePage && (isDate(text) || isByline(text) || isRating(text)))) continue;
    if (!bounded && (isStep(text) || stepNumber(text, 1))) break;
    if (wholePage && isProse(text) && (!bounded || wordsOf(text).length > 45 || isRemark(text))) { if (bounded) continue; break; }
    if (!bounded && isProse(text)) break;
    picked.push(at);
  }
  // A part name with nothing under it belongs to the method below.
  if (picked.length > 1 && FOR_THE.test(pieces[picked.at(-1)].text)) picked.pop();
  const list = joinAmounts(pieces, picked);
  const like = list.filter(isIngredientLike).length;
  // Between the two headings two amounts are enough; without the second, the lines must speak for themselves.
  return { picked, end: bounded ? to : at, sure: like >= (list.length <= 2 ? 1 : 2) && (bounded || like >= list.length * 0.4) };
}

/** Whether steps really follow this method heading, rather than more menu. A box of notes can stand between them. */
function leadsToSteps(pieces, heading, wholePage) {
  let looked = 0;
  let boxed = false;
  for (let at = heading + 1; at < Math.min(pieces.length, heading + 40) && looked < (boxed ? 25 : 5); at += 1) {
    const { text } = pieces[at];
    if (isAside(text)) continue;
    const end = isLinkInPassing(text) ? null : isPromotion(text) ? 'advert' : endOf(text, wholePage);
    if (headingOf(text) || end === 'replies') return false;
    if (end) { boxed = true; continue; }
    if (boxed ? (isInstruction(text) || isInstruction(stepNumber(text, 1)?.rest ?? '')) && !ADVICE.test(text) : stepNumber(text, 1) || isStep(text)) return true;
    looked += 1;
  }
  return !wholePage && looked > 0;
}

/** Without a heading, ingredients are the longest run of lines that start with a quantity. */
function findRun(pieces, to, wholePage) {
  const quantities = run => run.filter(index => isQuantity(pieces[index].text)).length;
  const couldBelong = text => wordsOf(text).length <= 8 && !/[.!?]$/.test(text) && !isStep(text) && !isAside(text) && !headingOf(text) && !endsRecipe(text, wholePage) && !factsOf(text) && !stepNumber(text, 1);
  let best = [];
  let run = [];
  let maybe = []; // "salt": an ingredient if another quantity follows, or if it closes a typed list
  const close = () => {
    if (!wholePage) run.push(...maybe.filter(index => !pieces[index].gap));
    if (quantities(run) > quantities(best)) best = run;
    run = [];
    maybe = [];
  };
  for (let at = 0; at < to; at += 1) {
    const { text } = pieces[at];
    if (isQuantity(text) && (at > 0 || wholePage || isStrongQuantity(text)) && !isStep(text.replace(/^\d+ /, ''))) {
      run.push(...maybe, at);
      maybe = [];
    } else if (run.length && maybe.length < 2 && couldBelong(text)) maybe.push(at);
    else if (run.length) close();
  }
  close();
  if (!best.length) return null;
  const strong = best.filter(index => isStrongQuantity(pieces[index].text)).length;
  const next = pieces[best.at(-1) + 1]?.text ?? '';
  const enough = wholePage ? quantities(best) >= 3 && strong >= 2 : quantities(best) >= 2 || (strong === 1 && isStep(next));
  if (!enough) return null;
  const above = pieces[best[0] - 1]?.text ?? '';
  const isPart = best[0] > 1 && /^for |:$/i.test(above) && short(above, 60) && !factsOf(above) && !labelOf(above);
  return isPart ? [best[0] - 1, ...best] : best;
}

function chooseRecipe(pieces, wholePage) {
  const count = pieces.length;
  const headings = pieces.map(({ text }) => headingOf(text));
  const methods = headings.map((heading, at) => heading?.kind === 'method' && leadsToSteps(pieces, at, wholePage) ? at : -1).filter(at => at >= 0);
  const starts = headings.map((heading, at) => heading?.kind === 'ingredients' ? at : -1).filter(at => at >= 0).slice(0, 60);
  const candidates = starts.map((start, index) => {
    const method = methods.find(at => at > start) ?? count;
    // "Ingredients for the filling" continues a list, and so does "For the filling" with "Ingredients" under it;
    // a second plain "Ingredients" starts another.
    const next = starts.slice(index + 1).find(at => !headings[at].named && partNameAbove(pieces, at) === null) ?? count;
    const bounded = method < next;
    const from = headings[start].named ? start : partNameAbove(pieces, start) ?? start + 1;
    const list = readIngredients(pieces, from, Math.min(method, next, from + 400), { wholePage, bounded });
    return { ...list, start, method: bounded ? method : null };
  });
  const factsNear = ({ start }) => pieces.slice(Math.max(0, start - 25), start + 1).some(({ text }) => servingFacts(text) || labelOf(text));
  const chosen = candidates.find(option => option.sure && option.method !== null && factsNear(option))
    ?? candidates.find(option => option.sure && option.method !== null)
    ?? candidates.find(option => option.sure)
    ?? candidates.find(option => option.picked.length && (!wholePage || (option.method !== null && option.picked.length > 1 && option.picked.length <= 30 && option.picked.every(index => wordsOf(pieces[index].text).length <= 6))));
  if (chosen) return { ...chosen, earlier: methods.filter(at => at < chosen.start).at(-1) ?? null };
  const method = methods[0] ?? null;
  const run = findRun(pieces, method ?? count, wholePage);
  if (run) return { headless: true, picked: run, start: run[0], end: method ?? run.at(-1) + 1, method };
  return method === null ? null : { picked: [], start: method, end: method, method };
}

const LINK_LINE = /^(?:[^\s:]{1,20}:? ){0,3}https?:\/\/\S+$/i;
const PART = /^(?:(?:to )?assembl[ey]|assembling|to (?:serve|finish)|finishing|topping|filling|sauce|dressing|garnish)$/;
/** A mail or book that wraps its lines breaks a sentence before a small letter, after a word that cannot end one. */
const isUnfinished = text => /(?:,| (?:and|or|the|an?|of|to|with|in|into|until|for|from|on|then|plus|you|it))$/i.test(text);
const continues = (before, text) => isUnfinished(before) && /^\p{Ll}/u.test(text);

const SIGN_OFF = /^(?:love|cheers|best(?: wishes)?|(?:kind |warm )?regards|(?:many )?thanks|sent from my .{1,40})[,!.]?$/i;

/** Headings inside the ingredients ("Frosting"): short, capitalised and followed by a quantity. */
const partsOf = (pieces, picked) => new Set(picked.filter((index, at) => at + 1 < picked.length && !isQuantity(pieces[index].text) && inTitleCase(pieces[index].text) && isQuantity(pieces[picked[at + 1]].text)).map(index => plain(pieces[index].text)));

const STEP_LABEL = /^step ?\d{1,2}(?:(?! ?\w)| ?(?:of|\/) ?\d)/i;
const isInstruction = text => isStep(text) && /[.!)]$/.test(text);
const sharesWord = (text, known) => [...wordsIn(text)].some(part => known.has(part));

// A box can stand between two steps: a note, a tip, an advert, links. Numbers show where the
// method goes on. Without them only the words can, so each line under the box is read as one of:
// 'step', cooking that uses this recipe; 'tip', an instruction that depends on the reader or the
// next time; 'vague', one that names nothing of this recipe; 'advice' on keeping and changing the
// dish, which is never a step; or null.

const PERIOD = '(?:\\d+|an?|one|two|three|four|five|six|a few|several)(?: ?(?:-|–|to|or) ?\\d+)?';
const ADVICE = new RegExp(`^(?:to (?:store|freeze|reheat|make ahead)|store|swap|substitute|sub|freeze(?!.*(?:\\d|\\buntil\\b))|reheat(?!.*\\b(?:add|stir|toss|serve))|use\\b.*\\binstead)\\b|\\b(?:stored? (?:in|at|for|leftovers|any|the|it|them)|swap(?:ped)? |substitut\\w+|leftovers|airtight(?=.*\\b(?:days?|weeks?|months?)\\b)|from frozen|freezes|keeps (?:for|well|in)|can (?:also )?be\\b[^.]{0,80}\\bahead|(?:ahead(?: of time)?|in advance)(?=[.!)]*$)|(?<!\\b(?:and|or) )(?<!\\b(?:and|or) for )up to ${PERIOD} (?:days?|weeks?|months?))\\b`, 'i');
const TIP = /^(?:use |reheat |thaw |make sure |make (?:it|this) |keep |get |weigh |if (?:you|your|using|cooking|making|there) ?|don't |do not |to (?!serve|finish|assemble|make the)|for (?!the |each |serving|\d))|\b(?:if you|you (?:like|prefer|want)|instead|next time|to make (?:it|this)|for (?:extra|more|added|best|the best))\b/i;
const FOR_READERS = /^(?:let (?:me|us)|save|share|check|watch|get|enjoy|return to|start your|taste as)\b/i;
const COOKING = /\b(?:ovens?|pans?|pots?|skillets?|saucepans?|bowls?|trays?|tins?|sheets?|racks?|dough|batter|mixture|sauce|heat|simmer|boil|bake|fry|roast|drain|until|serve|enjoy|eat|minutes?|mins?|hours?|overnight|cool|chill|degrees)\b|\d ?(?:°|mins?\b|hrs?\b)/i;
const SERVED = /\b(?:serve|enjoy|eat)\b/i;
/** What cooks do last: after it, "Use a wide pan" under "Notes" is a note. */
const FINISHING = /\b(?:serve|enjoy|eat|garnish|sprinkle|scatter|drizzle|dust|top|pour over|cool|slice)\b/i;

/** How the steps so far are written, and whether they already told the cook to serve: what follows is then less likely to be more of them. */
const wayOf = (pieces, steps) => ({ finished: SERVED.test(steps.at(-1)?.text ?? ''), finishing: FINISHING.test(steps.at(-1)?.text ?? ''), marked: !steps.length || MARK.test(pieces[steps.at(-1).places[0]].text) });

const isTip = sentence => TIP.test(sentence.replace(/’/g, "'"));
const isTimed = text => /\buntil\b|\d ?(?:min|hour|hr|°)/i.test(text);
/** "Segment the oranges": a verb not listed, before what it is done to. */
const SOUNDS_LIKE_STEP = /^(?!(?:for|from|with|under|over|into|like|unlike|both|all|plus|but|and|so|is|are|does|did|was|where|why|how|half|some|most|only|even|just|also|through|because|though|although|unless|since|that|what|buy|choose|love|see|read|without|despite|besides|to|by|of|than|or|not|has|have) )\p{L}+(?<!ing|ed|ly|s) (?:the|your|each|both|them|it) \p{Ll}/iu;
const sentencesOf = text => stripMark(text.slice(0, 1200)).split(/(?<=[.!?;])\)? /);
function readsAs(text, { known, marked }) {
  // A list of its own inside a box is a list of notes, unless the steps are marked that way too.
  if (!marked && (MARK.test(text) || stepNumber(text, 1))) return null;
  if (/^(?:yes|no)\b[,.!]/i.test(text)) return null; // answers a question
  let advised = false;
  let vague = false;
  for (const sentence of sentencesOf(text)) {
    if (ADVICE.test(sentence)) { advised = true; continue; }
    if (!isStep(sentence) && !SOUNDS_LIKE_STEP.test(sentence)) continue;
    if (!COOKING.test(sentence) && !sharesWord(sentence, known)) { vague ||= !FOR_READERS.test(sentence) && !isTip(sentence); continue; }
    // "Curry powder: use hot or mild" is about the ingredient; "Make the sauce: whisk the oil" is not.
    const label = /^([^:.]{1,40}): /.exec(sentence)?.[1];
    if (label && sharesWord(label, known) && !isStep(`${label}.`) && !/^for /i.test(label) && !COOKING.test(sentence)) { advised = true; continue; }
    return advised || isTip(sentence) ? 'tip' : 'step';
  }
  return advised ? 'advice' : vague ? 'vague' : null;
}

/**
 * Where the method goes on after something that is not the recipe, or the end of
 * the paste when it does not, or not for certain: `mayHoldMore` then warns.
 */
function resumeSteps(pieces, at, why, { numbered, expected, heads, isPart, underPart, ...method }) {
  const over = pieces.length;
  if (numbered) {
    let replies = why === 'replies';
    for (let next = at; next < Math.min(over, at + 60); next += 1) {
      const { text } = pieces[next];
      if (headingOf(text)?.kind === 'ingredients' || opensPart(pieces, next)) return over;
      if (headingOf(text)?.named && !replies && next > at) return next;
      replies ||= endOf(text, true) === 'replies';
      const mark = stepNumber(text, expected);
      const said = mark && (mark.rest || (pieces.slice(next + 1, next + 4).find(piece => !isAside(piece.text))?.text ?? ''));
      if (!mark || !(isStep(said) || /[.!]$/.test(said) || STEP_LABEL.test(text))) continue;
      if ((mark.number === expected || (mark.number === 1 && underPart && next > at)) && (!replies || STEP_LABEL.test(text))) return next;
      return mark.number === 1 && !replies && next - 1 > at && (why === 'advert' ? heads : isPart)(pieces[next - 1].text) ? next - 1 : over;
    }
    return over;
  }
  let box = why;
  // The line under a bare "Notes" is the note.
  const holdsNote = index => box === 'notes' && endOf(pieces[index].text, true) === 'notes' && !/\d|: ?\S/.test(pieces[index].text);
  let note = holdsNote(at);
  let from = null; // the first of the instructions in a row just above `next`
  for (let next = at + 1; next < Math.min(over, at + 40); next += 1) {
    const { text } = pieces[next];
    if (headingOf(text)?.named && headingOf(text).kind === 'method' && box !== 'replies') return next;
    if (box === 'replies' || (isDate(text) && !isStamp(text)) || isByline(text) || headingOf(text) || isMissedIngredient(pieces, next) || servingFacts(text)) return over;
    const end = isPromotion(text) ? 'advert' : endOf(text, true);
    if (end) { box = end; note = holdsNote(next); from = null; continue; }
    if (isAside(text)) continue;
    const first = method.begun ? null : stepNumber(text, 1);
    if (first?.number === 1 && (STEP_LABEL.test(text) || isStep(first.rest || (pieces[next + 1]?.text ?? '')))) return next;
    if (note) { note = false; continue; }
    if (goesOnAt(pieces, next, box, method)) {
      from ??= next;
      return from - 1 > at && isPart(pieces[from - 1].text) ? from - 1 : from;
    }
    from = ['step', 'vague'].includes(readsAs(text, method)) ? from ?? next : null;
  }
  return over;
}

/** What a recipe makes on the way: as good a sign as an ingredient that a step is its own. */
const MADE = /\b(?:dough|batter|mixture|sauce|filling|dressing|marinade|glaze|loaf|loaves|cakes?)\b/i;

/** Whether the method certainly goes on at `at`, below a box of the kind `box`. */
function goesOnAt(pieces, at, box, method) {
  const { known, unstopped, finished } = method;
  const isMore = text => (unstopped || /[.!)]$/.test(text)) && readsAs(text, method) === 'step';
  if (!isMore(pieces[at].text)) return false;
  if (box === 'advert' && sharesWord(pieces[at].text, known)) return true;
  const run = []; // the sentences from here to the next heading; titles say nothing either way
  let advised = false;
  for (let next = at; next < pieces.length && run.length < 8 && !advised; next += 1) {
    const { text } = pieces[next];
    advised = ADVICE.test(sentencesOf(text)[0]);
    if (advised || headingOf(text) || isPromotion(text) || endsRecipe(text, true) || isDate(text)) break;
    if (!isAside(text) && !isCaption(text, pieces[next + 1]?.text) && (unstopped || /[.!?)]$/.test(text))) run.push(text);
  }
  const more = run.filter(isMore);
  const closes = box !== 'notes' && FINISHING.test(wordsOf(more[0] ?? '')[0] ?? '');
  return !finished && more.length * 2 > run.length && (more.some(text => sharesWord(text, known) || MADE.test(text)) || (box !== 'notes' && isTimed(more[0] ?? '')) || (more.length > 1 && more.every(isTimed)))
    && (closes || more.length > 1 || (!advised && (SERVED.test(more[0]) || isTimed(more[0]))));
}

/**
 * The steps from `from`, in order: { places, text }, places being the pieces the text came from,
 * and the last number when they are numbered. `parts` are the headings inside the ingredients,
 * `known` the words in them; `headed` means a method heading stands just before.
 */
function readSteps(pieces, from, { wholePage, headed, parts, known }) {
  const steps = [];
  const textAt = at => pieces[at]?.text ?? '';
  let waiting = [];
  let expected = 1;
  let numbered = false;
  let awaiting = false; // "Step 2" stands alone, and its words are still to come
  let hole = false; // and they never came
  let fresh = true; // a heading stands just above, so numbers may start again
  const isPart = text => isPartName(text) || PART.test(plain(text)) || parts.has(plain(text));
  const heads = text => /:$/.test(text) || /^(?:for|to) \p{L}/iu.test(text) || VERBS.has(word(wordsOf(text)[0] ?? '')) || isPart(text);
  // Where the steps themselves carry no full stops, a line without one is as good as the rest.
  const cooking = pieces.slice(from, from + 40).filter(({ text }) => isStep(text));
  const unstopped = headed && cooking.filter(({ text }) => !/[.!]$/.test(text)).length > cooking.length / 2;
  const accept = () => {
    steps.push(...waiting.filter(({ text }) => !wholePage || unstopped || /[.!)]$/.test(text) || heads(text)));
    waiting = [];
  };
  // In a typed note the cooking starts right after the ingredients, whatever its first words are.
  const follows = !wholePage && pieces.slice(from, from + 4).some(({ text }) => isStep(text));
  for (let at = from; at < pieces.length; at += 1) {
    const { text } = pieces[at];
    // "What You'll Need" with no amounts below it, between two steps, sells pans.
    const isShop = steps.length > 0 && headingOf(text)?.kind === 'ingredients' && !headingOf(text).named && !pieces.slice(at + 1, at + 5).some(piece => isIngredientLike(piece.text) || headingOf(piece.text));
    const heading = isShop ? null : headingOf(text);
    if (heading?.kind === 'ingredients' || opensPart(pieces, at)) break;
    if (heading) {
      if (steps.length && !heading.named && partNameAbove(pieces, at) === null) break;
      accept();
      if (heading.named) steps.push({ places: [at], text });
      fresh = true;
      continue;
    }
    if (wholePage && isLinkInPassing(text)) continue;
    const methodSoFar = () => ({ known, unstopped, ...wayOf(pieces, steps), begun: numbered || steps.length > 3 || steps.some(({ text }) => isStep(text)) });
    const resume = why => {
      // "Icing", an advert, "1. Beat the butter": the name of the part still stands above its first step.
      const above = waiting.at(-1);
      const name = [above ?? steps.at(-1)].find(line => line && (isPart(line.text) || (headingLike(line.text) && !/[.!?]$/.test(line.text) && !isStep(line.text) && wordsOf(line.text).length <= 5)));
      waiting = [];
      fresh = true;
      const next = resumeSteps(pieces, at, why, { numbered, expected, heads, isPart, underPart: Boolean(name), ...methodSoFar() });
      if (above && name === above && stepNumber(textAt(next), expected)?.number === 1) steps.push(above);
      return next - 1;
    };
    const advert = isShop || (wholePage && isPromotion(text));
    const end = advert ? 'advert' : endOf(text, wholePage);
    if (end) {
      if (!headed && !steps.length) continue;
      // A closing sentence or two between the last step and the end is still the method.
      if (waiting.length <= 2 && waiting.every(({ text: line }) => unstopped || /[.!]$/.test(line) || (advert && heads(line)))) accept();
      at = resume(end);
      continue;
    }
    if (steps.length && SIGN_OFF.test(text)) break;
    // Two amounts in a row after the cooking has begun are the next recipe's ingredients, under its title.
    const below = pieces[at + 1]?.text ?? '';
    if (steps.length && !wholePage && [text, below].every(line => isQuantity(line) && !/[.!]$/.test(line)) && (isStrongQuantity(text) || isStrongQuantity(below))) {
      if (steps.length > 1 && steps.at(-1).places[0] === at - 1 && pieces[at - 1].gap && !/[.!]$/.test(steps.at(-1).text)) steps.pop();
      break;
    }
    if (isFurniture(text) || isCredit(text) || isStamp(text) || LINK_LINE.test(text)) continue;
    if (labelOf(text) && fitsLabel(labelOf(text), pieces[at + 1]?.text ?? '')) { at += 1; continue; }
    const mark = stepNumber(text, expected);
    if (servingFacts(text) && !mark && !isInstruction(text)) continue;
    if (mark) {
      const restarts = mark.number === 1 && (fresh || waiting.length === 1 || !wholePage);
      if (mark.number === expected || restarts || (!wholePage && mark.rest)) {
        // Whatever its words, the one short line above a "1." is the heading of what it starts.
        if (restarts && waiting.length === 1 && (numbered || headed) && headingLike(waiting[0].text)) steps.push(waiting.pop());
        accept();
        numbered = true;
        fresh = false;
        expected = mark.number + 1;
        steps.push({ places: [at], text: mark.rest });
        hole ||= awaiting;
        awaiting = !mark.rest;
        continue;
      }
      if (numbered) { at = resume('numbers'); continue; }
    }
    const last = steps.at(-1);
    if (last?.places.at(-1) === at - 1 && !awaiting && !pieces[at].gap && !MARK.test(text) && (continues(last.text, text) || (numbered && /[^.!?:)]$/.test(last.text) && /^\p{Ll}/u.test(text)))) {
      last.text += ` ${text}`;
      last.places.push(at);
      continue;
    }
    const step = { places: [at], text: stripMark(text) };
    if (awaiting) { steps.push(step); awaiting = false; continue; }
    // An unmarked advert between numbered steps: a headline that names nothing in the recipe.
    if (!wholePage && numbered && inTitleCase(text) && !/[.!:)]$/.test(text) && !heads(text) && !sharesWord(text, known) && pieces.slice(at + 1, at + 4).some(piece => stepNumber(piece.text, expected)?.number === expected)) continue;
    if (!wholePage) { if (headed || follows || steps.length || isStep(text)) steps.push(step); continue; }
    if (steps.length && (isDate(text) || isByline(text) || /\bsays:?$/i.test(text))) { at = resume('replies'); continue; }
    // "We like to add the beans now." belongs to the method only when more method follows at once.
    // "Our Editors Recommend" is a headline and not a person talking.
    const headline = wordsOf(text).length > 2 && !/[.!?]$/.test(text) && inTitleCase(text);
    if (steps.length && FIRST_PERSON.test(text) && !headline && (waiting.length || !/\.$/.test(text) || !pieces[at + 1] || !isStep(pieces[at + 1].text))) { at = resume('remark'); continue; }
    if (isStep(text)) {
      if (numbered && waiting.length && !pieces.slice(at, at + 8).some(piece => stepNumber(piece.text, expected)?.number === expected)) { at = resume('notes'); continue; }
      accept();
      steps.push(step);
      continue;
    }
    if (isCaption(text, pieces[at + 1]?.text)) continue;
    if (waiting.push(step) > (numbered ? 10 : 6)) at = resume('clutter');
  }
  return { steps, number: numbered ? expected - 1 : 0, unstopped, isPart, hole: hole || awaiting };
}

/**
 * The next part with ingredients of its own after `from`: "For the whipped feta", "Ingredients", ...
 * A title or servings of its own make it another recipe, and so does standing among replies or links.
 */
function nextPart(pieces, from, wholePage) {
  for (let at = from; at < pieces.length; at += 1) {
    const { text } = pieces[at];
    const heading = headingOf(text);
    if (heading?.kind === 'ingredients' || opensPart(pieces, at)) {
      const named = heading?.named || isPartName(text);
      const above = pieces.slice(from, at).findLast(piece => !isAside(piece.text))?.text;
      return named && !(above && couldBeTitle(above) && inTitleCase(above)) ? at : null;
    }
    if (['replies', 'others'].includes(endOf(text, wholePage)) || isDate(text) || isByline(text) || servingFacts(text)) return null;
  }
  return null;
}

/** Every part of the chosen recipe, each with its `picked` ingredients, `steps` and last step `number`. */
function readParts(pieces, recipe, wholePage) {
  const stepsOf = (picked, from, headed) => readSteps(pieces, from, { wholePage, headed, parts: partsOf(pieces, picked), known: wordsIn(picked.map(index => pieces[index].text).join(' ')) });
  // "Method" is only a heading; "Method for the sauce" is also the name of what follows, so it is kept.
  const below = heading => headingOf(pieces[heading].text).named ? heading : heading + 1;
  const first = { picked: recipe.picked, ...stepsOf(recipe.picked, recipe.method === null ? recipe.end : below(recipe.method), recipe.method !== null) };
  // Some pages print the method above the ingredients.
  if (!first.steps.length && recipe.earlier != null) return [{ ...first, ...stepsOf(recipe.picked, below(recipe.earlier), true) }];
  const sections = [first];
  for (;;) {
    const { picked, steps } = sections.at(-1);
    const start = picked.length ? nextPart(pieces, (steps.at(-1)?.places ?? picked).at(-1) + 1, wholePage) : null;
    if (start === null) break;
    let end = start + 1;
    if (isPartName(pieces[start].text)) while (headingOf(pieces[end].text)?.kind !== 'ingredients') end += 1;
    const from = end + (end > start + 1 || isPartName(pieces[start].text) ? 1 : 0);
    let to = from;
    while (to < pieces.length && to < from + 400 && !headingOf(pieces[to].text) && !opensPart(pieces, to)) to += 1;
    const bounded = headingOf(pieces[to]?.text ?? '')?.kind === 'method' && leadsToSteps(pieces, to, wholePage);
    const list = readIngredients(pieces, from, to, { wholePage, bounded });
    if (!list.picked.some(index => isIngredientLike(pieces[index].text))) break;
    const chosen = [start, ...list.picked];
    sections.push({ picked: chosen, ...stepsOf(chosen, bounded ? below(to) : list.end, bounded) });
  }
  if (sections.length > 1) {
    // Each part's name heads its steps as well as its ingredients, unless the steps already open with a heading.
    for (const section of sections) {
      const name = pieces[section.picked[0]].text;
      if (section.steps.length && isPartName(name) && !isPartName(section.steps[0].text)) section.steps.unshift({ places: [section.picked[0]], text: name });
    }
  }
  return sections;
}

/** "Did you make this?" can stand between two steps. Readers rarely write one instruction, let alone two, right under "Comments". */
function stepsBelow(pieces, at, number, method) {
  const isPrompt = /^(?:(?:did|have|if) you|leave|rate|review|how (?:was|did)|tried)\b/.test(plain(pieces[at].text));
  const textAfter = index => pieces[index + 1]?.text ?? '';
  const below = [];
  for (let next = at + 1; next < Math.min(pieces.length, at + 7); next += 1) {
    const { text } = pieces[next];
    if (isPrompt && (opensPart(pieces, next) || headingOf(text)?.named)) return true;
    if (/\b(?:comments?|reviews?|repl(?:y|ies)|says)\b/i.test(text) || isDate(text)) break;
    const mark = number ? stepNumber(text, number + 1) : null;
    if (!isAside(text)) below.push(number ? isPrompt && [1, number + 1].includes(mark?.number) && isStep(mark.rest || textAfter(next)) : (isInstruction(text) || (method.unstopped && isStep(text))) && readsAs(text, method) === 'step');
  }
  return below.slice(0, 3).some((isMore, index) => isMore && (isPrompt || below[index + 1]));
}

/** Whether lines that were not used look like more of this recipe, as far as its notes, replies or links. */
function mayHoldMore(pieces, used, sections, recipe, wholePage) {
  const known = wordsIn(sections.flatMap(({ picked }) => picked.map(index => pieces[index].text)).join(' '));
  const kept = new Set([...used].map(index => comparable(pieces[index].text)));
  const isNew = text => !kept.has(comparable(text));
  if (!known.size && pieces.some(({ text }, at) => headingOf(text)?.kind === 'ingredients' && pieces.slice(at + 1, at + 7).some(piece => isIngredientLike(piece.text)))) return true;
  const { number, unstopped, steps, isPart } = sections.at(-1);
  if (sections.some(({ hole }) => hole)) return true;
  const method = { known, ...wayOf(pieces, steps) };
  const isOver = Boolean(number) || method.finished;
  const firstStep = recipe.method ?? sections[0].steps[0]?.places[0] ?? recipe.end;
  const last = [...used].reduce((most, index) => Math.max(most, index), 0);
  // Without both headings the list is only the longest run of amounts, and a shorter one may be its beginning or its end.
  if ((recipe.headless || recipe.method === null) && pieces.slice(0, Math.max(firstStep, last)).some((piece, at) => !used.has(at) && isMissedIngredient(pieces, at) && (isStrongQuantity(piece.text) || (recipe.headless && at > recipe.start - 8 && at < recipe.start)))) return true;
  const isLabel = headingLike(steps.at(-1)?.text ?? '') && !unstopped && !/[.!?]$/.test(steps.at(-1)?.text ?? '.'); // "Step 3: Bake", its words elsewhere
  let end = null;
  let passed = 0;
  let box = -1; // where the heading of the notes, tools or links stands that the line is under
  const cooked = wordsIn(sections.flatMap(section => section.steps.map(step => step.text)).join(' '));
  const headsPart = text => isPart(text) || (headingLike(text) && !endsRecipe(text, true) && !headingOf(text) && !/[.!?]$/.test(text));
  const standsUnderPart = (at, end) => {
    let strictly = false;
    for (let above = at - 1; above > at - 6 && above >= 0; above -= 1) {
      if ((strictly ? isPart : headsPart)(pieces[above].text)) return true;
      strictly ||= end === 'others' || endsRecipe(pieces[above].text, true); // a title among links is a link
    }
    return false;
  };
  let restarted = false; // a "1." after the last step belongs to another list
  for (let at = recipe.start; at < pieces.length; at += 1) {
    const { text } = pieces[at];
    if (used.has(at) || at === recipe.method) { end = null; box = -1; passed = 0; continue; }
    if (isAside(text)) { if (at > last && isOver && !isStamp(text) && (isDate(text) || isByline(text))) return false; continue; }
    if (isLinkInPassing(text)) continue;
    end = endOf(text, true) ?? (isPromotion(text) ? 'advert' : /^(?:[\w']+ )?tip$/.test(plain(text)) ? 'notes' : end);
    if (endOf(text, true) || isPromotion(text)) box = at;
    if (at > last && (end === 'replies' || /\bsays:?$/i.test(text))) return !method.finished && end === 'replies' && stepsBelow(pieces, at, number, { unstopped, ...method });
    if (end === 'replies' && at > firstStep) continue;
    const next = pieces.slice(at + 1, at + 5).map(piece => piece.text).filter(line => !isAside(line));
    const heading = end === 'others' && !headingOf(text)?.named && partNameAbove(pieces, at) === null ? null : headingOf(text);
    if (at > last && heading?.kind === 'ingredients' && next.some(line => isQuantity(line) && isNew(line))) return true;
    if (at > last && heading && next.map(line => stepNumber(line, 1)?.rest || line).some(line => isInstruction(line) && isNew(line))) return true;
    const mark = at > last && number ? stepNumber(text, number + 1) : null;
    if (mark?.number === 1 && standsUnderPart(at, end) && readsAs(mark.rest || next[0] || '', { known, marked: true }) === 'step') return true;
    if (mark?.number === 1) restarted = true;
    if (mark && !restarted && mark.number > number && (STEP_LABEL.test(text) || (end !== 'notes' && isStep(mark.rest || next[0] || '')))) return true;
    if (!isNew(text)) continue;
    if (at < firstStep && box >= 0 && box !== at && mayBeIngredient(pieces, at, box, cooked)) return true;
    // Under "Serving suggestions", "Serve with rice" is one.
    if (box >= 0 && /^serving/.test(plain(pieces[box].text)) && /^serve\b/i.test(text)) continue;
    if ((!number || at < last || isLabel) && at > firstStep && (unstopped || /[.!)]$/.test(text))) {
      const kind = readsAs(text, method);
      if (kind === 'step' || ((at < last || !method.finishing) && !endOf(text, true) && (kind === 'vague' || (kind === 'tip' && FINISHING.test(text))))) return true;
      if (kind === 'advice') continue;
    }
    if (end === 'notes' || (passed += 1) > 15) continue;
    if (at > firstStep && isInstruction(text) && (sharesWord(text, known) || /\d ?(?:min|hour|hr|°|degrees)/i.test(text))) return true;
    if ((at < firstStep || (at > last && !end)) && isStrongQuantity(text) && !isInstruction(text)) return true;
  }
  return false;
}

const SHORT_STEP = /^(?:add|bake|beat|blend|boil|broil|brush|chill|cool|cover|drain|drizzle|dust|enjoy|flip|fold|fry|garnish|glaze|grill|heat|knead|mix|peel|pour|press|reduce|remove|repeat|rest|rinse|roast|roll|saut[eé]|sear|season|serve|simmer|slice|sprinkle|steam|stir|strain|taste|top|toss|turn|whisk)\b/i;
const PAST_LINKS = 12; // lines after "Related" in which the method may still go on
/**
 * The left-out lines a cook must see, because a missed step among them would spoil the dish. By rule and not
 * by guess: every line from the first step to where the recipe ends is in a step or here, unless it is a
 * heading, a figure, page furniture or the title of something else. The recipe ends at its last step once
 * the dish was served, and otherwise at the nutrition figures, the replies or a few links further on.
 */
function doubtfulLines(pieces, used, sections, unsure) {
  const places = sections.flatMap(({ steps }) => steps.flatMap(step => step.places));
  const [firstStep, lastStep] = [Math.min(...places), Math.max(...places)];
  const lastIngredient = Math.max(-1, ...sections.flatMap(({ picked }) => picked).filter(index => index < firstStep));
  const open = unsure || !wayOf(pieces, sections.at(-1).steps).finished;
  // "Lemon Orzo Bake" is the title of something else; "Combine wet and dry" and "Drain" are not.
  const isTitle = text => {
    const rest = /[.!?)]$/.test(text) || isInstruction(text) ? [] : wordsOf(text).slice(1).filter(word => !/^(?:a|an|and|by|for|from|in|of|on|or|the|to|with|&)$/i.test(word));
    return rest.length > 0 && rest.every(word => /^\P{L}*\p{Lu}/u.test(word));
  };
  const unmarked = text => text.replace(/^(?:step )?\P{L}+/iu, '');
  const saysSomething = text => /\p{L}{3}/u.test(text) && !isTitle(unmarked(text));
  const keptLines = [...used].map(index => comparable(pieces[index].text)).join('\n');
  const seen = new Set();
  const found = [];
  let left = Infinity;
  for (let at = unsure ? lastIngredient + 1 : firstStep; at < pieces.length && left > 0; at += 1) {
    const { text } = pieces[at];
    if (at > lastStep) {
      const end = endOf(text, true);
      if (!open || end === 'replies' || /^(?:nutrition|per serving|amount per)/.test(plain(text))) break;
      if (end === 'others' || (left < PAST_LINKS && isInstruction(text))) left = PAST_LINKS;
      left -= 1;
    }
    if (used.has(at) || seen.has(text) || isAside(text) || isPromotion(text) || isLinkInPassing(text) || headingOf(text) || endOf(text, true) || isCaption(text, pieces[at + 1]?.text)) continue;
    seen.add(text);
    if (!saysSomething(text) && !(unsure && at < firstStep)) continue;
    // Past the last step stand tags and menus too, so a bare word or two there is not worth showing.
    if (at > lastStep && ((wordsOf(text).length < 3 && !/[.!]$/.test(text) && !SHORT_STEP.test(unmarked(text))) || (!unsure && factsOf(text)))) continue;
    // "1 cup sugar," beside a step repeats "1 cup sugar, packed" from the list.
    if (wordsOf(text).length < 4 || !keptLines.includes(comparable(text))) found.push(text);
  }
  return found;
}

// ---- the title

const MENU_WORDS = /^(?:home|shows|chefs|episodes|restaurants|sweepstakes|recipes?|all recipes|menu|search|dinner|lunch|breakfast|desserts?|sides?|drinks?|baking|cooking|about|contact|shop|blog|videos?|ingredients|cuisines?|holidays?|occasions?|meal type|how[- ]to.*|techniques?|equipment|news|features|food|main menu|navigation|toggle.*|skip.*|sponsored.*|recipe (?:index|box|finder)|my .*|account|cookbooks?|magazine|subscriptions?|quick (?:and|&) easy|vegetarian|vegan|healthy|start here|welcome|in this (?:article|recipe|post).*|table of contents|overview|recipe card|the recipe|gift guides?|podcasts?|prep(?:aration)? (?:and|&) cook(?:ing)? time|books|life|culture|travel|sport|opinion)$/;
const titleKey = text => comparable(text.replace(/^[#*_ ]+/, '')).replace(/ recipe$/, '');
const SHORT_FOODS = new Set('cod egg fig ham jam nut oat pea rum rye tea yam'.split(' '));
/** "Potatoes", "sausages" and "cherries" as their singulars, or near enough for two mentions to match. */
const singular = part => part.replace(/ies?$/, 'y').replace(/(?<=[ox]|[cs]h|ss|zz)es$/, '').replace(/(?<=[^s])s$/, '');
const wordsIn = text => new Set(titleKey(text).split(' ').filter(part => (part.length >= 4 || SHORT_FOODS.has(part)) && part !== 'recipe' && part !== 'with').map(part => singular(part)));

const LETTER_LINE = /^(?:hi|hello|hey|dear|thanks|thank you|fwd|fw|re|from|to|sent|subject|date|cc)\b(?:[ :,]|$)|^(?:show|episode|series|season|level|difficulty|skill level|author|source|chef) ?:/i;

function couldBeTitle(text) {
  if (!short(text, 110) || !/\p{L}{2}/u.test(text) || wordsOf(text).length > 16 || /[.,;:]$/.test(text) || /[>»|›]/.test(text)) return false;
  return !MENU_WORDS.test(plain(text)) && !INVITATION.test(plain(text)) && !headingOf(text) && !factsOf(text) && !labelOf(text) && !isAside(text) && !isRating(text) && !isTime(text)
    && !endsRecipe(text, true) && !isPromotion(text) && !isStrongQuantity(text) && !webAddress(text) && !MARK.test(text) && !LETTER_LINE.test(text);
}

/** Lines that read like a title and are something else because of what stands beside them. */
function isTaken(pieces, at) {
  const above = labelOf(pieces[at - 1]?.text ?? '');
  // "Yield:", "1 9x5-inch loaf"; and a photo's caption above its credit, which is a sentence and not a headline.
  return Boolean(above && fitsLabel(above, pieces[at].text)) || (isCredit(pieces[at + 1]?.text ?? '') && !inTitleCase(pieces[at].text));
}

const SITE_NAME = /&|\b(?:kitchens?|cooks|eats|table|pantry|notebook|blog|recipes|magazine|journal|weekly|daily|bakes|foods|cookbook|diar(?:y|ies)|gazette|times|foodie|cookery|larder)\b/i;
/** Names the page gives itself: in its copyright line, photo credits and invitations to follow it. */
function siteNames(pieces) {
  const own = /^(?:©|\(c\)|copyright|about |follow |more from |welcome to |join |subscribe to )|\bnewsletter\b/i;
  return pieces.filter(({ text }) => short(text, 160) && (own.test(text) || SLASH_CREDIT.test(text))).slice(0, 20).map(({ text }) => ` ${comparable(SLASH_CREDIT.test(text) ? text.split('/')[0] : text)} `).join('|');
}

/** The title-like lines above `anchor`, nearest first, passing over at most two sentences of description. */
function titleAbove(pieces, anchor, reach, isSite = () => false) {
  let prose = 0;
  let description = null;
  for (let at = anchor - 1; at >= Math.max(0, anchor - reach); at -= 1) {
    const { text } = pieces[at];
    if (isTaken(pieces, at) || isSite(at)) continue;
    if (couldBeTitle(text)) {
      // "Classic Potato Gratin" over "Gratin of potatoes in cream": the headline is the one in capitals,
      // unless it ends a trail of menus: "Soups", "Tomato Soups", "Roasted tomato soup".
      const [over, trail] = [pieces[at - 1]?.text ?? '', pieces[at - 2]?.text ?? ''];
      if (!inTitleCase(text) && couldBeTitle(over) && inTitleCase(over) && wordsOf(over).length > 2 && !couldBeTitle(trail) && !MENU_WORDS.test(plain(trail)) && titleKey(over) !== titleKey(text) && sharesWord(text, wordsIn(over))) return at - 1;
      if (wordsOf(text).length < 8 || inTitleCase(text) || description !== null) return at;
      description = at;
    } else if (isProse(text) && !isAside(text) && (prose += 1) > 2) break;
  }
  return description;
}

/**
 * The piece that is the title, or null when the paste does not make it certain.
 * On a whole page it must stand above the story, and two things must agree:
 * its place (a byline, date or rating under it; the top of the paste; just above
 * the servings and times), being repeated, or naming something in the recipe.
 */
function findTitle(pieces, start, wholePage, { ingredients, steps }) {
  const mentioned = wordsIn(`${ingredients} ${steps}`);
  const foods = wordsIn(ingredients);
  const sites = siteNames(pieces);
  const times = new Map();
  pieces.slice(0, start).forEach(({ text }) => { if (short(text, 110)) times.set(titleKey(text), (times.get(titleKey(text)) ?? 0) + 1); });
  const isRepeated = text => times.get(titleKey(text)) > 1;
  const beside = (at, step) => {
    let next = at + step;
    while (next >= 0 && next < start && Math.abs(next - at) < 4 && (isAside(pieces[next].text) && !isByline(pieces[next].text) || MENU_WORDS.test(plain(pieces[next].text)) || pieces[next].text === pieces[at].text)) next += step;
    return next < start ? next : -1;
  };
  const textAt = at => pieces[at]?.text ?? '';
  const namesDish = text => couldBeTitle(text) && sharesWord(text, foods) && wordsOf(text).length <= 10 && (inTitleCase(text) || !/^(?:an?|the|our|my|this|these)\b/i.test(text));
  /** The name of the site above the dish, or of the cook below it: a line that uses no food of the recipe, beside one that does. */
  const isNameBesideDish = at => {
    const { text } = pieces[at];
    if (sharesWord(text, foods) && !(text.includes('&') && wordsOf(text).length === 3)) return false; // "Oat & Honey" is a name all the same
    const [above, below] = [textAt(beside(at, -1)), textAt(beside(at, 1))];
    if (/^\p{Lu}[\p{L}'’.-]+(?: \p{Lu}[\p{L}'’.-]*){1,2}$/u.test(text) && wordsOf(above).length > 2 && namesDish(above)) return true;
    if (!namesDish(below)) return false;
    const under = textAt(beside(at, 1) + 1);
    if (isRepeated(below) || isByline(under) || isDate(under)) return true;
    return !isRepeated(text) && (inTitleCase(below) || SITE_NAME.test(text) && Boolean(factsOf(under) || labelOf(under) || headingOf(under)));
  };
  const isSite = at => {
    const { text } = pieces[at];
    return couldBeTitle(text) && (sites.includes(` ${comparable(text)} `) || isNameBesideDish(at));
  };
  if (!wholePage) {
    let top = 0;
    while (top < start && (isSite(top) || isAside(pieces[top].text) || MENU_WORDS.test(plain(pieces[top].text)))) top += 1;
    if (start > top && couldBeTitle(pieces[top].text) && !isTaken(pieces, top) && !isProse(pieces[top].text)) return top;
    const near = titleAbove(pieces, start, 3, isSite);
    return near !== null && inTitleCase(pieces[near].text) && !isProse(pieces[near].text) ? near : null;
  }
  const storyAt = pieces.findIndex(({ text }, at) => at >= start || (wordsOf(text).length > 25 && at > 3) || /^(?:in this (?:recipe|article|post|guide|story)|table of contents|contents)\b/.test(plain(text)));
  const underlined = new Map();
  pieces.slice(0, start).forEach(({ text }, at) => {
    const isBareDate = isDate(text) && !/^(?:last |first )?(?:updated|published|posted|modified)/i.test(text);
    if (at === 0 || !(isByline(text) || isDate(text) || (isRating(text) && !/^[\d,.()]+$/.test(text)) || /^jump to (?:the )?recipe\b/.test(plain(text)))) return;
    const above = titleAbove(pieces, at, 5, isSite);
    if (above === null) return;
    const mark = (index, weight) => underlined.set(index, Math.max(underlined.get(index) ?? 0, weight));
    mark(above, isBareDate ? 1 : 2);
    // The nearest line may be a description, with the headline over it.
    const over = pieces[above - 1]?.text ?? '';
    if (!inTitleCase(pieces[above].text) && couldBeTitle(over) && inTitleCase(over) && titleKey(over) !== titleKey(pieces[above].text)) mark(above - 1, isBareDate ? 0.9 : 1.9);
  });
  const facts = pieces.findIndex(({ text }, at) => at > 0 && at <= start && (at === start || servingFacts(text) || labelOf(text)));
  const card = titleAbove(pieces, facts > 0 ? facts : start, 6, isSite);
  const seen = new Map();
  pieces.slice(0, start).forEach(({ text }, at) => {
    if (!couldBeTitle(text) || isTaken(pieces, at) || isSite(at)) return;
    const key = titleKey(text);
    if (!seen.has(key)) seen.set(key, []);
    seen.get(key).push(at);
  });
  // Below the story, a recipe's own title counts when a headline above the story names the same dish.
  const dish = card === null ? new Set() : wordsIn(pieces[card].text);
  const named = dish.size > 1 && [...seen.values()].some(([first]) => first < storyAt && first !== card && [...dish].filter(part => wordsIn(pieces[first].text).has(part)).length > dish.size * 0.6);
  const overFacts = card !== null && facts < start && card === facts - 1;
  let best = null;
  for (const [key, places] of seen) {
    const marked = places.find(at => underlined.has(at));
    if (places[0] >= storyAt && marked === undefined && !((named || overFacts) && places.includes(card))) continue;
    // A name that is only at the top, or only repeated, may as well be the site's.
    if (marked === undefined && !places.includes(card) && !sharesWord(key, mentioned)) continue;
    const score = (underlined.get(marked) ?? 0) + (places.includes(card) ? (named || overFacts ? 2 : 1) : 0) + (places[0] === 0 ? 1 : 0)
      + (places.length > 1 && key.includes(' ') ? 1 : 0) + (sharesWord(key, mentioned) ? 1 : 0);
    if (score >= (places[0] >= storyAt ? 3 : 2) && score > (best?.score ?? 0)) best = { score, at: marked ?? places[0] };
  }
  return best?.at ?? null;
}

/** An address on a line of its own, when the paste names only one. */
function findSource(pieces) {
  const found = pieces.map(({ text }, index) => ({ index, address: /^(?:(?:source|from|link|url|recipe) ?:? ?)?(https?:\/\/\S+)$/i.exec(text)?.[1] })).filter(({ address }) => address && webAddress(address));
  return found.length === 1 ? found[0] : null;
}

/** Joins "2 cups" and "flour" when the page put each amount on its own line. */
function joinAmounts(pieces, picked) {
  const alone = new Set(picked.filter((index, at) => picked[at + 1] === index + 1 && isLoneAmount(pieces, index)));
  const lines = [];
  picked.forEach((index, at) => {
    const text = stripMark(pieces[index].text);
    const wraps = picked[at - 1] === index - 1 && !pieces[index].gap && !MARK.test(pieces[index].text) && !isQuantity(text) && continues(lines.at(-1) ?? '', text);
    if (wraps || (alone.size >= 2 && alone.has(picked[at - 1]))) lines[lines.length - 1] += ` ${text}`; else lines.push(text);
  });
  return lines;
}

function withoutLineNumbers(lines) {
  const marks = lines.map(line => /^(\d{1,2})[.)] ?(?=\S)/.exec(line)).filter(Boolean);
  return marks.length > 1 && marks.every((mark, index) => Number(mark[1]) === index + 1) ? lines.map(line => line.replace(/^\d{1,2}[.)] ?(?=\S)/, '')) : lines;
}

/** Puts back together the pieces of a line that was left out whole. */
function leftOutLines(pieces, used) {
  const usedLines = new Set([...used].map(index => pieces[index].line));
  const lines = [];
  let previous = -1;
  pieces.forEach((piece, index) => {
    if (used.has(index)) return;
    if (usedLines.has(piece.line)) lines.push(piece.text);
    else if (piece.line !== previous) lines.push(piece.whole);
    previous = piece.line;
  });
  return lines;
}

/**
 * Reads copied text: a typed recipe, or everything on a recipe page.
 * @param {unknown} text
 * @returns {Draft}
 */
export function readRecipeText(text) {
  const draft = emptyDraft();
  const pieces = piecesOf(String(text ?? ''));
  const wholePage = pieces.length > 90 || pieces.some(({ text: line }) => isFurniture(line) || (headingLike(line) && /^(?:(?:\d+ )?(?:comments|reviews)|leave a (?:reply|comment)|related(?: .*)?|you (?:may|might) also .*|more .* recipes|more from .*|(?:what to )?read next|keep reading)$/.test(plain(line))) || isPromotion(line) || isLinkInPassing(line) || /^(?:categories|filed under|posted in|recipe courtesy of|nutrition facts)\b|^\([\d,.]+k?\)$/i.test(line));
  const used = new Set();
  const source = findSource(pieces);
  if (source) {
    draft.source = source.address;
    if (source.address === pieces[source.index].text) used.add(source.index);
  }
  const recipe = chooseRecipe(pieces, wholePage);
  if (recipe) {
    const sections = readParts(pieces, recipe, wholePage);
    const ingredients = sections.flatMap(({ picked }) => picked).filter(index => !source || index !== source.index);
    const steps = sections.flatMap(section => section.steps);
    draft.ingredients = withoutLineNumbers(joinAmounts(pieces, ingredients)).join('\n');
    draft.steps = steps.map(step => step.text).filter(Boolean).join('\n');
    [...ingredients, ...steps.flatMap(step => step.places)].forEach(index => used.add(index));
    draft.unsure = used.size > 0 && Boolean(draft.ingredients || draft.steps) && mayHoldMore(pieces, used, sections, recipe, wholePage);
    if (steps.length) draft.doubts = doubtfulLines(pieces, used, sections, draft.unsure);

    const title = findTitle(pieces, Math.min(recipe.start, ingredients[0] ?? recipe.start), wholePage, draft);
    if (title !== null && !used.has(title)) {
      const written = pieces[title].text.replace(/^#+ */, '').replace(/^(\*\*|__)(.+)\1$/, '$2');
      draft.title = written.replace(/^(?:recipe|title|name) ?: ?(?=\S)/i, '');
      if (draft.title === written) used.add(title);
    }
    const stepsStart = recipe.method ?? recipe.end;
    const serving = facts => facts.filter(({ kind }) => kind !== 'cook' && kind !== 'other');
    const near = collectFacts(pieces, wholePage ? Math.max(0, recipe.start - 25) : 0, stepsStart);
    const wider = wholePage ? collectFacts(pieces, 0, stepsStart) : [...near, ...serving(collectFacts(pieces, stepsStart, pieces.length))];
    draft.yield = yieldFrom(near) || (near.some(({ kind }) => kind === 'serves') ? '' : yieldFrom(wider));
    draft.totalMinutes = minutesFrom(near.some(({ kind }) => kind !== 'serves' && kind !== 'makes') ? near : wider);
    if (draft.yield.length > MAX_YIELD) draft.yield = '';
  }
  draft.leftOut = leftOutLines(pieces, used);
  return draft;
}
