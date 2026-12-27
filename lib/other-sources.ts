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

const TRACKING = /^(?:utm_.*|fbclid|gclid|msclkid|mc_cid|mc_eid)$/i;
const meaningful = (url: URL) => [...url.searchParams].filter(([name]) => !TRACKING.test(name));
const bare = (hostname: string) => hostname.replace(/^www\./, '');

// "best-guacamole-recipe" names a page; "recipe.php", "view-recipe" and "10813" do not.
const GENERIC = /^(?:recipes?|view|show|detail|details|print|page|display|index)$/i;
const hasSlug = (url: URL) => url.pathname.split('/').some(segment => {
  const words = segment.replace(/\.\w{2,5}$/, '').split(/[-_+]/).filter(word => /\p{L}{2}/u.test(word));
  return words.filter(word => !GENERIC.test(word)).length >= 2;
});

/**
 * What another source is told about a page: its host and path, never a sign-in,
 * query or fragment, any of which can carry someone's share token. `null` when
 * the page may not be asked about, or cannot be told apart without its query.
 */
export function requestsFor(page: URL, skip = HOSTS_NEVER_ASKED_ELSEWHERE): { address: string; reader: string; listing: string } | null {
  const host = bare(page.hostname);
  if (skip.some(skipped => host === skipped || host.endsWith(`.${skipped}`))) return null;
  if (meaningful(page).length && !hasSlug(page)) return null;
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
      restingUntil[source] = now() + Math.min(LONGEST_COOLING_MS, told > 0 ? told : DEFAULT_COOLING_MS);
    },
  };
}
