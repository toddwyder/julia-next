import { lookup as resolveName, type LookupOptions } from 'node:dns';
import { once } from 'node:events';
import { get as getHttp, type IncomingMessage } from 'node:http';
import { get as getHttps } from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';
import { pipeline } from 'node:stream';
import { createBrotliDecompress, createGunzip, createInflate, createInflateRaw } from 'node:zlib';

import { looksLikeBotCheck } from './bot-check.ts';
import { capturedAt, createPacing, listedCopy, namesPage, requestsFor, type Source } from './other-sources.ts';
import { readerKeyRefused } from './reader-key.ts';
import { readRecipePage, type Draft } from './recipe-import.js';
import { MAX_SOURCE_LENGTH } from './recipe-record.js';

// Reads one recipe page on the server. The address comes from whoever is
// importing, so this must never become a way into a private network: every
// address actually connected to is checked, on the first page and on every
// redirect, and nothing from the page leaves here except the recipe draft.
//
// A site that will not answer Julia is not the end of it. The refused page is
// read anyway in case the recipe is still in its code, and then other sources are
// asked for it. `other-sources.ts` says what they are told and what is believed.

const USER_AGENT = 'Mozilla/5.0 (compatible; JuliaRecipeImport/1.0)';
const MAX_REDIRECTS = 5;
const MAX_PAGE_BYTES = 5 * 1024 * 1024;
const TIME_LIMIT_MS = 9000;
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

/**
 * Jina's reader refuses anonymous callers from many networks, so its requests carry Julia's key. The key
 * goes to r.jina.ai only: never to a recipe site, and never along a redirect to anywhere else.
 */
export function readerAuthorization(url: URL, env: Record<string, string | undefined> = process.env): Record<string, string> {
  return url.protocol === 'https:' && url.hostname === 'r.jina.ai' && env.JINA_API_KEY ? { Authorization: `Bearer ${env.JINA_API_KEY}` } : {};
}

