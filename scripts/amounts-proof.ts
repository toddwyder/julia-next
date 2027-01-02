// What a change to the amounts code does to what the household reads (JUL-548).
//
//   pnpm -s amounts-proof [--against <checkout>] [--lines <file>]
//
// Every recipe of the newest backup on this server goes as stored through `--against` (the main checkout
// unless named) and this one, and what their own functions return is compared: the page's rows, the
// "Ingredients as written" panel (cook mode's own-size one is the same call), cook mode's steps and
// where each amount stands, the checklist and the shopping list with every recipe on it, at half, own,
// double and triple, as written, US and Metric. Other serving counts, the order of rows and an amount
// already on the list are not compared. The invented lines of amounts-proof-examples.json, answered by
// hand, are then read here with the hand-written rows of amounts-proof-rows.json. It prints counts and
// failing example ids only; `--lines` also writes the differing lines to a new owner-only file outside
// any git work tree. Exit 0: nothing differs and every example holds. 1: something differs or could not
// be read, examples fail, or both, as the last line says. 2: could not run.
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { availableParallelism, homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';

import { HOUSEHOLD } from '../lib/site.ts';
import { BACKUP_FOLDER, newestBackup } from './backup-format.ts';

const CHECKOUT = join(import.meta.dirname, '..');
const AT_ONCE = Math.max(1, Math.min(3, availableParallelism() - 1));
const SIZES = [0.5, 1, 2, 3];
const UNITS = ['written', 'us', 'metric'] as const;
type Units = typeof UNITS[number];
const PLACES = ['page', 'written', 'cook', 'checklist', 'list'] as const;
type Place = typeof PLACES[number];

type Row = { quantity: number | null; unit: string | null; name: string; notes: string | null };
type Stored = { id: string; [field: string]: unknown };
/** One thing a screen shows: `exact` is what the functions returned, `by` what each saved line gave a combined row. */
type Shown = { key: string; exact: string; said: string; lines: string[]; by?: Record<string, string> };
type Example = { id: string; lines: string[]; times: number; system: Units; page?: string | null; list?: string | null; total?: string | null; accept?: string[]; sure?: boolean };

class Refused extends Error {}

async function load(root: string) {
  const from = (path: string) => import(join(root, 'lib', path));
  const modules = ['recipe-display.js', 'scaled-recipe.ts', 'scale.ts', 'word-amount.ts', 'shopping/from-recipe.ts', 'shopping/list.ts', 'shopping/memory.ts',
    'recipe-reading/shape.js', 'recipe-reading/whole-amounts.ts', 'recipe-reading/kept-amounts.ts', 'recipe-reading/kept-units.ts'];
  return Object.assign({}, ...await Promise.all(modules.map(from))) as Record<string, any>;
}
type Code = Awaited<ReturnType<typeof load>>;

const system = (units: Units) => (units === 'us' ? 'imperial' : units);
const joined = (...parts: (string | null | undefined)[]) => parts.filter(Boolean).join(' ');
const shown = (key: string, value: unknown, said: string, lines: string[], by?: Record<string, string>): Shown => ({ key, exact: JSON.stringify(value), said, lines, by });

const decode = (code: Code, stored: Stored) => code.fromStoredRecipe({ ...stored, title: stored.title ?? '', ingredients: stored.ingredients ?? '', steps: stored.steps ?? '' }).content;

/** Lines the recipe page shows as text. */
const textLines = (code: Code, id: string, text: string, times: number): Shown[] => text.split('\n')
  .flatMap((line, at) => line.trim() ? [shown(`${at}`, { line, season: code.seasonNote(line, times) }, line, [`${id}:${at}`])] : []);

function page(code: Code, id: string, content: any, times: number, units: Units): Shown[] {
  if (!content.reading) return textLines(code, id, code.scaledLines(content.ingredients, times, system(units), true), times);
  const lineOf = new Map<string, number>(content.reading.ingredients.map((row: any) => [row.id, row.line]));
  return code.scaledReading(content.reading, times, system(units), content.ingredients).ingredients.map((row: any) => {
    const words = row.amount || row.heading ? null : code.wordAmount(row.name, row.notes);
    const amount: string = words?.amount ?? row.amount ?? '';
    const named = /^(?:to|as) /i.test(amount) ? joined(words?.name ?? row.name, amount) : joined(amount, words?.name ?? row.name);
    const said = words ? `${named}${words.rest}` : row.notes && !row.heading ? `${named}, ${row.notes}` : named;
    return shown(row.ingredientId, { ...row, words, season: code.seasonNote(row.name, times) }, said, [`${id}:${lineOf.get(row.ingredientId)}`]);
  });
}

function cook(code: Code, id: string, content: any, times: number, units: Units): Shown[] {
  const lineOf = new Map<string, number>(content.reading?.ingredients.map((row: any) => [row.id, row.line]));
  return code.cookableSteps(content).flatMap((step: any) => {
    const { pieces, rows } = code.scaledCookStep(content, step, times, system(units));
    const placed = pieces.map((piece: any) => piece.amount ? { amount: piece.amount, after: Boolean(piece.after) } : piece.text);
    const seasoned = rows ? null : code.stepSeasonings(content.ingredients, step.instruction, times);
    const used = (rows ?? []).filter((row: any) => pieces.some((piece: any) => piece.amount === row.amount)).map((row: any) => `${id}:${lineOf.get(row.ingredientId)}`);
    return [
      shown(step.id, { placed, seasoned }, '', used),
      ...(rows ?? []).map((row: any, at: number) => shown(`${step.id}:${row.ingredientId}:${at}`,
        { amount: row.amount, name: row.name, notes: row.notes, season: code.seasonNote(row.name, times) },
        row.notes ? `${joined(row.amount, row.name)}, ${row.notes}` : joined(row.amount, row.name), [`${id}:${lineOf.get(row.ingredientId)}`])),
    ];
  });
}

/** A recipe's items as the checklist stamps them, and the saved line each came from. */
function itemsOf(code: Code, id: string, content: any, times: number, units: Units, order: number) {
  const items = code.itemsFromRecipe({ id, title: id, content }, times, system(units));
  // The list leaves out what itemsFromRecipe does: headings and empty names, or blank and "For the sauce:" lines.
  const rows = content.reading && code.scaledReading(content.reading, times, system(units), content.ingredients, false).ingredients;
  const lines: number[] = content.reading
    ? content.reading.ingredients.flatMap((one: any, at: number) => code.isHeading(one) || !rows[at].name.trim() ? [] : [one.line])
    : code.scaledLines(content.ingredients, times, system(units)).split('\n').flatMap((line: string, at: number) => line.trim() && !line.trim().endsWith(':') ? [at] : []);
  return items.map((item: any, at: number) => ({
    // A millisecond apart, so that the list keeps the recipes' order.
    ...item, id: `${id}:${at}`, done: false, createdAt: new Date(order * 1000 + at).toISOString(),
    from: lines.length === items.length ? `${id}:${lines[at]}` : undefined,
  }));
}

/** A combined row, matched by the saved lines that make it up. */
function combined(code: Code, line: any, aisle?: string): Shown {
  const by: Record<string, string> = {};
  for (const item of line.items) by[item.from ?? item.id] = joined(by[item.from ?? item.id], item.amount);
  // Each source amount with its source, so that two recipes trading amounts is seen.
  // By its saved line: an item's own id is its place in the list, which moves when one before it goes.
  const from = new Map(line.items.map((item: any) => [item.id, item.from ?? item.id]));
  const sources = code.sourcesOf(line.items).map(({ id, amount }: any) => ({ id: from.get(id) ?? id, amount })).sort((a: any, b: any) => a.id.localeCompare(b.id));
  const lines = line.items.flatMap((item: any) => item.from ? [item.from] : []);
  return shown(Object.keys(by).sort().join(), { aisle, name: line.name, amount: line.amount, sources }, joined(line.amount, line.name), lines, by);
}

const checklist = (code: Code, items: any[]) => code.combine(items).map((line: any) => combined(code, line));
const list = (code: Code, items: any[]) => code.groupList(items, new Set(), (item: any) => code.placeOf(item, new Map()))
  .aisles.flatMap((aisle: any) => aisle.lines.map((line: any) => combined(code, line, aisle.label)));

const KINDS = ['row gone', 'row appeared', 'lost amount', 'amount changed', 'lost word', 'words changed', 'moved or reshaped'] as const;
type Kind = typeof KINDS[number];

/** Every string and number a function returned, but for the ids. */
const textOf = (value: unknown): string => typeof value === 'object' && value
  ? Object.entries(value).filter(([key]) => !['id', 'ingredientId', 'key', 'icon'].includes(key)).map(([, one]) => textOf(one)).join(' ')
  : typeof value === 'string' || typeof value === 'number' ? `${value}` : '';

/** Whether every one of `some` is in `all`, as often as it is in `some`. */
function within(some: string[], all: string[]) {
  const left = [...all];
  return some.every(one => left.includes(one) && left.splice(left.indexOf(one), 1));
}

/** Every way one row differs: its amounts and its words are judged apart. */
function kindsOf(before: Shown | undefined, after: Shown | undefined): Kind[] {
  if (!after) return ['row gone'];
  if (!before) return ['row appeared'];
  const [was, is] = [before, after].map(one => parts(textOf(JSON.parse(one.exact))));
  const kinds: Kind[] = [];
  if (!within(was.amounts, is.amounts) || !within(is.amounts, was.amounts)) kinds.push(is.amounts.length < was.amounts.length ? 'lost amount' : 'amount changed');
  if (!within(was.words, is.words)) kinds.push('lost word');
  else if (!within(is.words, was.words)) kinds.push('words changed');
  return kinds.length ? kinds : ['moved or reshaped'];
}

/** What differs between the two, matched by key; equal entries under one key cancel first. */
function differences(before: Shown[], after: Shown[]) {
  const keys = new Map<string, [Shown[], Shown[]]>();
  for (const [side, all] of [before, after].entries()) {
    for (const one of all) {
      if (!keys.has(one.key)) keys.set(one.key, [[], []]);
      keys.get(one.key)![side].push(one);
    }
  }
  return [...keys.values()].flatMap(([was, is]) => {
    const left = [...is];
    const gone = was.filter(one => {
      const at = left.findIndex(other => other.exact === one.exact);
      if (at >= 0) left.splice(at, 1);
      return at < 0;
    });
    return Array.from({ length: Math.max(gone.length, left.length) }, (_, at) => {
      const [old, now] = [gone[at], left[at]];
      // Of a combined row, the lines that gave something else; where none did, all of them.
      const own = old?.by && now?.by ? Object.keys(now.by).filter(line => now.by![line] !== old.by![line] && now.lines.includes(line)) : [];
      return { kinds: kindsOf(old, now), before: old?.said || old?.exact, after: now?.said || now?.exact, lines: own.length ? own : [...new Set([...old?.lines ?? [], ...now?.lines ?? []])] };
    });
  });
}

// An answer is about which numbers, units and words are there, not how they are spelled or joined.
const UNIT = /^(?:cup|c|tablespoon|tbsp|tb|teaspoon|tsp|ounce|oz|pound|lb|gram|g|kilogram|kg|kilo|milliliter|millilitre|ml|liter|litre|l|pint|pt|quart|qt|gallon|fluid|fl)$/;
const FILLED = /^(?:heaping|heaped|rounded|level|scant|packed)$/;
const FILLER = /^(?:a|an|about|plus|and|of)$/;
const GLYPHS: Record<string, string> = { '¼': '1/4', '½': '1/2', '¾': '3/4', '⅓': '1/3', '⅔': '2/3', '⅛': '1/8', '⅜': '3/8', '⅝': '5/8', '⅞': '7/8', '⅙': '1/6', '⅚': '5/6', '⅕': '1/5', '⅖': '2/5', '⅗': '3/5', '⅘': '4/5', '⅐': '1/7', '⅑': '1/9', '⅒': '1/10' };
const NUMBERS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
const SPELLINGS = new Map(Object.entries({
  tbsp: ['tbsps', 'tablespoon', 'tablespoons'], tsp: ['tsps', 'teaspoon', 'teaspoons'], cup: ['cups'], oz: ['ounce', 'ounces'], lb: ['lbs', 'pound', 'pounds'],
  g: ['gms', 'gram', 'grams'], kg: ['kgs', 'kilo', 'kilos'], qt: ['qts', 'quart', 'quarts'], l: ['liter', 'liters', 'litre', 'litres'], plus: ['+'],
}).flatMap(([short, long]) => long.map(word => [word, short])));

/** The amounts of a text in their order, each a number and the unit after it, and its other words. */
function parts(text: string): { amounts: string[]; words: string[] } {
  // "3,785" is 3785; "1,5" stays one and a half.
  const tokens = text.replace(/(?<=\d),(?=\d{3}(?!\d))/g, '').replace(/[¼½¾⅓⅔⅛⅜⅝⅞⅙⅚⅕⅖⅗⅘⅐⅑⅒]/g, glyph => ` ${GLYPHS[glyph]} `).toLowerCase()
    .replace(/[–—]|(?<=\d)\s*-\s*(?=\d)/g, ' to ').match(/\d+(?:[.,/]\d+)*|\p{L}+|\+/gu) ?? [];
  const amounts: string[] = [];
  const words: string[] = [];
  for (let at = 0; at < tokens.length; at += 1) {
    const token = NUMBERS.includes(tokens[at]) ? `${NUMBERS.indexOf(tokens[at]) + 1}` : SPELLINGS.get(tokens[at]) ?? tokens[at];
    if (!/^\d/.test(token)) {
      words.push(token);
      continue;
    }
    // "1 1/2" is one number.
    const whole = /^\d+$/.test(token) && /^\d+\/\d+$/.test(tokens[at + 1] ?? '') ? `${token} ${tokens[at += 1]}` : token;
    // "2 heaping cups" and "2 cups, heaping" are both two cups.
    let unitAt = at + 1;
    while (FILLED.test(tokens[unitAt] ?? '')) unitAt += 1;
    const unit = SPELLINGS.get(tokens[unitAt]) ?? tokens[unitAt] ?? '';
    if (!UNIT.test(unit)) {
      amounts.push(whole);
      continue;
    }
    words.push(...tokens.slice(at + 1, unitAt));
    amounts.push(`${whole} ${unit}`);
    at = unitAt;
  }
  return { amounts, words: words.filter(word => word !== 'to').sort() };
}

/**
 * Whether `said` gives the answer, in its words or another accepted one. A wording without a word of
 * the page's note is accepted for the list only.
 */
function gives(said: string, answer: string, accept: string[], onPage: boolean) {
  const [got, wanted] = [parts(said), parts(answer)];
  const others = accept.map(parts).filter(other => !onPage || within(wanted.words.filter(word => !FILLER.test(word)), other.words));
  return [wanted, ...others].some(one => one.amounts.join() === got.amounts.join() && one.words.join() === got.words.join());
}

// A row is keyed by its line, or by the example's id for one a person has since edited.
/** The examples as the screens show them: what each place was to say and what it said. */
function judge(code: Code, example: Example, rows: Record<string, Row>) {
  const recipes = example.lines.map((line, at) => {
    // A row of the example's own was edited after the import, so no import repair touches it.
    const edited = example.lines.length === 1 ? rows[example.id] : undefined;
    const row = edited ?? rows[line];
    let reading = row && { version: 1, ingredients: [{ id: 'i', line: 0, ...row }], steps: [{ line: 0, uses: [{ ingredientId: 'i', share: 1 }] }] };
    if (reading && !edited) reading = code.keptUnits(code.keptWeights(code.wholeAmounts(reading, line), line).reading, line).reading;
    return { id: `${example.id}-${at}`, content: { kind: 'written', ingredients: line, steps: `Add the ${row?.name ?? 'rest'}.`, yield: null, ...(reading ? { reading } : {}) } };
  });
  const { times, system: units } = example;
  const items = recipes.map(({ id, content }, order) => itemsOf(code, id, content, times, units, order));
  const said = (all: Shown[]) => all.map(one => one.said).filter(Boolean).join('; ');
  // The first line is the one the page and its list entry are judged on; the list adds all.
  const [{ id, content }] = recipes;
  const got: Record<string, string> = {
    page: said(page(code, id, content, times, units)), cook: said(cook(code, id, content, times, units)),
    checklist: said(checklist(code, items[0])), list: said(list(code, items.flat())),
  };
  const answers: Record<string, string | null | undefined> = {
    page: example.page, cook: example.page, checklist: example.list, list: example.total ?? (example.lines.length === 1 ? example.list : null),
  };
  return Object.entries(answers).flatMap(([place, answer]) => answer
    ? [{ place, holds: gives(got[place], answer, example.accept ?? [], place === 'page' || place === 'cook'), expected: answer, got: got[place] }] : []);
}

const git = (folder: string, ...args: string[]) => execFileSync('git', ['-C', folder, ...args], { encoding: 'utf8', stdio: 'pipe' }).trim();
const head = (root: string) => git(root, 'rev-parse', '--short', 'HEAD');
const mainCheckout = () => git(CHECKOUT, 'worktree', 'list', '--porcelain').split('\n')[0].replace(/^worktree /, '');

const inWorkTree = (path: string) => spawnSync('git', ['-C', dirname(path), 'rev-parse', '--is-inside-work-tree'], { stdio: 'ignore' }).status === 0;

/** A stored value as Firestore's REST API writes it, such as {"integerValue":"5"}. */
function plain(value: any): unknown {
  if ('mapValue' in value) return Object.fromEntries(Object.entries(value.mapValue.fields ?? {}).map(([key, one]) => [key, plain(one)]));
  if ('arrayValue' in value) return (value.arrayValue.values ?? []).map(plain);
  if ('integerValue' in value) return Number(value.integerValue);
  return 'nullValue' in value ? null : Object.values(value)[0];
}

type View = { times: number; units: Units; against: string; recipes: Stored[] };
type Difference = ReturnType<typeof differences>[number] & { place: Place; view: string };
type Compared = { found: Difference[]; unread: Place[] };

/** One size and one units view of every recipe, through both checkouts, each decoding what is stored. */
async function compare({ times, units, against, recipes }: View): Promise<Compared> {
  const sides = [await load(against), await load(CHECKOUT)];
  const found: Difference[] = [];
  const unread: Place[] = [];
  const items: any[][] = [[], []];
  const both = (place: Place, id: string, read: (code: Code, side: number) => Shown[]) => {
    try {
      const [was, is] = sides.map(read);
      for (const one of differences(was, is)) found.push({ ...one, place, view: `x${times} ${units} | ${id}` });
      return true;
    } catch {
      unread.push(place);
      return false;
    }
  };
  for (const [order, stored] of recipes.entries()) {
    const { id } = stored;
    both('page', id, code => page(code, id, decode(code, stored), times, units));
    // This panel is at the recipe's own size and words whatever the screen is set to.
    if (times === 1 && units === 'written') {
      both('written', id, code => {
        const content = decode(code, stored);
        return content.reading ? textLines(code, id, code.scaledLines(content.ingredients, 1, 'written', true), 1) : [];
      });
    }
    both('cook', id, code => cook(code, id, decode(code, stored), times, units));
    const own: any[][] = [];
    const listed = both('checklist', id, (code, side) => checklist(code, own[side] = itemsOf(code, id, decode(code, stored), times, units, order)));
    // A recipe whose checklist failed on either side feeds neither list: it is counted above.
    if (listed) for (const side of [0, 1]) items[side].push(...own[side]);
  }
  both('list', 'all recipes', (code, side) => list(code, items[side]));
  return { found, unread };
}

// The compared code's own output is taken and dropped, as it may quote a recipe.
const inWorker = (view: View) => new Promise<Compared>((done, failed) => {
  const worker = new Worker(new URL(import.meta.url), { workerData: view, stdout: true, stderr: true });
  worker.once('message', done);
  worker.once('error', failed);
  worker.once('exit', code => failed(new Error(`A view stopped with exit code ${code}`)));
});

async function main(args: string[]): Promise<number> {
  const { values } = parseArgs({ args: args.filter(arg => arg !== '--'), options: { against: { type: 'string' }, lines: { type: 'string' } } });
  const out = values.lines === undefined ? undefined : resolve(values.lines);
  if (out && inWorkTree(out)) throw new Refused('--lines holds household recipes, so it goes outside every git work tree');
  const against = resolve(values.against ?? mainCheckout());
  // As the backup job picks it: the latest capture of the household, whatever the file is called.
  const backup = newestBackup(join(homedir(), ...BACKUP_FOLDER), HOUSEHOLD);
  if (!backup) throw new Refused('There is no backup of the household on this server. Run pnpm -s backup first');
  const recipes = backup.documents.filter(({ path }) => /^recipes\/[^/]+$/.test(path))
    .map(({ path, fields }) => ({ ...plain({ mapValue: { fields } }) as object, id: path.split('/')[1] }));
  const saved = recipes.reduce((sum, recipe: Stored) => sum + String(recipe.ingredients ?? '').split('\n').filter(line => line.trim()).length, 0);
  console.log(`against ${head(against)} (${against}), changed ${head(CHECKOUT)}; backup of ${backup.capturedAt}: ${recipes.length} recipes, ${saved} non-blank lines`);

  const sizes = SIZES.flatMap(times => UNITS.map(units => ({ times, units })));
  const compared: Compared[] = [];
  let next = 0;
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    while (next < sizes.length) {
      const at = next++;
      compared[at] = await inWorker({ ...sizes[at], against, recipes });
    }
  }));
  const found = compared.flatMap(view => view.found);
  const unread = compared.flatMap(view => view.unread);
  const lines = new Set(found.flatMap(one => one.lines));
  console.log(`differences: ${found.length}, on ${lines.size} saved lines; ${found.filter(one => !one.lines.length).length} not tied to a line; ${unread.length} views could not be read`);
  for (const place of PLACES) {
    const here = found.filter(one => one.place === place);
    const counts = [...KINDS.map(kind => [kind, here.filter(one => one.kinds.includes(kind)).length] as const), ['could not be read', unread.filter(one => one === place).length] as const];
    console.log(`  ${place}: ${counts.filter(([, count]) => count).map(([kind, count]) => `${kind} ${count}`).join(', ') || 'none'}`);
  }
  const written = out ? found.map(one => `${one.kinds.join(', ')} | ${one.place} | ${one.view}\n  - ${one.before ?? ''}\n  + ${one.after ?? ''}`) : [];

  const is = await load(CHECKOUT);
  const read = (file: string) => JSON.parse(readFileSync(join(import.meta.dirname, file), 'utf8'));
  const examples: Example[] = read('amounts-proof-examples.json');
  const rows: Record<string, Row> = read('amounts-proof-rows.json');
  // An example whose code throws fails; it does not stop the run.
  const tried = (example: Example) => { try { return judge(is, example, rows); } catch { return [{ place: 'page', holds: false, expected: example.page ?? '', got: 'could not be read' }]; } };
  const failed = examples.map(example => ({ example, wrong: tried(example).filter(one => !one.holds) })).filter(({ wrong }) => wrong.length);
  for (const { example, wrong } of failed) {
    for (const { place, expected, got } of wrong) written.push(`example ${example.id} | ${place} | x${example.times} ${example.system}\n  expected ${expected}\n  got      ${got}`);
  }
  const sure = (all: Example[]) => all.filter(example => example.sure !== false).length;
  const failing = failed.map(({ example }) => example);
  console.log(`examples: ${examples.length - failing.length} of ${examples.length} hold (${sure(examples) - sure(failing)} of the ${sure(examples)} sure ones); ${examples.filter(({ lines }) => lines.some(line => !rows[line])).length} read without a stored row`);
  console.log(`  failing by place: ${['page', 'cook', 'checklist', 'list'].map(place => `${place} ${failed.filter(({ wrong }) => wrong.some(one => one.place === place)).length}`).join(', ')}`);
  if (failing.length) console.log(`  failing: ${failing.map(example => example.id).join(' ')}`);
  if (out) writeFileSync(out, `${written.join('\n')}\n`, { mode: 0o600, flag: 'wx' });

  const differs = found.length + unread.length;
  const why = [differs && 'saved lines differ or could not be read', failing.length && 'examples fail'].filter(Boolean);
  console.log(why.length ? `FAILED: ${why.join(' and ')}` : 'PASSED: nothing differs and every example holds');
  return why.length ? 1 : 0;
}

if (!isMainThread) {
  parentPort!.postMessage(await compare(workerData as View));
} else {
  try {
    process.exitCode = await main(process.argv.slice(2));
  } catch (thrown) {
    // What was thrown may quote a recipe, so only a sentence of this script's own is shown.
    console.error(`COULD NOT RUN: ${thrown instanceof Refused ? thrown.message : 'the code of a checkout or the backup could not be read'}`);
    process.exitCode = 2;
  }
}
