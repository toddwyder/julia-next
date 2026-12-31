// Reads the household's Samsung Food recipes (JUL-472) into files. Nothing goes into Julia.
//
//   node scripts/samsung-food.ts <links.json> <folder>
//
// <links.json> is a list of app.samsungfood.com/recipes/ addresses. Samsung Food keeps a recipe's
// ingredients and a link to the page it came from, and has the directions only of a recipe somebody
// typed in there, so each recipe is read twice: its Samsung Food page into <folder>/cards.jsonl, then the original page, for the
// directions, into <folder>/originals.jsonl. A recipe without whole directions is
// listed in <folder>/left-out.json with the reason; none are ever made up.
//
// It can be stopped and run again: what is already in the files is not asked for again, except
// a Samsung Food page that was unreachable and, with `--retry`, an original that was, or timed out.
// A site that refuses three times running is left alone. Those pages need the household's own browser.
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

import { decode } from 'html-entities';

import { askSite } from '../lib/fetch-recipe-page.ts';

const RECIPE = /^https:\/\/app\.samsungfood\.com\/recipes\/([0-9a-f]+)/;
const PAGE_LIMIT = 5 * 1024 * 1024;
const TIME_LIMIT_MS = 15_000;
const SAMSUNG_GAP_MS = 1000;
const SITE_GAP_MS = 4000;
const SITES_AT_ONCE = 6;
const REFUSALS_BEFORE_LEAVING = 3;
const PASSING = new Set(['unreachable', 'timeout']);

export type Card = { id: string; status: 'ok'; title: string; ingredients: string[]; directions: string[]; servings?: unknown; original: string | null } | { id: string; status: string };
export type Original = { id: string; url: string; status: string; tried?: string; draft?: unknown };

/** The recipe's id, which names it on Samsung Food whatever else is in the link. */
export const recipeId = (link: string) => RECIPE.exec(link)?.[1] ?? null;

/** The page a recipe came from, without the tracking Samsung Food adds, or `null` if it names none. */
export function originalPage(address: unknown): string | null {
  if (typeof address !== 'string') return null;
  let url: URL;
  try { url = new URL(address); } catch { return null; }
  if (!['http:', 'https:'].includes(url.protocol) || /(^|\.)(samsungfood|whisk)\.com$/.test(url.hostname)) return null;
  url.search = new URLSearchParams(Array.from(url.searchParams).filter(([name]) => !name.startsWith('utm_'))).toString();
  url.hash = '';
  return url.href;
}

const plain = (html: string) => decode(html.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();

/** The ingredients the page shows. A picture's `alt` is the line as it was written; a line without one, such as a heading, has only its text. */
function shownIngredients(html: string): string[] {
  const list = />Ingredients<\/h3>(.*?)<div id="instructions"/s.exec(html)?.[1] ?? '';
  return Array.from(list.matchAll(/<a href="[^"]*\/ingredients\/.*?<\/a>|<span class="[^"]*"><div.*?<\/div><\/div><\/div><\/span>|<h4[^>]*>.*?<\/h4>/gs), ([item]) => {
    const written = /<img[^>]* alt="([^"]*)"/.exec(item)?.[1];
    return plain(written ?? item);
  }).filter(Boolean);
}

/** The page a recipe came from, which the page names in place of the directions. */
const shownOriginal = (html: string) => originalPage(decode(/<div id="instructions"[^>]*><h3[^>]*>[^<]*<\/h3><div[^>]*><a href="([^"]*)"/.exec(html)?.[1] ?? ''));

const shownDirections = (html: string) => Array.from((/<div id="instructions".*?(?=<div id="notes"|$)/s.exec(html)?.[0] ?? '')
  .matchAll(/>Step \d+<\/div><div[^>]*>(.*?)<\/div>/gs), ([, step]) => plain(step)).filter(Boolean);

/** A Samsung Food page's recipe, or `null` when it has none. One typed in there is on the page and not in its recipe data. */
export function readCard(id: string, html: string): Card | null {
  const directions = shownDirections(html);
  for (const [, block] of html.matchAll(/<script[^>]*application\/ld\+json[^>]*>(.*?)<\/script>/gs)) {
    let data: Record<string, any> | null;
    try { data = JSON.parse(block); } catch { continue; }
    if (data?.['@type'] !== 'Recipe') continue;
    return {
      id, status: 'ok', title: String(data.name ?? ''), ingredients: [data.recipeIngredient ?? []].flat().map(String),
      directions, servings: data.recipeYield, original: originalPage(data.author?.url) ?? shownOriginal(html),
    };
  }
  const title = plain(/<h1[^>]*>(.*?)<\/h1>/s.exec(html)?.[1] ?? '');
  const ingredients = shownIngredients(html);
  const servings = /<p[^>]*>(\d[^<]*servings?)<\/p>/.exec(html)?.[1];
  return title && ingredients.length ? { id, status: 'ok', title, ingredients, directions, ...(servings ? { servings } : {}), original: shownOriginal(html) } : null;
}

function readLines<T>(file: string): T[] {
  return existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line) as T) : [];
}
const add = (file: string, line: unknown) => appendFileSync(file, `${JSON.stringify(line)}\n`, { mode: 0o600 });

