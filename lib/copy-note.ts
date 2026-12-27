/** The words around the site's name on the review screen's "From" line. */
export function copyNote(copy: unknown): { before: string; after: string } {
  const { from, captured } = (copy ?? {}) as { from?: unknown; captured?: unknown };
  if (from === 'reader') return { before: 'From ', after: ', read through the Jina Reader service' };
  if (from !== 'archive') return { before: 'From ', after: '' };
  const day = typeof captured === 'string' ? /^(\d{4})(\d\d)(\d\d)/.exec(captured) : null;
  const when = day && new Date(Date.UTC(Number(day[1]), Number(day[2]) - 1, Number(day[3])))
    .toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  return { before: 'From a saved copy of ', after: when ? ` (captured ${when})` : '' };
}
