import { householdMemberStatus } from '../household-member.js';
import { recipePreviewEnabled } from '../recipe-preview-mode.js';
import { geminiModel, shownDetail } from './gemini.js';
import { ModelError, readRecipe } from './read-recipe.js';
import { linesOf, MAX_LINES } from './shape.js';
import { standInModel } from './stand-in.js';

const MAX_INGREDIENTS_TEXT = 20_000;
const MAX_STEPS_TEXT = 40_000;
const RETRY_WAITS = [2000, 5000];
// The route may run for 60 seconds; this leaves time to answer.
const BUDGET_MS = 50_000;
const TRY_MS = 30_000;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

// One reading at a time, so a second tab or a double press does not spend the
// allowance twice. The lock lives in this server instance's memory: it is a best
// effort, not a guarantee, because another instance has its own.
let running = false;

/**
 * Made-up answers: asked for by name, never where the AI key is set, and never
 * on a production deployment.
 */
export function standInAllowed(env) {
  const local = env.NEXT_PUBLIC_FIREBASE_EMULATOR === '1' && env.VERCEL !== '1';
  return env.JULIA_AI_READ_FAKE === '1' && !env.GEMINI_API_KEY
    && env.VERCEL_ENV !== 'production' && env.VERCEL_TARGET_ENV !== 'production'
    && (local || recipePreviewEnabled(env));
}

const answer = (status, message) => ({ response: Response.json({ message }, { status }), event: null });

// Our own words for a failure of the model, the status they are answered with
// and the word that is logged.
function failure({ status, blocked, noReply, timedOut, broken }) {
  if (blocked) return { outcome: 'blocked', http: 502, message: 'Google does not let its AI be used from where the server is.' };
  if (timedOut) return { outcome: 'timeout', http: 504, message: 'The AI took too long to answer.' };
  if (noReply) return { outcome: 'no-reply', http: 502, message: 'The AI did not answer.' };
  if (status === 429 || status >= 500) return { outcome: 'busy', http: 503, message: 'The AI said it is busy. Try again in a minute.' };
  if (status) return { outcome: 'refused', http: 502, message: 'The AI service refused the request.' };
  return { outcome: 'broken', http: 502, message: broken ? 'The AI answer did not match the recipe, so none of it was used.' : 'The AI answer could not be used.' };
}

async function ask(text, model, { sleep = wait, now = Date.now }) {
  const deadline = now() + BUDGET_MS;
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await readRecipe(text, model, { timeoutMs: Math.min(TRY_MS, deadline - now()) });
    } catch (error) {
      // Anything else may hold anything, the key included, so it is not looked at.
      if (!(error instanceof ModelError)) throw new Error('The AI reading failed');
      const busy = error.status === 429 || error.status >= 500;
      if (!busy || attempt >= RETRY_WAITS.length || now() + RETRY_WAITS[attempt] >= deadline - 3000) throw error;
      await sleep(RETRY_WAITS[attempt]);
    }
  }
}

/** The two texts to read, or null. */
async function requestedText(request) {
  const body = await request.json().catch(() => null);
  const { ingredients, steps } = body ?? {};
  const fits = (text, max) => typeof text === 'string' && text.length <= max && linesOf(text).length <= MAX_LINES;
  return fits(ingredients, MAX_INGREDIENTS_TEXT) && fits(steps, MAX_STEPS_TEXT) && linesOf(ingredients).length
    ? { ingredients, steps } : null;
}

async function handle(request, { env, standIn = standInModel, fetchImpl, ...timing }) {
  const preview = recipePreviewEnabled(env);
  if (!preview) {
    const status = await householdMemberStatus(request);
    if (status !== 200) return { response: new Response(null, { status }), event: null };
  }
  const demo = standInAllowed(env);
  if (!demo && !env.GEMINI_API_KEY) return answer(503, 'The AI key is not set up on the server (GEMINI_API_KEY is missing).');
  // A preview asks nobody to sign in, so it must never spend the household's key.
  if (preview && !demo) return answer(403, 'The real AI runs only on the live site, signed in as the household.');
  const text = await requestedText(request);
  if (!text) return answer(400, `There is nothing Julia can send: it needs ingredient lines, and no more than ${MAX_LINES} lines in each box.`);
  if (running) return answer(429, 'Julia is already reading a recipe. Try again in a moment.');

  const started = Date.now();
  const counted = () => ({ ms: Date.now() - started, ingredients: linesOf(text.ingredients).length, steps: linesOf(text.steps).length });
  running = true;
  try {
    const model = demo ? standIn : geminiModel({ apiKey: env.GEMINI_API_KEY, model: env.GEMINI_MODEL || undefined, fetchImpl });
    const { reading, flags } = await ask(text, model, timing);
    return {
      response: Response.json({ reading, flags, standIn: demo }),
      event: { outcome: 'ok', flags: flags.length, ...counted() },
    };
  } catch (error) {
    if (!(error instanceof ModelError)) throw error;
    const { outcome, http, message } = failure(error);
    const detail = shownDetail(error);
    return {
      response: Response.json({ message: detail ? `${message} Google's answer: ${detail}.` : message }, { status: http }),
      event: { outcome, ...counted() },
    };
  } finally {
    running = false;
  }
}

/**
 * Reads one recipe's words with the AI. `event` is what may be logged: an
 * outcome, counts and a time, never the words or the key.
 * It never throws: an exception would reach Next's error hook and Sentry, and
 * could carry the key there.
 * @returns {Promise<{ response: Response, event: object | null }>}
 */
export async function handleRecipeReading(request, options) {
  try {
    return await handle(request, options);
  } catch {
    console.error('recipe-reading failed');
    return { response: Response.json({ message: 'The reading failed on the server.' }, { status: 500 }), event: { outcome: 'failed' } };
  }
}
