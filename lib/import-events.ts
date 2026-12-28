// What is recorded when an import ends: by the server for every page it is asked for, and by the
// Import screen for every pasted link that gave no recipe, whether or not the server was reached.
import type { PageResult } from './fetch-recipe-page.ts';
import { importProblem } from './import-review.js';
import { readerKeyRefused } from './reader-key.ts';
import type { RecipeEvent } from './recipe-events.ts';

/** What the screen says for an import's answer. */
export function problemFor(status: string) {
  if (status !== 'reader-refused') return importProblem(status);
  // The reader turned Julia down, so whether the site would have been read is not known. The way
  // forward is the same as for a site that blocks her: paste the recipe.
  return { ...importProblem('blocked'), text: 'Julia could not read this recipe just now, because the service she uses for some sites is turning her away.' };
}

/**
 * The screen's report of a pasted link that gave no recipe. `ended` is the status it showed. Only
 * `failed` is Julia's own fault; the rest she refused or could not get, and said so.
 */
export const importEvent = (ended: string): RecipeEvent =>
  ({ action: 'import', outcome: ended === 'failed' ? 'failed' : 'turned-away', code: ended });

export type Ended = { status: string; via?: string; tried?: string; draft?: { ingredients?: string; steps?: string } };

const countLines = (text = '') => text.split('\n').filter(line => line.trim() !== '').length;

/** The server's event: the outcome, which source had the recipe, what the others said, the time and two counts. */
export const importLog = ({ status, via, tried, draft }: Ended | PageResult, ms: number) => ({
  outcome: status, ...(via ? { via } : {}), ...(tried ? { tried } : {}), ms,
  ...(draft ? { ingredients: countLines(draft.ingredients), steps: countLines(draft.steps) } : {}),
});

/** A key the reader no longer takes is ours to fix, so it is sent to Sentry. */
export const importAlert = (tried: string | undefined): Error | null =>
  readerKeyRefused(tried) ? new Error('julia-next: the reader service refused Julia’s key') : null;
