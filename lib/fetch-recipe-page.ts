import { lookup as resolveName, type LookupOptions } from 'node:dns';
import { once } from 'node:events';
import { get as getHttp, type IncomingMessage } from 'node:http';
import { get as getHttps } from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';
import { pipeline } from 'node:stream';
import { createBrotliDecompress, createGunzip, createInflate, createInflateRaw } from 'node:zlib';

import { readRecipePage, type Draft } from './recipe-import.js';
import { MAX_SOURCE_LENGTH } from './recipe-record.js';

// Reads one recipe page on the server. The address comes from whoever is
// importing, so this must never become a way into a private network: every
// address actually connected to is checked, on the first page and on every
// redirect, and nothing from the page leaves here except the recipe draft.
//
// A site that will not answer Julia is not the end of it. The refused page is
// read anyway in case the recipe is still in its code, and then the address is
// put to the services in `OTHER_SOURCES`, which are told that address and
// nothing about who is asking.

const USER_AGENT = 'Mozilla/5.0 (compatible; JuliaRecipeImport/1.0)';
const MAX_REDIRECTS = 5;
const MAX_PAGE_BYTES = 5 * 1024 * 1024;
const TIME_LIMIT_MS = 9000;
// The route may run for 20 seconds, so asking elsewhere has to be over well before that.
const TOTAL_LIMIT_MS = 16_000;
const READER_LIMIT_MS = 6000;
// Sent to the site these would answer a sign-in or a legal order, which is not to be gone around.
const FINAL_REFUSALS = new Set([401, 451]);
const REDIRECTS = new Set([301, 302, 303, 307, 308]);

const privateV4 = new BlockList();
for (const [network, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) privateV4.addSubnet(network, prefix, 'ipv4');

// Public IPv6 is all inside 2000::/3, so everything else (loopback, unique
// local, link local, multicast, IPv4-mapped, NAT64) is refused by not being in
// it. These are the ranges inside it that are reserved or carry an IPv4 address.
const publicV6 = new BlockList();
publicV6.addSubnet('2000::', 3, 'ipv6');
const reservedV6 = new BlockList();
for (const [network, prefix] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]] as const) reservedV6.addSubnet(network, prefix, 'ipv6');

/** @param address an IP address as text */
export function isPublicAddress(address: string): boolean {
  if (isIP(address) === 4) return !privateV4.check(address, 'ipv4');
  if (isIP(address) === 6) return publicV6.check(address, 'ipv6') && !reservedV6.check(address, 'ipv6');
  return false;
}

class RefusedAddress extends Error {
  code = 'REFUSED_ADDRESS';
}

// Node connects to exactly the addresses this hands back, so a name cannot
// answer with a public address here and a private one a moment later.
const publicLookup: LookupFunction = (hostname: string, options: LookupOptions, callback) => {
  resolveName(hostname, { ...options, all: true }, (error, addresses) => {
    if (error) return callback(error, '');
    if (!addresses.length || !addresses.every(({ address }) => isPublicAddress(address))) return callback(new RefusedAddress(), '');
    if (options.all) return callback(null, addresses);
    return callback(null, addresses[0].address, addresses[0].family);
  });
};

function pageAddress(address: string, base: URL | undefined, allowLocalPages: boolean): URL {
  let url: URL;
  try { url = new URL(address, base); } catch { throw new RefusedAddress(); }
  url.hash = '';
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.href.length > MAX_SOURCE_LENGTH) throw new RefusedAddress();
  if (allowLocalPages && url.hostname === '127.0.0.1') return url;
  if (url.port) throw new RefusedAddress();
  const literal = url.hostname.replace(/^\[|\]$/g, '');
  if (isIP(literal) && !isPublicAddress(literal)) throw new RefusedAddress();
  return url;
}

function request(url: URL, signal: AbortSignal, extraHeaders: Record<string, string>): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => {
    const get = url.protocol === 'https:' ? getHttps : getHttp;
    get(url, {
      agent: false, lookup: publicLookup, signal, maxHeaderSize: 64 * 1024,
      headers: { 'User-Agent': USER_AGENT, Accept: 'text/html,application/xhtml+xml', 'Accept-Language': 'en', 'Accept-Encoding': 'gzip, deflate, br', ...extraHeaders },
    }, resolve).on('error', reject);
  });
}

type Asking = { signal: AbortSignal; allowLocalPages: boolean; headers?: Record<string, string> };

/** Follows redirects to the answer. `null` when they never end. */
async function open(start: URL, { signal, allowLocalPages, headers = {} }: Asking): Promise<{ url: URL; response: IncomingMessage } | null> {
  let url = start;
  for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects += 1) {
    const response = await request(url, signal, headers);
    if (!REDIRECTS.has(response.statusCode!) || !response.headers.location) return { url, response };
    response.destroy();
    url = pageAddress(response.headers.location, url, allowLocalPages);
  }
  return null;
}

