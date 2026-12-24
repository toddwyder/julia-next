import { lookup as resolveName } from 'node:dns';
import { once } from 'node:events';
import { get as getHttp } from 'node:http';
import { get as getHttps } from 'node:https';
import { BlockList, isIP } from 'node:net';
import { pipeline } from 'node:stream';
import { createBrotliDecompress, createGunzip, createInflate, createInflateRaw } from 'node:zlib';

import { readRecipePage } from './recipe-import.js';
import { MAX_SOURCE_LENGTH } from './recipe-record.js';

// Reads one recipe page on the server. The address comes from whoever is
// importing, so this must never become a way into a private network: every
// address actually connected to is checked, on the first page and on every
// redirect, and nothing from the page leaves here except the recipe draft.

const USER_AGENT = 'Mozilla/5.0 (compatible; JuliaRecipeImport/1.0)';
const MAX_REDIRECTS = 5;
const MAX_PAGE_BYTES = 5 * 1024 * 1024;
const TIME_LIMIT_MS = 9000;
const REDIRECTS = new Set([301, 302, 303, 307, 308]);

const privateV4 = new BlockList();
for (const [network, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
]) privateV4.addSubnet(network, prefix, 'ipv4');

// Public IPv6 is all inside 2000::/3, so everything else (loopback, unique
// local, link local, multicast, IPv4-mapped, NAT64) is refused by not being in
// it. These are the ranges inside it that are reserved or carry an IPv4 address.
const publicV6 = new BlockList();
publicV6.addSubnet('2000::', 3, 'ipv6');
const reservedV6 = new BlockList();
for (const [network, prefix] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]]) reservedV6.addSubnet(network, prefix, 'ipv6');

/** @param {string} address an IP address as text */
export function isPublicAddress(address) {
  if (isIP(address) === 4) return !privateV4.check(address, 'ipv4');
  if (isIP(address) === 6) return publicV6.check(address, 'ipv6') && !reservedV6.check(address, 'ipv6');
  return false;
}

class RefusedAddress extends Error {
  code = 'REFUSED_ADDRESS';
}

// Node connects to exactly the addresses this hands back, so a name cannot
// answer with a public address here and a private one a moment later.
function publicLookup(hostname, options, callback) {
  resolveName(hostname, { ...options, all: true }, (error, addresses) => {
    if (error) return callback(error);
    if (!addresses.length || !addresses.every(({ address }) => isPublicAddress(address))) return callback(new RefusedAddress());
    if (options.all) return callback(null, addresses);
    return callback(null, addresses[0].address, addresses[0].family);
  });
}

function pageAddress(address, base, allowLocalPages) {
  let url;
  try { url = new URL(address, base); } catch { throw new RefusedAddress(); }
  url.hash = '';
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.href.length > MAX_SOURCE_LENGTH) throw new RefusedAddress();
  if (allowLocalPages && url.hostname === '127.0.0.1') return url;
  if (url.port) throw new RefusedAddress();
  const literal = url.hostname.replace(/^\[|\]$/g, '');
  if (isIP(literal) && !isPublicAddress(literal)) throw new RefusedAddress();
  return url;
}

function request(url, signal) {
  return new Promise((resolve, reject) => {
    const get = url.protocol === 'https:' ? getHttps : getHttp;
    get(url, {
      agent: false, lookup: publicLookup, signal, maxHeaderSize: 64 * 1024,
      headers: { 'User-Agent': USER_AGENT, Accept: 'text/html,application/xhtml+xml', 'Accept-Language': 'en', 'Accept-Encoding': 'gzip, deflate, br' },
    }, resolve).on('error', reject);
  });
}

async function decompressor(response) {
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
async function readBody(response, maxBytes) {
  const unzip = await decompressor(response);
  const body = unzip ? pipeline(response, unzip, () => {}) : response;
  const chunks = [];
  let size = 0;
  for await (const chunk of body) {
    chunks.push(chunk.subarray(0, maxBytes - size));
    size += chunk.length;
    if (size >= maxBytes) break;
  }
  response.destroy();
  return Buffer.concat(chunks);
}

function decodePage(bytes, contentType) {
  const start = bytes.subarray(0, 4096).toString('latin1');
  const charset = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 'utf-8'
    : /charset\s*=\s*["']?([\w:.-]+)/i.exec(contentType)?.[1] ?? /<meta[^>]+charset\s*=\s*["']?([\w:.-]+)/i.exec(start)?.[1] ?? 'utf-8';
  try { return new TextDecoder(charset).decode(bytes); } catch { return new TextDecoder().decode(bytes); }
}

function refusal({ statusCode, headers }) {
  if (statusCode === 404 || statusCode === 410) return 'not-found';
  if (statusCode >= 400 && statusCode < 500) return 'blocked';
  // Bot checks answer with a page of their own, sometimes with a success code.
  if (headers['cf-mitigated'] || headers['x-amzn-waf-action']) return 'blocked';
  if (statusCode < 200 || statusCode >= 300) return 'unreachable';
  const type = (headers['content-type'] ?? 'text/html').split(';')[0].trim().toLowerCase();
  return type === 'text/html' || type === 'application/xhtml+xml' ? null : 'not-a-page';
}

/**
 * `allowLocalPages` lets the e2e suite serve its own page from 127.0.0.1. It is
 * on only when the app runs against the Firebase emulators.
 * @param {unknown} address
 * @param {{ allowLocalPages?: boolean, timeLimitMs?: number, maxBytes?: number }} [options]
 * @returns {Promise<{ status: string, draft?: object }>}
 */
export async function fetchRecipePage(address, { allowLocalPages = false, timeLimitMs = TIME_LIMIT_MS, maxBytes = MAX_PAGE_BYTES } = {}) {
  const signal = AbortSignal.timeout(timeLimitMs);
  try {
    if (typeof address !== 'string') throw new RefusedAddress();
    let url = pageAddress(address, undefined, allowLocalPages);
    for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects += 1) {
      const response = await request(url, signal);
      if (REDIRECTS.has(response.statusCode) && response.headers.location) {
        response.destroy();
        url = pageAddress(response.headers.location, url, allowLocalPages);
        continue;
      }
      const refused = refusal(response);
      if (refused) {
        response.destroy();
        return { status: refused };
      }
      const html = decodePage(await readBody(response, maxBytes), response.headers['content-type'] ?? '');
      const read = readRecipePage(html, url.href);
      return read.kind === 'recipe' ? { status: 'recipe', draft: { ...read.draft, source: url.href } } : { status: 'no-recipe' };
    }
    return { status: 'unreachable' };
  } catch (error) {
    if (signal.aborted) return { status: 'timeout' };
    if (error.code === 'REFUSED_ADDRESS') return { status: 'bad-address' };
    if (error.code === 'ENOTFOUND') return { status: 'not-found' };
    // Every failure of the connection, its certificate or its compression
    // carries a code. Anything without one is a fault in Julia.
    if (typeof error.code === 'string') return { status: 'unreachable' };
    throw error;
  }
}