function request(url: URL, signal: AbortSignal, extraHeaders: Record<string, string>): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => {
    const get = url.protocol === 'https:' ? getHttps : getHttp;
    get(url, {
      agent: false, lookup: publicLookup, signal, maxHeaderSize: 64 * 1024,
      headers: { 'User-Agent': USER_AGENT, Accept: 'text/html,application/xhtml+xml', 'Accept-Language': 'en', 'Accept-Encoding': 'gzip, deflate, br', ...extraHeaders, ...readerAuthorization(url) },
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
export type Failure = Refusal | 'no-recipe' | 'timeout' | 'bad-address' | 'reader-refused';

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
export type Method = 'site' | 'refused-page' | 'reader' | 'archive' | 'browser';
/** Said on the review screen when the recipe did not come from the site itself. */
export type Copy = { from: 'archive'; captured: string } | { from: 'reader' };
export type PageResult = (
  | { status: 'recipe'; draft: Draft & { copy?: Copy }; via: Method }
  | { status: Failure; draft?: undefined; via?: undefined }
  /** What each other source came to, for the log: "reader=page-404 archive=no-copy". */
) & { tried?: string };

function recipeFrom(html: string, page: URL, via: Method, copy?: Copy): PageResult | null {
  const read = readRecipePage(html, page.href);
  return read.kind === 'recipe' ? { status: 'recipe', draft: { ...read.draft, source: page.href, ...(copy ? { copy } : {}) }, via } : null;
}

type SiteAnswer = {
  result: PageResult;
  /** The page's address, when the site would not give the page and another source may. */
  askElsewhere?: URL;
  /** The link exactly as it was given, before any redirect. */
  pasted?: string;
};

export async function askSite(address: unknown, { signal, allowLocalPages, maxBytes }: Asking & { maxBytes: number }): Promise<SiteAnswer> {
  let url: URL | undefined;
  let pasted: string | undefined;
  const elsewhere = (result: PageResult): SiteAnswer => ({ result, askElsewhere: url, pasted });
  try {
    if (typeof address !== 'string') throw new RefusedAddress();
    pasted = address;
    url = pageAddress(address, undefined, allowLocalPages);
    const opened = await open(url, { signal, allowLocalPages });
    if (!opened) return { result: { status: 'unreachable' } };
    const { response } = opened;
    url = opened.url;
    const refused = refusal(response);
    if (!refused) {
      const html = await pageText(response, maxBytes);
      const found = recipeFrom(html, url, 'site');
      if (found) return { result: found };
      return looksLikeBotCheck(html) ? elsewhere({ status: 'blocked' }) : { result: { status: 'no-recipe' } };
    }
    const final = refused === 'not-found' || refused === 'not-a-page' || FINAL_REFUSALS.has(response.statusCode!);
    // Some refusals still send the page, with the recipe in its code.
    const sent = !final && refused === 'blocked' && isHtml(response)
      ? await pageText(response, maxBytes).then(html => recipeFrom(html, url!, 'refused-page'), () => null)
      : null;
    response.destroy();
    return sent ? { result: sent } : final ? { result: { status: refused } } : elsewhere({ status: refused });
  } catch (error) {
    if (signal.aborted) return elsewhere({ status: 'timeout' });
    const { code } = error as NodeJS.ErrnoException;
    if (code === 'REFUSED_ADDRESS') return { result: { status: 'bad-address' } };
    if (code === 'ENOTFOUND') return { result: { status: 'not-found' } };
    // Every failure of the connection, its certificate or its compression
    // carries a code. Anything without one is a fault in Julia.
    if (typeof code === 'string') return elsewhere({ status: 'unreachable' });
    throw error;
  }
}

/** One request to another source. */
export type Ask = { source: Source; address: string; headers?: Record<string, string> };
/** What came back: where from, the status, and the text of a successful answer. `null` when nothing did. */
export type Reply = { url: URL; status: number; text: string | null } | null;

/** Why a source gave no text: it did not answer, or it refused Julia. */
const unanswered = (reply: Reply) => reply ? `refused-${reply.status}` : 'no-answer';

/** The reader's answer: the page's HTML, and what the page itself answered the reader with. */
function readerPage(text: string): { html: string; httpStatus: number } | null {
  try {
    const { html, httpStatus } = JSON.parse(text).data;
    return typeof html === 'string' ? { html, httpStatus: Number(httpStatus) || 200 } : null;
  } catch { return null; }
}

/**
 * What to ask the other sources about a refused page, one request at a time, and
 * what to make of each reply. No network here: the caller asks. It ends with the
 * recipe, or with `refused` when nobody has it.
 */
export function* askingElsewhere(requests: NonNullable<ReturnType<typeof requestsFor>>, page: URL, refused: PageResult): Generator<Ask, PageResult, Reply> {
  // Quickest first. The page's own HTML, fetched without running it, so the recipe data is still there.
  // Asked for as JSON, which alone says what the page answered the reader with.
  const read = yield { source: 'reader', address: requests.reader, headers: { Accept: 'application/json', 'X-Return-Format': 'html', 'X-Engine': 'direct' } };
  const sent = read?.text ? readerPage(read.text) : null;
  // A page that is gone is answered with the site's "not found" page, which is not the recipe.
  const gone = sent?.httpStatus === 404 || sent?.httpStatus === 410;
  // The reader follows redirects out of sight, so its page must say which page it is.
  const named = sent && !gone && namesPage(sent.html, requests.address) ? sent.html : null;
  const fromReader = named ? recipeFrom(named, page, 'reader', { from: 'reader' }) : null;
  if (fromReader) return fromReader;
  const reader = !read?.text ? unanswered(read) : !sent ? 'unreadable' : gone || sent.httpStatus >= 400 ? `page-${sent.httpStatus}` : named ? 'no-recipe' : 'other-page';

  const listing: Ask = { source: 'archive', address: requests.listing, headers: { Accept: 'application/json' } };
  let listed = yield listing;
  // The index often gives up on its own search and says so; asking again usually works.
  if (/"error"\s*:/.test(listed?.text ?? '')) listed = yield listing;
  const copy = listedCopy(listed?.text ?? '', requests.address);
  const saved: Reply = copy ? yield { source: 'archive', address: copy } : null;
  // A copy can redirect to whatever the site redirected to on the day it was captured.
  const captured = saved?.text ? capturedAt(saved.url, requests.address) : null;
  const fromArchive = saved?.text && captured ? recipeFrom(saved.text, page, 'archive', { from: 'archive', captured }) : null;
  const archive = !listed?.text ? `index-${unanswered(listed)}` : !copy ? 'no-copy'
    : !saved?.text ? `copy-${unanswered(saved)}` : !captured ? 'other-page' : fromArchive ? 'ok' : 'no-recipe';
  const tried = `reader=${reader} archive=${archive}`;
  if (fromArchive) return { ...fromArchive, tried };
  // With the reader shut to Julia, whether the site would have been read is not known.
  const ended = gone ? 'not-found' : readerKeyRefused(tried) ? 'reader-refused' : null;
  return { ...(ended ? { status: ended } : refused), tried };
}

const pacing = createPacing();
const SOURCE_LIMIT_MS: Record<Source, number> = { reader: READER_LIMIT_MS, archive: TOTAL_LIMIT_MS };

/** One request to another source, with the headers asked for. */
export async function send({ source, address, headers }: Ask, signal: AbortSignal, { allowLocalPages, maxBytes }: { allowLocalPages: boolean; maxBytes: number }): Promise<Reply> {
  if (signal.aborted || !pacing.take(source)) return null;
  try {
    const opened = await open(new URL(address), { signal, allowLocalPages, headers });
    if (!opened) return null;
    const { url, response } = opened;
    const status = response.statusCode!;
    pacing.answered(source, status, response.headers['retry-after']);
    // The reader's JSON carries the whole page as one escaped string, so it is longer than the page.
    if (status >= 200 && status < 300) return { url, status, text: await pageText(response, source === 'reader' ? 3 * maxBytes : maxBytes) };
    response.destroy();
    return { url, status, text: null };
  } catch (error) {
    // This source failed to answer; the next one may not.
    if (!signal.aborted && typeof (error as NodeJS.ErrnoException).code !== 'string') throw error;
    return null;
  }
}

async function askElsewhere(site: SiteAnswer & { askElsewhere: URL }, deadline: AbortSignal, limits: { allowLocalPages: boolean; maxBytes: number }): Promise<PageResult> {
  const requests = requestsFor(site.pasted!, site.askElsewhere);
  if (!requests) return site.result;
  const steps = askingElsewhere(requests, site.askElsewhere, site.result);
  // Each source's time starts when it is first asked.
  const signals: Partial<Record<Source, AbortSignal>> = {};
  let step = steps.next();
  while (!step.done) {
    const { source } = step.value;
    const signal = signals[source] ??= AbortSignal.any([deadline, AbortSignal.timeout(SOURCE_LIMIT_MS[source])]);
    step = steps.next(await send(step.value, signal, limits));
  }
  return step.value;
}

type Options = {
  /** Lets the e2e suite serve its own page from 127.0.0.1. On only when the app runs against the Firebase emulators, and then nobody but the site is asked. */
  allowLocalPages?: boolean;
  /** For the site itself. */
  timeLimitMs?: number;
  /** For everything, the site and the other sources. */
  totalLimitMs?: number;
  maxBytes?: number;
};

export async function fetchRecipePage(address: unknown, {
  allowLocalPages = false, timeLimitMs = TIME_LIMIT_MS, totalLimitMs = TOTAL_LIMIT_MS, maxBytes = MAX_PAGE_BYTES,
}: Options = {}): Promise<PageResult> {
  const deadline = AbortSignal.timeout(totalLimitMs);
  const site = await askSite(address, { signal: AbortSignal.any([deadline, AbortSignal.timeout(timeLimitMs)]), allowLocalPages, maxBytes });
  if (!site.askElsewhere || allowLocalPages) return site.result;
  return askElsewhere({ ...site, askElsewhere: site.askElsewhere }, deadline, { allowLocalPages, maxBytes });
}
