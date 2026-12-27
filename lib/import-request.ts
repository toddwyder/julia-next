import { fetchRecipePage, type PageResult } from './fetch-recipe-page.ts';
import type { importDeadline } from './import-deadline.ts';

/** Reads the link out of an import request and its page, all inside the import's deadline. */
export async function importFromRequest(request: Request, deadline: ReturnType<typeof importDeadline>, { allowLocalPages = false } = {}): Promise<PageResult> {
  // A body can stall on its way in, so reading it counts against the deadline too.
  const body = await deadline.hold<{ url?: unknown } | null>(request.json().catch(() => null));
  const totalLimitMs = deadline.within(16_000);
  if (body === undefined || !totalLimitMs) return { status: 'timeout' };
  return fetchRecipePage(body?.url, { allowLocalPages, totalLimitMs });
}
