// What may be asked of the free services that keep or fetch other people's pages,
// what of theirs may be believed, and how often. No network here.

/**
 * Sites whose pages are never asked of another source, subdomains included.
 * Adding "example.com" here leaves that site's refusal as the answer.
 */
// Owner's decision: the Internet Archive is used for the People Inc sites (Serious Eats, Allrecipes and the rest), so this stays empty.
export const HOSTS_NEVER_ASKED_ELSEWHERE: readonly string[] = [];

const READER = 'https://r.jina.ai/';
const ARCHIVE_INDEX = 'https://archive.org/wayback/available';
const ARCHIVE_COPIES = 'https://web.archive.org';

const TRACKING = /^(?:utm_.*|fbclid|gclid|gclsrc|dclid|gbraid|wbraid|msclkid|yclid|twclid|ttclid|igsh|igshid|mc_cid|mc_eid|mkt_tok|srsltid|vero_id|_ga|_gl|_hsenc|_hsmi|__s|ref|smid)$/i;
const meaningful = (url: URL) => [...url.searchParams].filter(([name]) => !TRACKING.test(name));
const bare = (hostname: string) => hostname.replace(/^www\./, '');

// What follows one of these in a path is usually one person's way in.
const PRIVATE_PREFIX = /^(?:share|shared|s|invite|private|t|u)$/i;
const LONG = 16;
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
// A part of a readable address: a word written the way words are, or a number, "30min", "2nd".
const WORD = /^(?:\p{Lu}?[\p{Ll}\p{M}]+|\p{Lu}+|[\p{Lo}\p{M}]+)$/u;
const NUMBER = /^\d+(?:st|nd|rd|th|x|g|ml|min|mins|minute|hour|day|inch|ingredient|cup|step)?$/i;
const VOWEL = /[aeiouy]/i;
// A word of any length in Latin letters has a vowel; a run of random letters often has none.
const readable = (part: string) => NUMBER.test(part)
  || (WORD.test(part) && (part.length < 4 || !/^[a-z]+$/i.test(part) || VOWEL.test(part)));

function decoded(segment: string): string {
  try { return decodeURIComponent(segment); } catch { return segment; }
}

/** Whether a segment could be a secret: long, and not words and numbers a person could read out. */
function opaque(segment: string): boolean {
  const name = decoded(segment).replace(/\.[a-z]{2,5}$/i, '');
  if (UUID.test(name)) return true;
  if (name.length < LONG || /^\d+$/.test(name)) return false;
  const parts = name.split(/[-_+]+/).filter(Boolean);
  // One unbroken run of letters this long is not taken for a word.
  return parts.length < 2 || !parts.every(readable);
}

function mayHoldToken(path: string): boolean {
  const segments = path.split('/').filter(Boolean);
  return segments.some(opaque) || segments.slice(0, -1).some(segment => PRIVATE_PREFIX.test(segment));
}

/**
 * What another source is told about a page: its host and path, never a sign-in,
 * tracking mark or fragment. `null` when the page may not be asked about: its
 * host is skipped, its path may hold a share token, or it has any other query,
 * which may both carry a token and choose the recipe.
 *
 * `pasted` is the link as it was given, where the site sent it on somewhere else.
 */
export function requestsFor(page: URL, skip = HOSTS_NEVER_ASKED_ELSEWHERE, pasted: URL = page): { address: string; reader: string; listing: string } | null {
  const host = bare(page.hostname);
  if (skip.some(skipped => host === skipped || host.endsWith(`.${skipped}`))) return null;
  if ([page, pasted].some(url => meaningful(url).length || mayHoldToken(url.pathname))) return null;
  const address = `${page.protocol}//${page.host}${page.pathname}`;
  return { address, reader: `${READER}${address}`, listing: `${ARCHIVE_INDEX}?url=${encodeURIComponent(address)}` };
}

