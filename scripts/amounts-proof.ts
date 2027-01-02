// What a change to the amounts code does to what the household reads (JUL-548).
//
//   pnpm -s amounts-proof [--against <checkout>] [--lines <file>]
//
// It reads every recipe in the newest backup on this server, never a database, through the code of
// two checkouts: `--against` (the main checkout unless named) and the one this script is in. Each is
// read at half, own and double servings, as written, in US and in Metric, in four places: the recipe
// page's rows, cook mode, the checklist, and the shopping list with every recipe added. Then it runs
// the hand-worked examples in amounts-proof-examples.json, whose lines are invented, through the same
// four places of this checkout. Their answers were written by hand, by somebody who had not read the
// code, and are not changed to fit it.
//
// amounts-proof-rows.json holds the row an AI reading would give each example line, which the import
// then repairs as it does its own. A row is keyed by its line, or by the example's id where that
// example needs another, such as an amount a person has since edited, which is read as it is.
//
// It prints counts only, as recipe text is the household's. `--lines` also writes the differing
// lines and the failed examples to a new file outside any checkout that only its owner can read.
//
// Exit 0: nothing differs and every example holds. 1: lines differ, examples fail, or both, and the
// last line says which. 2: it could not run.
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { availableParallelism, homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';

import { BACKUP_FOLDER, insideCheckout, parseBackup } from './backup-format.ts';

const CHECKOUT = join(import.meta.dirname, '..');
// The nine views are read side by side, as one after another takes ten minutes.
const AT_ONCE = Math.max(1, Math.min(3, availableParallelism() - 1));
const SIZES = [0.5, 1, 2];
const UNITS = ['written', 'us', 'metric'] as const;
type Units = typeof UNITS[number];
const PLACES = ['page', 'cook', 'checklist', 'list'] as const;
type Place = typeof PLACES[number];

type Row = { quantity: number | null; unit: string | null; name: string; notes: string | null };
type Recipe = { id: string; content: any };
/** One thing a place shows. `key` is what it is matched by in the other checkout, `lines` the saved lines behind it. */
type Shown = { key: string; said: string; lines: string[] };
type Example = { id: string; lines: string[]; times: number; system: Units; page?: string | null; list?: string | null; total?: string | null; accept?: string[]; sure?: boolean };

async function load(root: string) {
  const from = (path: string) => import(join(root, 'lib', path));
  return {
    ...await from('recipe-display.js'), ...await from('scaled-recipe.ts'), ...await from('word-amount.ts'),
    ...await from('shopping/from-recipe.ts'), ...await from('shopping/list.ts'),
    ...await from('recipe-reading/whole-amounts.ts'), ...await from('recipe-reading/kept-amounts.ts'), ...await from('recipe-reading/kept-units.ts'),
  };
}
type Code = Awaited<ReturnType<typeof load>>;

const joined = (...parts: (string | null | undefined)[]) => parts.filter(Boolean).join(' ');

/** A row as the recipe page and cook mode's lists write it. */
function rowSaid(code: Code, row: any): string {
  if (row.heading) return row.name;
  const words = row.amount ? null : code.wordAmount(row.name, row.notes);
  const amount: string = words?.amount ?? row.amount ?? '';
  const named = /^(?:to|as) /i.test(amount) ? joined(words?.name ?? row.name, amount) : joined(amount, words?.name ?? row.name);
  return words ? `${named}${words.rest}` : row.notes ? `${named}, ${row.notes}` : named;
}

const system = (units: Units) => (units === 'us' ? 'imperial' : units);

function page(code: Code, { id, content }: Recipe, times: number, units: Units): Shown[] {
  if (!content.reading) {
    return code.scaledLines(content.ingredients, times, system(units), true).split('\n')
      .map((said: string, line: number) => ({ key: `${line}`, said, lines: [`${id}:${line}`] })).filter((one: Shown) => one.said.trim());
  }
  const lineOf = new Map<string, number>(content.reading.ingredients.map((row: any) => [row.id, row.line]));
  return code.scaledReading(content.reading, times, system(units), content.ingredients).ingredients
    .map((row: any) => ({ key: row.ingredientId, said: rowSaid(code, row), lines: [`${id}:${lineOf.get(row.ingredientId)}`] }));
}

function cook(code: Code, { id, content }: Recipe, times: number, units: Units): Shown[] {
  const lineOf = new Map<string, number>(content.reading?.ingredients.map((row: any) => [row.id, row.line]));
  return code.cookableSteps(content).flatMap((step: any) => {
    const { pieces, rows = [] } = code.scaledCookStep(content, step, times, system(units));
    const words = pieces.map((piece: any) => piece.amount ? `${piece.text ?? ''}[${piece.amount}]` : piece.text).join('');
    return [
      { key: step.id, said: words, lines: [] },
      ...rows.map((row: any, at: number) => ({ key: `${step.id}:${row.ingredientId}:${at}`, said: rowSaid(code, row), lines: [`${id}:${lineOf.get(row.ingredientId)}`] })),
    ];
  });
}

const candidates = (code: Code, { id, content }: Recipe, times: number, units: Units, order: number) =>
  code.itemsFromRecipe({ id, title: id, content }, times, system(units)).map((item: any, at: number) =>
    // A millisecond apart, as the checklist stamps them, so that the list keeps the recipes' order.
    ({ ...item, id: `${id}:${at}`, done: false, createdAt: new Date(order * 1000 + at).toISOString() }));

const listed = (code: Code, items: unknown[]): Shown[] => code.combine(items)
  .map((line: any) => ({ key: code.sameName(line.name), said: joined(line.amount, line.name), lines: [] }));

/** Everything the four places show of `recipes`. A recipe that cannot be shown says so in its own entry. */
function* views(code: Code, recipes: Recipe[], times: number, units: Units): Generator<[Place, string, Shown[]]> {
  const all: unknown[] = [];
  for (const [order, recipe] of recipes.entries()) {
    const attempt = (work: () => Shown[]) => {
      try {
        return work();
      } catch {
        return [{ key: 'stopped', said: STOPPED, lines: [`${recipe.id}:all`] }];
      }
    };
    yield ['page', recipe.id, attempt(() => page(code, recipe, times, units))];
    yield ['cook', recipe.id, attempt(() => cook(code, recipe, times, units))];
    yield ['checklist', recipe.id, attempt(() => {
      const items = candidates(code, recipe, times, units, order);
      all.push(...items);
      return listed(code, items);
    })];
  }
  yield ['list', 'all recipes', listed(code, all)];
}

const STOPPED = 'this could not be shown';
const KINDS = ['stopped reading', 'row gone', 'lost amount', 'lost word', 'amount changed', 'words changed', 'row appeared'] as const;
type Kind = typeof KINDS[number];

const FIGURE = /\d+(?:[.,/]\d+)*(?:\s*[½¼¾⅓⅔⅛⅜⅝⅞⅙⅚⅕⅖⅗⅘⅐⅑⅒])?|[½¼¾⅓⅔⅛⅜⅝⅞⅙⅚⅕⅖⅗⅘⅐⅑⅒]/g;
const UNIT = /^(?:cup|c|tablespoon|tbsp|tb|teaspoon|tsp|ounce|oz|pound|lb|gram|g|kilogram|kg|kilo|milliliter|millilitre|ml|liter|litre|l|pint|pt|quart|qt|gallon|fluid|fl)$/;
const FILLED = /^(?:heaping|heaped|rounded|level|scant|packed)$/;
const FILLER = /^(?:a|an|about|plus|and|of)$/;
const wordsIn = (text: string) => (text.toLowerCase().match(/\p{L}+/gu) ?? []).map(word => word.replace(/(?<=..)s$/, ''));

/** Whether every one of `some` is in `all`, as often as it is in `some`. */
function within(some: string[], all: string[]) {
  const left = [...all];
  return some.every(one => {
    const at = left.indexOf(one);
    if (at >= 0) left.splice(at, 1);
    return at >= 0;
  });
}

function kindOf(before: string | undefined, after: string | undefined): Kind {
  if (after === STOPPED) return 'stopped reading';
  if (after === undefined) return 'row gone';
  if (before === undefined) return 'row appeared';
  const figures = [before, after].map(text => text.match(FIGURE) ?? []);
  if (figures[1].length < figures[0].length) return 'lost amount';
  const words = [before, after].map(text => wordsIn(text).filter(word => !UNIT.test(word) && !FILLER.test(word)));
  if (!within(words[0], words[1])) return 'lost word';
  const units = [before, after].map(text => wordsIn(text).filter(word => UNIT.test(word)).join());
  return figures[0].join() !== figures[1].join() || units[0] !== units[1] ? 'amount changed' : 'words changed';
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
      const at = left.findIndex(other => other.said === one.said);
      if (at >= 0) left.splice(at, 1);
      return at < 0;
    });
    return Array.from({ length: Math.max(gone.length, left.length) }, (_, at) => ({
      kind: kindOf(gone[at]?.said, left[at]?.said), before: gone[at]?.said, after: left[at]?.said,
      lines: gone[at]?.lines ?? left[at]?.lines ?? [],
    }));
  });
}

