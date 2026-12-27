import { fetchRecipePage, type PageResult } from './fetch-recipe-page.ts';
import { IMPORT_MS, type importDeadline } from './import-deadline.ts';

/**
 * The request's JSON, `null` if it has none, or `undefined` if the signal fired
 * first. The body is then cancelled, so nothing goes on reading it.
 */
async function readJson(request: Request, signal: AbortSignal): Promise<{ url?: unknown } | null | undefined> {
  const reader = request.body?.getReader();
  if (!reader) return null;
  const cancel = () => { reader.cancel().catch(() => {}); };
  signal.addEventListener('abort', cancel, { once: true });
  try {
    const chunks: Uint8Array[] = [];
    for (let part = await reader.read(); !part.done; part = await reader.read()) chunks.push(part.value);
    return signal.aborted ? undefined : JSON.parse(new TextDecoder().decode(Buffer.concat(chunks)));
  } catch {
    return signal.aborted ? undefined : null;
  } finally {
    signal.removeEventListener('abort', cancel);
  }
}

/** Reads the link out of an import request and its page, all inside the import's deadline. */
export async function importFromRequest(request: Request, deadline: ReturnType<typeof importDeadline>, { allowLocalPages = false } = {}): Promise<PageResult> {
  const timeLeft = deadline.within(IMPORT_MS);
  if (!timeLeft) return { status: 'timeout' };
  // A body can stall on its way in, so reading it counts against the deadline too.
  const body = await readJson(request, AbortSignal.timeout(timeLeft));
  const totalLimitMs = deadline.within(16_000);
  if (body === undefined || !totalLimitMs) return { status: 'timeout' };
  return fetchRecipePage(body?.url, { allowLocalPages, totalLimitMs });
}