/** One page, however it was written: scheme, "www.", a last slash and tracking marks aside. */
function pageKey(address: string): string | null {
  let url: URL;
  try { url = new URL(address); } catch { return null; }
  const port = ['', '80', '443'].includes(url.port) ? '' : url.port;
  return `${bare(url.hostname)}:${port}${url.pathname.replace(/\/+$/, '')}?${meaningful(url).map(String).sort().join('&')}`;
}

const attribute = (tag: string, name: string) => {
  const found = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i').exec(tag);
  return found ? (found[1] ?? found[2] ?? found[3]).replaceAll('&amp;', '&') : null;
};

/**
 * Whether a fetched page says it is the page that was asked for: the host and
 * path of its canonical link, or failing that of its `og:url`. A page that names
 * neither cannot be checked, and is not believed.
 */
export function namesPage(html: string, address: string): boolean {
  const tags = html.match(/<(?:link|meta)\b[^<>]{0,2000}>/gi) ?? [];
  const canonical = tags.find(tag => attribute(tag, 'rel')?.toLowerCase() === 'canonical');
  const openGraph = tags.find(tag => attribute(tag, 'property')?.toLowerCase() === 'og:url');
  const named = canonical ? attribute(canonical, 'href') : openGraph ? attribute(openGraph, 'content') : null;
  if (!named) return false;
  const hostAndPath = (value: string) => {
    const url = new URL(value, address);
    url.search = '';
    return pageKey(url.href);
  };
  try { return hostAndPath(named) === hostAndPath(address); } catch { return false; }
}

/** When the archive captured what it served, and `null` unless that is a copy of this very page. */
export function capturedAt(served: URL, address: string): string | null {
  const copy = /^https?:\/\/web\.archive\.org\/web\/(\d{14})(?:[a-z]{2}_)?\/(.+)$/.exec(served.href);
  return copy && pageKey(copy[2]) === pageKey(address) ? copy[1] : null;
}

/** The address of the copy the archive's index offers, when it is a copy of this very page. */
export function listedCopy(listing: string, address: string): string | null {
  let closest: { timestamp?: unknown; url?: unknown } | undefined;
  try { closest = JSON.parse(listing)?.archived_snapshots?.closest; } catch { return null; }
  const { timestamp, url } = closest ?? {};
  if (typeof timestamp !== 'string' || !/^\d{14}$/.test(timestamp) || typeof url !== 'string') return null;
  const original = /\/web\/\d{14}\/(.+)$/.exec(url)?.[1];
  // `id_` asks for the page as the archive received it, without its own toolbar and rewriting.
  return original && pageKey(original) === pageKey(address) ? `${ARCHIVE_COPIES}/web/${timestamp}id_/${address}` : null;
}

export type Source = 'reader' | 'archive';

// The reader allows 20 requests a minute without a key. The archive publishes no number.
const A_MINUTE: Record<Source, number> = { reader: 15, archive: 30 };
const DEFAULT_COOLING_MS = 60_000;
const LONGEST_COOLING_MS = 3_600_000;

/**
 * Keeps this server from pressing a source: a count for each minute, and a rest
 * when a source asks for one. Held in memory, so each server instance has its own.
 */
export function createPacing(now: () => number = Date.now) {
  const restingUntil: Record<Source, number> = { reader: 0, archive: 0 };
  const recent: Record<Source, number[]> = { reader: [], archive: [] };
  return {
    /** Whether the source may be asked now. A yes counts as one request. */
    take(source: Source): boolean {
      recent[source] = recent[source].filter(at => now() - at < 60_000);
      if (now() < restingUntil[source] || recent[source].length >= A_MINUTE[source]) return false;
      recent[source].push(now());
      return true;
    },
    answered(source: Source, status: number, retryAfter?: string): void {
      if (status !== 429 && !(status === 503 && retryAfter)) return;
      const told = /^\d+$/.test(retryAfter ?? '') ? Number(retryAfter) * 1000 : Date.parse(retryAfter ?? '') - now();
      // A new wait may lengthen the one already running, never shorten it.
      restingUntil[source] = Math.max(restingUntil[source], now() + Math.min(LONGEST_COOLING_MS, told > 0 ? told : DEFAULT_COOLING_MS));
    },
  };
}