// An answer is about which numbers, units and words are there, not how they are spelled or joined.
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

/** The examples as the four places show them: what each place was to say and what it said. */
function judge(code: Code, example: Example, rows: Record<string, Row>) {
  const recipes: Recipe[] = example.lines.map((line, at) => {
    // A row of the example's own was edited after the import, so no import repair touches it.
    const edited = example.lines.length === 1 ? rows[example.id] : undefined;
    const row = edited ?? rows[line];
    let reading = row && { version: 1, ingredients: [{ id: 'i', line: 0, ...row }], steps: [{ line: 0, uses: [{ ingredientId: 'i', share: 1 }] }] };
    if (reading && !edited) reading = code.keptUnits(code.keptWeights(code.wholeAmounts(reading, line), line).reading, line).reading;
    return { id: `${example.id}-${at}`, content: { kind: 'written', ingredients: line, steps: `Add the ${row?.name ?? 'rest'}.`, yield: null, ...(reading ? { reading } : {}) } };
  });
  const said: Partial<Record<Place, string>> = {};
  for (const [place, id, shown] of views(code, recipes, example.times, example.system)) {
    // The first line is the one the page and its list entry are judged on; the list adds all.
    if (id !== recipes[0].id && place !== 'list') continue;
    // A step's own words are no amount: cook mode is judged by what it lists under the step.
    said[place] = (place === 'cook' ? shown.filter(one => one.key.includes(':')) : shown).map(one => one.said).join('; ');
  }
  const answers: Record<Place, string | null | undefined> = {
    page: example.page, cook: example.page, checklist: example.list, list: example.total ?? (example.lines.length === 1 ? example.list : null),
  };
  return PLACES.flatMap(place => {
    const answer = answers[place];
    if (!answer) return [];
    const holds = gives(said[place] ?? '', answer, example.accept ?? [], place === 'page' || place === 'cook');
    return [{ place, holds, expected: answer, got: said[place] ?? '' }];
  });
}

