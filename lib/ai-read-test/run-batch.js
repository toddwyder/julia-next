import { shownDetail } from './gemini.js';
import { ModelError, readRecipe } from './read-recipe.js';

const RETRY_WAITS = [3000, 8000, 16000];
// A request the service refuses outright will be refused for every recipe.
const REFUSED = new Set([400, 401, 403, 404]);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

const notRun = (recipe, reason, more) => ({ title: recipe.title, lines: recipe.lines.map(line => ({ line })), notRun: reason, ...more });

// Our own words for the page.
function plainReason({ status, blocked, noReply }) {
  if (blocked) return 'Google blocked this location';
  if (noReply) return 'Google did not answer';
  if (status === 429 || status >= 500) return 'Google said it is busy';
  if (status) return 'Google refused the request';
  return 'The reply was not readable';
}

/**
 * Reads recipes with at most `concurrency` in flight and `spacingMs` between
 * starts. A busy or failing service (429, 5xx) is retried with growing waits;
 * after that, or once `budgetMs` is spent, the recipe is marked not run. A
 * failure that is not a ModelError ends the run.
 */
export async function runBatch(recipes, askModel, { concurrency = 2, spacingMs = 6000, budgetMs = 55000, sleep = wait, now = Date.now } = {}) {
  const deadline = now() + budgetMs;
  const results = new Array(recipes.length);
  let next = 0;
  let nextStart = now();
  let refused = null;

  async function read(recipe) {
    for (let attempt = 0; ; attempt += 1) {
      const left = deadline - now();
      if (left < 3000) return notRun(recipe, 'The test ran out of time');
      try {
        return await readRecipe(recipe, askModel, { timeoutMs: Math.min(20000, left) });
      } catch (error) {
        // Something we did not expect may hold anything, the key included, so
        // only its name goes on.
        if (!(error instanceof ModelError)) throw Object.assign(new Error('The AI test run failed'), { name: String(error?.name) });
        const { status } = error;
        const busy = status === 429 || status >= 500;
        if (busy && attempt < RETRY_WAITS.length && now() + RETRY_WAITS[attempt] < deadline - 3000) {
          await sleep(RETRY_WAITS[attempt]);
          continue;
        }
        return notRun(recipe, plainReason(error), {
          // A request nobody answered has no status of Google's to show.
          detail: error.noReply ? undefined : shownDetail(error),
          ...(REFUSED.has(status) ? { refused: true } : {}),
        });
      }
    }
  }

  async function worker() {
    while (next < recipes.length) {
      const i = next;
      next += 1;
      const start = Math.max(now(), nextStart);
      nextStart = start + spacingMs;
      if (!refused && start > now() && start < deadline) await sleep(start - now());
      results[i] = refused ? notRun(recipes[i], refused.notRun, { detail: refused.detail, refused: true }) : await read(recipes[i]);
      if (results[i].refused) refused = results[i];
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, recipes.length) }, worker));
  return results;
}