async function readCards(links: string[], file: string) {
  const done = new Set(readLines<Card>(file).filter(({ status }) => status !== 'unreachable').map(({ id }) => id));
  for (const id of new Set(links.map(recipeId))) {
    if (!id || done.has(id)) continue;
    let card: Card;
    try {
      const response = await fetch(`https://app.samsungfood.com/recipes/${id}`, { signal: AbortSignal.timeout(TIME_LIMIT_MS) });
      card = response.ok ? readCard(id, await response.text()) ?? { id, status: 'no-recipe' } : { id, status: String(response.status) };
      if (response.status === 403 || response.status === 429) throw new Error(`Samsung Food refused with ${response.status}; stopped. Run it again later.`);
    } catch (error) {
      if (error instanceof Error && error.message.startsWith('Samsung Food refused')) throw error;
      card = { id, status: 'unreachable' };
    }
    add(file, card);
    await wait(SAMSUNG_GAP_MS);
  }
}

async function readOriginals(cards: Card[], file: string, retry: boolean) {
  const last = new Map(readLines<Original>(file).map(read => [read.id, read]));
  const sites = new Map<string, { id: string; url: string }[]>();
  for (const card of cards) {
    if (!('original' in card) || !card.original) continue;
    const before = last.get(card.id);
    if (before && !(retry && PASSING.has(before.status))) continue;
    const site = new URL(card.original).hostname.replace(/^www\./, '');
    sites.set(site, [...sites.get(site) ?? [], { id: card.id, url: card.original }]);
  }
  const queue = [...sites.values()].sort((a, b) => b.length - a.length);
  const readSites = async () => {
    for (let pages = queue.shift(); pages; pages = queue.shift()) {
      let refusals = 0;
      for (const { id, url } of pages) {
        if (refusals >= REFUSALS_BEFORE_LEAVING) { add(file, { id, url, status: 'blocked', tried: 'left-alone' }); continue; }
        const { result } = await askSite(url, { signal: AbortSignal.timeout(TIME_LIMIT_MS), allowLocalPages: false, maxBytes: PAGE_LIMIT });
        refusals = result.status === 'blocked' ? refusals + 1 : 0;
        add(file, { id, url, status: result.status, ...(result.tried ? { tried: result.tried } : {}), ...(result.draft ? { draft: result.draft } : {}) });
        await wait(SITE_GAP_MS);
      }
    }
  };
  await Promise.all(Array.from({ length: SITES_AT_ONCE }, readSites));
}

const FOUND = 'directions found';
const ON_SAMSUNG_FOOD = 'directions on Samsung Food';
/** What a site puts at the end of a recipe it shows only the start of. */
const CUT_OFF = /sign up for full access/i;

/** How a recipe came out: its directions found, or why not. */
function outcomeOf(card: Card, original?: Original): string {
  if (!('directions' in card)) return `card ${card.status}`;
  if (card.directions.length) return ON_SAMSUNG_FOOD;
  if (!card.original) return 'no link to an original';
  if (original?.status !== 'recipe') return `original ${original?.status ?? 'not read'}`;
  if (CUT_OFF.test(JSON.stringify(original.draft))) return 'original cut off by a sign-up wall';
  return (original.draft as { steps?: string } | undefined)?.steps ? FOUND : 'original has no directions';
}

export type LeftOut = { title: string; link: string; original: string | null; why: string };

/** How many recipes came out each way, and those with no whole directions, which stay out of Julia (the owner, 30 Dec). */
export function results(cards: Card[], originals: Original[]): { counts: Record<string, number>; leftOut: LeftOut[] } {
  const read = new Map(originals.map(original => [original.id, original]));
  const counts: Record<string, number> = {};
  const leftOut: LeftOut[] = [];
  for (const card of new Map(cards.map(one => [one.id, one])).values()) {
    const why = outcomeOf(card, read.get(card.id));
    counts[why] = (counts[why] ?? 0) + 1;
    if (why === FOUND || why === ON_SAMSUNG_FOOD) continue;
    const { title, original } = 'title' in card ? card : { title: '', original: null };
    leftOut.push({ title, link: `https://app.samsungfood.com/recipes/${card.id}`, original, why });
  }
  return { counts, leftOut };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [links, folder] = process.argv.slice(2).filter(word => !word.startsWith('--'));
  if (!links || !folder) {
    console.error('Usage: node scripts/samsung-food.ts <links.json> <folder> [--retry]');
    process.exit(2);
  }
  mkdirSync(folder, { recursive: true });
  const [cardFile, originalFile] = ['cards.jsonl', 'originals.jsonl'].map(name => join(folder, name));
  await readCards(JSON.parse(readFileSync(links, 'utf8')) as string[], cardFile);
  await readOriginals(readLines<Card>(cardFile), originalFile, process.argv.includes('--retry'));
  const { counts, leftOut } = results(readLines<Card>(cardFile), readLines<Original>(originalFile));
  writeFileSync(join(folder, 'left-out.json'), `${JSON.stringify(leftOut, null, 2)}\n`, { mode: 0o600 });
  console.log(JSON.stringify(counts, null, 2));
  console.log(`${leftOut.length} without whole directions, listed in ${join(folder, 'left-out.json')}`);
}
