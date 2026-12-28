import { readBrowserPage } from './browser-page.ts';
import { fetchRecipePage, type PageResult } from './fetch-recipe-page.ts';
import { IMPORT_MS, type importDeadline } from './import-deadline.ts';
import { MAX_REQUEST_BYTES } from './web-clipper.ts';

const TOO_BIG = Symbol('too big');

type Asked = { url?: unknown; html?: unknown; jsonLd?: unknown };

/**
 * The request's JSON, `null` if it has none, `TOO_BIG` if it is over the limit,
 * or `undefined` if the signal fired first. In the last two the body is
 * cancelled, so nothing goes on reading it.
 */
async function readJson(request: Request, signal: AbortSignal): Promise<Asked | typeof TOO_BIG | null | undefined> {
  const reader = request.body?.getReader();
  if (!reader) return null;
  const cancel = () => { reader.cancel().catch(() => {}); };
  signal.addEventListener('abort', cancel, { once: true });
  try {
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (let part = await reader.read(); !part.done; part = await reader.read()) {
      size += part.value.byteLength;
      if (size > MAX_REQUEST_BYTES) { cancel(); return TOO_BIG; }
      chunks.push(part.value);
    }
    return signal.aborted ? undefined : JSON.parse(new TextDecoder().decode(Buffer.concat(chunks)));
  } catch {
    return signal.aborted ? undefined : null;
  } finally {
    signal.removeEventListener('abort', cancel);
  }
}

/** How much a browser sent: the page's length and the pieces of recipe data beside it. */
export type Sent = { page: number; jsonld: number };

const measure = ({ html, jsonLd }: Asked): Sent => ({ page: typeof html === 'string' ? html.length : 0, jsonld: Array.isArray(jsonLd) ? jsonLd.length : 0 });

/**
 * Reads an import request and its recipe page, all inside the import's deadline.
 * A request that brings the page with it is read as it is, and its address is
 * fetched only if the page holds no recipe, as when it was sent still loading.
 * When that fetch finds none either, the answer is about the page that was sent,
 * not about how the site treats Julia.
 */
export async function importFromRequest(request: Request, deadline: ReturnType<typeof importDeadline>, { allowLocalPages = false } = {}): Promise<(PageResult | { status: 'too-big'; draft?: undefined; via?: undefined; tried?: undefined }) & { sent?: Sent }> {
  const timeLeft = deadline.within(IMPORT_MS);
  if (!timeLeft) return { status: 'timeout' };
  // A body can stall on its way in, so reading it counts against the deadline too.
  const body = await readJson(request, AbortSignal.timeout(timeLeft));
  const totalLimitMs = deadline.within(16_000);
  if (body === undefined || !totalLimitMs) return { status: 'timeout' };
  if (body === TOO_BIG) return { status: 'too-big' };
  if (typeof body === 'object' && body && ('html' in body || 'jsonLd' in body)) {
    const sent = measure(body);
    const read = readBrowserPage(body);
    if (read.status !== 'no-recipe') return { ...read, sent };
    const fetched = await fetchRecipePage(body.url, { allowLocalPages, totalLimitMs });
    // Recipe data alone is not the page, so then the fetch's own answer stands.
    return fetched.status === 'recipe' || !sent.page ? { ...fetched, sent } : { ...read, ...(fetched.tried ? { tried: fetched.tried } : {}), sent };
  }
  return fetchRecipePage(body?.url, { allowLocalPages, totalLimitMs });
}