const head = (root: string) => execFileSync('git', ['-C', root, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim();
const mainCheckout = () => execFileSync('git', ['-C', CHECKOUT, 'worktree', 'list', '--porcelain'], { encoding: 'utf8' }).split('\n')[0].replace(/^worktree /, '');

function newestBackup() {
  const folder = join(homedir(), ...BACKUP_FOLDER);
  const newest = readdirSync(folder).filter(name => /^julia-.*\.json$/.test(name))
    .map(name => ({ name, at: statSync(join(folder, name)).mtimeMs })).sort((a, b) => b.at - a.at)[0];
  if (!newest) throw new Error(`There is no backup in ${folder}. Run pnpm -s backup first`);
  return { name: newest.name, backup: parseBackup(readFileSync(join(folder, newest.name), 'utf8')) };
}

/** A stored value as Firestore's REST API writes it, such as {"integerValue":"5"}. */
function plain(value: any): unknown {
  if ('mapValue' in value) return Object.fromEntries(Object.entries(value.mapValue.fields ?? {}).map(([key, one]) => [key, plain(one)]));
  if ('arrayValue' in value) return (value.arrayValue.values ?? []).map(plain);
  if ('integerValue' in value) return Number(value.integerValue);
  return 'nullValue' in value ? null : Object.values(value)[0];
}

type View = { times: number; units: Units; against: string; recipes: Recipe[]; lines: boolean };
type Compared = { total: number; counts: [string, number][]; affected: string[]; written: string[] };

/** One size and one units view of every recipe, through both checkouts. */
async function compare({ times, units, against, recipes, lines }: View): Promise<Compared> {
  const [was, is] = [await load(against), await load(CHECKOUT)];
  const counts = new Map<string, number>();
  const affected = new Set<string>();
  const written: string[] = [];
  let total = 0;
  const after = views(is, recipes, times, units);
  for (const [place, id, before] of views(was, recipes, times, units)) {
    for (const one of differences(before, after.next().value![2])) {
      total += 1;
      counts.set(`${place}|${one.kind}`, (counts.get(`${place}|${one.kind}`) ?? 0) + 1);
      for (const line of one.lines) affected.add(line);
      if (lines) written.push(`${one.kind} | ${place} | x${times} ${units} | ${id}\n  - ${one.before ?? ''}\n  + ${one.after ?? ''}`);
    }
  }
  return { total, counts: [...counts], affected: [...affected], written };
}

const inWorker = (view: View) => new Promise<Compared>((done, failed) => {
  const worker = new Worker(new URL(import.meta.url), { workerData: view });
  worker.once('message', done);
  worker.once('error', failed);
  worker.once('exit', code => failed(new Error(`A view stopped with exit code ${code}`)));
});

async function main(args: string[]): Promise<number> {
  const { values } = parseArgs({ args: args.filter(arg => arg !== '--'), options: { against: { type: 'string' }, lines: { type: 'string' } } });
  const out = values.lines === undefined ? undefined : resolve(values.lines);
  if (out && insideCheckout(out, CHECKOUT)) throw new Error('--lines holds household recipes, so it goes outside every checkout');
  const against = resolve(values.against ?? mainCheckout());
  const is = await load(CHECKOUT);
  const { name, backup } = newestBackup();
  const recipes: Recipe[] = backup.documents.filter(({ path }) => /^recipes\/[^/]+$/.test(path)).map(({ path, fields }) => {
    const stored = plain({ mapValue: { fields } }) as Record<string, string>;
    return { id: path.split('/')[1], content: is.fromStoredRecipe({ ...stored, id: path.split('/')[1], title: stored.title ?? '', ingredients: stored.ingredients ?? '', steps: stored.steps ?? '' }).content };
  });
  const saved = recipes.reduce((sum, { content }) => sum + content.ingredients.split('\n').filter((line: string) => line.trim()).length, 0);
  console.log(`against ${head(against)} (${against}), changed ${head(CHECKOUT)}; backup ${name}: ${recipes.length} recipes, ${saved} saved lines`);

  const views = SIZES.flatMap(times => UNITS.map(units => ({ times, units })));
  const compared: Compared[] = [];
  let next = 0;
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    while (next < views.length) {
      const at = next++;
      compared[at] = await inWorker({ ...views[at], against, recipes, lines: Boolean(out) });
    }
  }));
  const counts = new Map<string, number>();
  const affected = new Set<string>();
  const written: string[] = [];
  let total = 0;
  for (const view of compared) {
    total += view.total;
    for (const [kind, count] of view.counts) counts.set(kind, (counts.get(kind) ?? 0) + count);
    for (const line of view.affected) affected.add(line);
    for (const line of view.written) written.push(line);
  }
  console.log(`differences: ${total}, on ${affected.size} saved lines`);
  for (const place of PLACES) {
    const kinds = KINDS.flatMap(kind => counts.has(`${place}|${kind}`) ? [`${kind} ${counts.get(`${place}|${kind}`)}`] : []);
    console.log(`  ${place}: ${kinds.join(', ') || 'none'}`);
  }

  const read = (file: string) => JSON.parse(readFileSync(join(import.meta.dirname, file), 'utf8'));
  const examples: Example[] = read('amounts-proof-examples.json');
  const rows: Record<string, Row> = read('amounts-proof-rows.json');
  const failed = new Map<Place, number>();
  let holding = 0;
  let surely = 0;
  for (const example of examples) {
    const wrong = judge(is, example, rows).filter(one => !one.holds);
    for (const { place, expected, got } of wrong) {
      failed.set(place, (failed.get(place) ?? 0) + 1);
      if (out) written.push(`example ${example.id} | ${place} | x${example.times} ${example.system}\n  expected ${expected}\n  got      ${got}`);
    }
    if (!wrong.length) holding += 1;
    if (!wrong.length && example.sure !== false) surely += 1;
  }
  const sure = examples.filter(example => example.sure !== false).length;
  console.log(`examples: ${holding} of ${examples.length} hold (${surely} of the ${sure} sure ones); ${examples.filter(({ lines }) => lines.some(line => !rows[line])).length} read without a stored row`);
  console.log(`  failing by place: ${PLACES.map(place => `${place} ${failed.get(place) ?? 0}`).join(', ')}`);
  if (out) writeFileSync(out, `${written.join('\n')}\n`, { mode: 0o600, flag: 'wx' });

  const why = [total && 'saved lines differ', holding < examples.length && 'examples fail'].filter(Boolean);
  console.log(why.length ? `FAILED: ${why.join(' and ')}` : 'PASSED: nothing differs and every example holds');
  return why.length ? 1 : 0;
}

if (!isMainThread) {
  parentPort!.postMessage(await compare(workerData as View));
} else {
  try {
    process.exitCode = await main(process.argv.slice(2));
  } catch (thrown) {
    // No message here quotes a recipe: parseBackup's do not, and a recipe that fails is caught above.
    console.error(`COULD NOT RUN: ${(thrown as Error).message}`);
    process.exitCode = 2;
  }
}
