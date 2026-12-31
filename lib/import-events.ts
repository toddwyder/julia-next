// What is recorded when an import ends: by the server for every page it is asked for, and by the
// Import screen for every pasted link that gave no recipe, whether or not the server was reached.
import type { PageResult } from './fetch-recipe-page.ts';
import { importProblem } from './import-review.js';
import type { RecipeEvent } from './recipe-events.ts';

/** What the screen says for an import's answer, naming the site of `link` where it speaks of one. */
export function problemFor(status: string, pressed?: 'page' | 'no-page', link?: string) {
  const problem = wordsFor(status, pressed);
  if (!link) return problem;
  const site = new URL(link).hostname.replace(/^www\./, '');
  return { ...problem, text: problem.text.replace(/th(?:is|at) site/i, site) };
}

function wordsFor(status: string, pressed?: 'page' | 'no-page') {
  if (pressed === 'page' && status === 'no-recipe') return { ...importProblem('no-recipe'), text: 'Julia got the page from your browser, but could not pick out a recipe on it.' };
  if (status !== 'blocked') return importProblem(status);
  // Whoever pressed the button is not told to press it: what went wrong is that the page did not arrive.
  if (pressed) return { ...importProblem('blocked'), text: 'The page did not come across from your browser, and this site blocks links.', how: 'Make the button again in Settings, under Browser button, then press it once the recipe has finished loading.' };
  return { ...importProblem('blocked'), text: 'This site blocks links.', how: 'On a computer, open the recipe page and press the Send to Julia button. You get the button in Settings, under Browser button.' };
}

/**
 * The screen's report of a pasted link that gave no recipe. `ended` is the status it showed. Only
 * `failed`, and a request that was never answered, are Julia's own fault; the rest she refused or could not get, and said so.
 */
export const importEvent = (ended: string): RecipeEvent =>
  ({ action: 'import', outcome: ended === 'failed' || ended === 'request-failed' ? 'failed' : 'turned-away', code: ended });

/** The screen's report of a pasted text whose amounts had lost a space (`lost-space.ts`): how many, never the words. */
export const spacesEvent = (count: number): RecipeEvent => ({ action: 'import', outcome: 'ok', code: 'lost-space', count });

export type Ended = { status: string; via?: string; tried?: string; sent?: { page: number; jsonld: number }; draft?: { ingredients?: string; steps?: string; lostSpaces?: number } };

const countLines = (text = '') => text.split('\n').filter(line => line.trim() !== '').length;

/** The server's event: the outcome, which source had the recipe, what the archive said, what a browser sent, the time and its counts. */
export const importLog = (ended: Ended | PageResult, ms: number) => {
  const { status, via, tried, draft, sent } = ended as Ended;
  return {
    outcome: status, ...(via ? { via } : {}), ...(tried ? { tried } : {}), ...sent, ms,
    ...(draft ? { ingredients: countLines(draft.ingredients), steps: countLines(draft.steps) } : {}),
    ...(draft?.lostSpaces ? { lostSpaces: draft.lostSpaces } : {}),
  };
};
