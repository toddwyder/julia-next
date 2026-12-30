// Packs the Send to Julia extension with the list run in it (JUL-472), for the household's one install.
//
//   node scripts/list-run/pack.ts <left-out.json> <out.zip>
//
// <left-out.json> is what scripts/samsung-food.ts writes. The pages it asks for are those whose site
// refused this server or showed only the start of the recipe. The first five are 3 of Food & Wine's
// and 2 of Serious Eats', and the run stops there if one does not come through whole.
//
// The zip holds the household's recipe links, so it is handed over and never put in public/: the
// extension Settings offers has none of this. Delete this folder once the recipes are imported.
import { readFileSync, writeFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { extensionFiles, zip } from '../pack-extension.ts';

type LeftOut = { title: string; link: string; original: string | null; why: string };
/** One address to ask for. `also` holds the other recipes on the saved list that came from it. */
export type Page = { id: string; title: string; url: string; also?: string[] };
export type Queue = { savedList: string; sites: string[]; gapMs: number; firstPages: number; pages: Page[] };

const ASK_AGAIN = new Set(['original blocked', 'original cut off by a sign-up wall']);
const FIRST: [site: string, pages: number][] = [['foodandwine.com', 3], ['seriouseats.com', 2]];
const siteOf = (url: string) => new URL(url).hostname.replace(/^www\./, '');

/** The pages to ask for, each address once, a different site each time where there are others left, after the first five. */
export function queueFrom(leftOut: LeftOut[]): Queue {
  const wanted = leftOut.flatMap(({ title, link, original, why }) => (original && ASK_AGAIN.has(why) ? [{ id: link.split('/').at(-1)!, title, url: original }] : []));
  const pages = Array.from(Map.groupBy(wanted, ({ url }) => url).values(), ([page, ...others]): Page => (others.length ? { ...page, also: others.map(({ id }) => id) } : page));
  const first = FIRST.flatMap(([site, count]) => pages.filter(({ url }) => siteOf(url) === site).slice(0, count));
  const bySite = Object.values(Object.groupBy(pages.filter(page => !first.includes(page)), ({ url }) => siteOf(url))) as Page[][];
  const rest = Array.from({ length: Math.max(0, ...bySite.map(({ length }) => length)) }, (_, turn) => bySite.flatMap(site => site.slice(turn, turn + 1))).flat();
  const savedList = 'https://app.samsungfood.com/recipe-box';
  return {
    savedList, gapMs: 10_000, firstPages: first.length, pages: [...first, ...rest],
    sites: [savedList, ...pages.map(({ url }) => url)].map(url => `*://*.${siteOf(url)}/*`).filter((site, at, all) => all.indexOf(site) === at),
  };
}

const script = (name: string) => stripTypeScriptTypes(readFileSync(join(import.meta.dirname, name), 'utf8'));

export function listRunFiles(queue: Queue, address?: string): Record<string, Buffer> {
  const files = extensionFiles(address);
  const manifest = JSON.parse(files['manifest.json'].toString());
  return {
    ...files,
    'manifest.json': Buffer.from(JSON.stringify({ ...manifest, options_page: 'list.html', optional_host_permissions: queue.sites }, null, 2)),
    'background.js': Buffer.concat([files['background.js'], Buffer.from(`\n${script('open-list.ts')}`)]),
    'list.html': readFileSync(join(import.meta.dirname, 'list.html')),
    'list.js': Buffer.from(script('list.ts')),
    'queue.json': Buffer.from(JSON.stringify(queue)),
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [leftOut, out] = process.argv.slice(2);
  if (!leftOut || !out) {
    console.error('Usage: node scripts/list-run/pack.ts <left-out.json> <out.zip>');
    process.exit(2);
  }
  const queue = queueFrom(JSON.parse(readFileSync(leftOut, 'utf8')) as LeftOut[]);
  writeFileSync(out, zip(listRunFiles(queue)), { mode: 0o600 });
  console.log(`Wrote ${out}: ${queue.pages.length} pages on ${queue.sites.length - 1} sites, and the saved list on Samsung Food.`);
}