async function decompressor(response: IncomingMessage) {
  const encoding = (response.headers['content-encoding'] ?? '').trim().toLowerCase();
  if (encoding === 'gzip' || encoding === 'x-gzip') return createGunzip();
  if (encoding === 'br') return createBrotliDecompress();
  if (encoding !== 'deflate') return null;
  // Servers disagree about whether "deflate" has a zlib header, so look for one.
  await once(response, 'readable');
  const start = response.read();
  if (start) response.unshift(start);
  return start && (start[0] & 0x0f) === 8 ? createInflate() : createInflateRaw();
}

// A page over the limit is cut there rather than refused: the recipe data
// nearly always comes before the comments that make a page that long.
async function readBody(response: IncomingMessage, maxBytes: number): Promise<Buffer> {
  const unzip = await decompressor(response);
  const body = unzip ? pipeline(response, unzip, () => {}) : response;
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of body) {
    chunks.push(chunk.subarray(0, maxBytes - size));
    size += chunk.length;
    if (size >= maxBytes) break;
  }
  response.destroy();
  return Buffer.concat(chunks);
}

function decodePage(bytes: Buffer, contentType: string): string {
  const start = bytes.subarray(0, 4096).toString('latin1');
  const charset = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 'utf-8'
    : /charset\s*=\s*["']?([\w:.-]+)/i.exec(contentType)?.[1] ?? /<meta[^>]+charset\s*=\s*["']?([\w:.-]+)/i.exec(start)?.[1] ?? 'utf-8';
  try { return new TextDecoder(charset).decode(bytes); } catch { return new TextDecoder().decode(bytes); }
}

const pageText = async (response: IncomingMessage, maxBytes: number) =>
  decodePage(await readBody(response, maxBytes), response.headers['content-type'] ?? '');

type Refusal = 'not-found' | 'blocked' | 'unreachable' | 'not-a-page';
export type Failure = Refusal | 'no-recipe' | 'timeout' | 'bad-address';

const isHtml = ({ headers }: IncomingMessage) => {
  const type = (headers['content-type'] ?? 'text/html').split(';')[0].trim().toLowerCase();
  return type === 'text/html' || type === 'application/xhtml+xml';
};

function refusal(response: IncomingMessage): Refusal | null {
  const { headers } = response;
  const statusCode = response.statusCode!;
  if (statusCode === 404 || statusCode === 410) return 'not-found';
  if (statusCode >= 400 && statusCode < 500) return 'blocked';
  // Bot checks answer with a page of their own, sometimes with a success code.
  if (headers['cf-mitigated'] || headers['x-amzn-waf-action']) return 'blocked';
  if (statusCode < 200 || statusCode >= 300) return 'unreachable';
  return isHtml(response) ? null : 'not-a-page';
}

/** How a recipe was come by, for the log. */
export type Method = 'site' | 'refused-page' | 'reader' | 'archive';
export type PageResult =
  | { status: 'recipe'; draft: Draft; via: Method }
  | { status: Failure; draft?: undefined; via?: undefined };

function recipeFrom(html: string, page: URL, via: Method): PageResult | null {
  const read = readRecipePage(html, page.href);
  return read.kind === 'recipe' ? { status: 'recipe', draft: { ...read.draft, source: page.href }, via } : null;
}

type SiteAnswer = {
  result: PageResult;
  /** The page's address, when the site would not give the page and another source may. */
  askElsewhere?: URL;
};

async function askSite(address: unknown, { signal, allowLocalPages, maxBytes }: Asking & { maxBytes: number }): Promise<SiteAnswer> {
  let url: URL | undefined;
  try {
    if (typeof address !== 'string') throw new RefusedAddress();
    url = pageAddress(address, undefined, allowLocalPages);
    const opened = await open(url, { signal, allowLocalPages });
    if (!opened) return { result: { status: 'unreachable' } };
    const { response } = opened;
    url = opened.url;
    const refused = refusal(response);
    if (!refused) return { result: recipeFrom(await pageText(response, maxBytes), url, 'site') ?? { status: 'no-recipe' } };
    const final = refused === 'not-found' || refused === 'not-a-page' || FINAL_REFUSALS.has(response.statusCode!);
    // Some refusals still send the page, with the recipe in its code.
    const sent = !final && refused === 'blocked' && isHtml(response)
      ? await pageText(response, maxBytes).then(html => recipeFrom(html, url!, 'refused-page'), () => null)
      : null;
    response.destroy();
    return sent ? { result: sent } : { result: { status: refused }, askElsewhere: final ? undefined : url };
  } catch (error) {
    if (signal.aborted) return { result: { status: 'timeout' }, askElsewhere: url };
    const { code } = error as NodeJS.ErrnoException;
    if (code === 'REFUSED_ADDRESS') return { result: { status: 'bad-address' } };
    if (code === 'ENOTFOUND') return { result: { status: 'not-found' } };
    // Every failure of the connection, its certificate or its compression
    // carries a code. Anything without one is a fault in Julia.
    if (typeof code === 'string') return { result: { status: 'unreachable' }, askElsewhere: url };
    throw error;
  }
}

/** Free services, used without an account or a key, that may have a page its site refuses. */
export const OTHER_SOURCES = {
  /** Jina Reader: fetches a page from its own servers. Some sites have told it not to. */
  reader: 'https://r.jina.ai/',
  /** The Internet Archive: says which copy of a page it keeps, then serves that copy as it was. */
  archiveIndex: 'https://archive.org/wayback/available',
  archiveCopies: 'https://web.archive.org/web/',
};
export type OtherSources = typeof OTHER_SOURCES;

type Ask = (address: string, headers?: Record<string, string>) => Promise<string | null>;
type Source = { via: Method; limitMs: number; page: (url: URL, ask: Ask, sources: OtherSources) => Promise<string | null> };

// Asked in this order, quickest first.
const SOURCES: Source[] = [
  {
    via: 'reader', limitMs: READER_LIMIT_MS,
    // The page's own HTML, fetched without running it, so the recipe data is still there.
    page: (url, ask, { reader }) => ask(`${reader}${url.href}`, { 'X-Return-Format': 'html', 'X-Engine': 'direct' }),
  },
  {
    via: 'archive', limitMs: TOTAL_LIMIT_MS,
    async page(url, ask, { archiveIndex, archiveCopies }) {
      const address = `${archiveIndex}?url=${encodeURIComponent(url.href)}`;
      const list = async () => {
        try { return JSON.parse(await ask(address, { Accept: 'application/json' }) ?? ''); } catch (error) {
          if (error instanceof SyntaxError) return null;
          throw error;
        }
      };
      let listed = await list();
      // The index often gives up on its own search and says so; asking again usually works.
      if (listed?.error) listed = await list();
      const timestamp: unknown = listed?.archived_snapshots?.closest?.timestamp;
      // `id_` asks for the page as the archive received it, without its own toolbar and rewriting.
      return typeof timestamp === 'string' && /^\d{14}$/.test(timestamp) ? ask(`${archiveCopies}${timestamp}id_/${url.href}`) : null;
    },
  },
];

async function askElsewhere(url: URL, sources: OtherSources, deadline: AbortSignal, { allowLocalPages, maxBytes }: { allowLocalPages: boolean; maxBytes: number }): Promise<PageResult | null> {
  for (const { via, limitMs, page } of SOURCES) {
    if (deadline.aborted) break;
    const signal = AbortSignal.any([deadline, AbortSignal.timeout(limitMs)]);
    const ask: Ask = async (address, headers) => {
      const opened = await open(new URL(address), { signal, allowLocalPages, headers });
      if (!opened) return null;
      const { statusCode } = opened.response;
      if (statusCode! >= 200 && statusCode! < 300) return pageText(opened.response, maxBytes);
      opened.response.destroy();
      return null;
    };
    try {
      const html = await page(url, ask, sources);
      const found = html === null ? null : recipeFrom(html, url, via);
      if (found) return found;
    } catch (error) {
      // This source failed to answer; the next one may not.
      if (!signal.aborted && typeof (error as NodeJS.ErrnoException).code !== 'string') throw error;
    }
  }
  return null;
}

type Options = {
  /** Lets the e2e suite serve its own page from 127.0.0.1. On only when the app runs against the Firebase emulators. */
  allowLocalPages?: boolean;
  /** For the site itself. */
  timeLimitMs?: number;
  /** For everything, the other sources included. */
  totalLimitMs?: number;
  maxBytes?: number;
  /** `null` asks nobody but the site, which is what a local run does unless it names its own. */
  otherSources?: OtherSources | null;
};

export async function fetchRecipePage(address: unknown, {
  allowLocalPages = false, timeLimitMs = TIME_LIMIT_MS, totalLimitMs = TOTAL_LIMIT_MS, maxBytes = MAX_PAGE_BYTES,
  otherSources = allowLocalPages ? null : OTHER_SOURCES,
}: Options = {}): Promise<PageResult> {
  const deadline = AbortSignal.timeout(totalLimitMs);
  const site = await askSite(address, { signal: AbortSignal.timeout(timeLimitMs), allowLocalPages, maxBytes });
  if (!site.askElsewhere || !otherSources) return site.result;
  // When nobody else has it either, what the site said is the answer.
  return await askElsewhere(site.askElsewhere, otherSources, deadline, { allowLocalPages, maxBytes }) ?? site.result;
}
