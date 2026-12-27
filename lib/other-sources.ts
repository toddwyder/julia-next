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

// What may go to another source is listed here; everything else stays with the site.
// The only query keys a link may carry, and they are dropped before it is sent on.
const TRACKING = new Set(['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'fbclid', 'gclid', 'mc_cid', 'mc_eid']);
// No "%", so nothing encoded can hide what a part of the path says.
const PLAIN_PATH = /^[A-Za-z0-9._~/-]*$/;
// A part of a path that names someone's way in, or comes just before it.
const PRIVATE_PART = /^(?:share|shared|s|invite|private|t|u|token|auth|key|session)$/i;
const LONGEST_PART = 80;
const LONG = 16;
// Years and most recipe numbers are this many digits or fewer. A longer number could be an access code.
const LONGEST_NUMBER = 6;
// chefkoch.de numbers its recipes at 10 to 19 digits and refuses Julia, so those pages are named here.
const NUMBERED_RECIPES: Record<string, RegExp> = { 'chefkoch.de': /^\/rezepte\/\d{10,19}\// };
// "www", "cooking", "de": a subdomain that is anything but a short word could be someone's own.
const PLAIN_SUBDOMAIN = /^[a-z]{1,8}$/;
// In "kitchen.co.uk" the name the site registered is the third label from the end.
const SECOND_LEVEL = /^(?:co|com|net|org|ac|gov|edu)$/;
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
// A part of a readable address: a word written the way words are, or a number, "30min", "2nd".
const WORD = /^(?:[A-Z]?[a-z]+|[A-Z]+)$/;
const NUMBER = /^\d+(?:st|nd|rd|th|x|g|ml|min|mins|minute|hour|day|inch|ingredient|cup|step)?$/i;
// A word of any length has a vowel; a run of random letters often has none.
const readable = (part: string) => NUMBER.test(part) || (WORD.test(part) && (part.length < 4 || /[aeiouy]/i.test(part)));

const bare = (hostname: string) => hostname.replace(/^www\./, '');
const key = (pair: string) => pair.split('=', 1)[0];

/** An https address with no sign-in, split as it is written: nothing resolved or decoded. */
function written(address: string): { host: string; path: string; query: string[] } | null {
  const found = /^https:\/\/([A-Za-z0-9._-]+)(?::443)?(\/[^?#]*)?(?:\?([^#]*))?(?:#.*)?$/i.exec(address.trim());
  if (!found) return null;
  const [, host, path = '/', query = ''] = found;
  return { host: host.toLowerCase(), path, query: query ? query.split('&') : [] };
}

/** Whether a segment could be a secret: long, and not words and numbers a person could read out. */
function opaque(segment: string): boolean {
  const name = segment.replace(/\.[a-z]{2,5}$/i, '');
  if (UUID.test(name)) return true;
  if (name.length < LONG || /^\d+$/.test(name)) return false;
  const parts = name.split(/[-_]+/).filter(Boolean);
  // One unbroken run this long is not taken for a word.
  return parts.length < 2 || !parts.every(readable);
}

/** A number too long to be a year or a recipe number, with no word beside it to say what it is. */
function longNumber(segment: string): boolean {
  const name = segment.replace(/\.[a-z]{2,5}$/i, '');
  return name.replace(/\D/g, '').length > LONGEST_NUMBER && !name.split(/[-_.~]+/).some(part => part.length > 2 && WORD.test(part));
}

const plainPart = (segment: string) => segment !== '.' && segment !== '..' && segment.length <= LONGEST_PART
  && !PRIVATE_PART.test(segment) && !opaque(segment) && !longNumber(segment);

function plainHost(host: string): boolean {
  const labels = host.split('.');
  const [second = '', last = ''] = labels.slice(-2);
  const registered = last.length === 2 && SECOND_LEVEL.test(second) ? 3 : 2;
  // A last label that is a number is an IP address.
  return /^[a-z]/.test(last) && labels.slice(0, -registered).every(label => PLAIN_SUBDOMAIN.test(label));
}

/** Whether a link is plain enough to show to someone other than its own site. */
function mayBeShown(address: string): boolean {
  const parts = written(address);
  if (!parts) return false;
  const keys = parts.query.map(key);
  const numbered = NUMBERED_RECIPES[bare(parts.host)];
  const path = numbered ? parts.path.replace(numbered, '/rezepte/') : parts.path;
  return plainHost(parts.host) && PLAIN_PATH.test(parts.path) && path.split('/').every(plainPart)
    && keys.every(name => TRACKING.has(name)) && new Set(keys).size === keys.length;
}

/**
 * What another source is told about a page: its host and path, never a query or
 * fragment. `null` when the page may not be asked about: its host is skipped, or
 * the link as pasted or the page it led to is not plainly a public page's.
 */
export function requestsFor(pasted: string, page?: URL, skip = HOSTS_NEVER_ASKED_ELSEWHERE): { address: string; reader: string; listing: string } | null {
  if (!mayBeShown(pasted) || (page && !mayBeShown(page.href))) return null;
  const url = page ?? new URL(pasted.trim());
  const host = bare(url.hostname);
  if (skip.some(skipped => host === skipped || host.endsWith(`.${skipped}`))) return null;
  const address = `https://${url.host}${url.pathname}`;
  return { address, reader: `${READER}${address}`, listing: `${ARCHIVE_INDEX}?url=${encodeURIComponent(address)}` };
}

/** One page, however it was written: scheme, "www.", a last slash and tracking marks aside. */
function pageKey(address: string): string | null {
  let url: URL;
  try { url = new URL(address); } catch { return null; }
  const port = ['', '80', '443'].includes(url.port) ? '' : url.port;
  const query = [...url.searchParams].filter(([name]) => !TRACKING.has(name));
  return `${bare(url.hostname)}:${port}${url.pathname.replace(/\/+$/, '')}?${query.map(String).sort().join('&')}`;
}

const attribute = (tag: string, name: string) => {
  const found = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i').exec(tag);
  return found ? (found[1] ?? found[2] ?? found[3]).replaceAll('&amp;', '&') : null;
};

/** What a page's address says it is: its host, path and query, "www.", a last slash and tracking marks aside. */
function identity(address: string): string | null {
  const parts = written(address);
  return parts && `${bare(parts.host)}${parts.path.replace(/\/+$/, '')}?${parts.query.filter(pair => !TRACKING.has(key(pair))).join('&')}`;
}

// One piece of markup at a time, so a "<!--" inside a script, or a "<script>"
// inside a comment or an attribute, is not taken for one. Every branch can end
// at the end of the page, so a broken page is still read once through.
const MARKUP = /<!--(?:-?>|[\s\S]*?(?:--!?>|$))|<[!?][^>]*(?:>|$)|<(\/?)([a-z][^\s/>]*)(?:=\s*"[^"]*(?:"|$)|=\s*'[^']*(?:'|$)|=(?!\s*["'])|[^>=])*(?:>|$)/gi;
// What these hold is text, not tags.
const HOLDS_TEXT = /^(?:script|style|textarea|title|xmp|iframe|noembed|noframes|noscript)$/;

/** The `link` and `meta` tags a browser would act on: none from a comment, a script or a template. */
function liveTags(html: string): string[] {
  const markup = new RegExp(MARKUP);
  const tags: string[] = [];
  let templates = 0;
  for (let found = markup.exec(html); found; found = markup.exec(html)) {
    const [tag, closing, written] = found;
    const name = written?.toLowerCase();
    if (!name) continue;
    if (name === 'template') {
      templates = Math.max(0, templates + (closing ? -1 : 1));
    } else if (!closing && HOLDS_TEXT.test(name)) {
      const end = new RegExp(`</${name}(?=[\\s/>])`, 'gi');
      end.lastIndex = markup.lastIndex;
      markup.lastIndex = end.exec(html)?.index ?? html.length;
    } else if (!closing && !templates && (name === 'link' || name === 'meta')) {
      tags.push(tag);
    }
  }
  return tags;
}

/**
 * Whether a fetched page says it is the page that was asked for: its canonical
 * link, or failing that its `og:url`, is that address written in full. A page
 * that declares neither, a relative one or two that disagree is not believed.
 */
export function namesPage(html: string, address: string): boolean {
  const tags = liveTags(html);
  const declared = (kind: string, is: string, holds: string) => tags
    .filter(tag => attribute(tag, kind)?.toLowerCase() === is).map(tag => attribute(tag, holds) ?? '');
  const canonical = declared('rel', 'canonical', 'href');
  const named = canonical.length ? canonical : declared('property', 'og:url', 'content');
  return named.length > 0 && named.every(value => identity(value) !== null && identity(value) === identity(address));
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
