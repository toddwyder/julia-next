import { browserMark } from '../automated-browser.ts';
import { sendAxiomEvent } from '../delivery-events.ts';
import { householdMemberStatus } from '../household-member.ts';
import { recipePreviewEnabled } from '../recipe-preview-mode.js';
import { isTestSite, vercelJob } from '../site.ts';
import { testTag } from '../test-events.ts';
import { countRead, readsPerDay } from './daily-cap.ts';
import { geminiModel, shownDetail } from './gemini.js';
import { keptUnits } from './kept-units.ts';
import { keptWeights } from './kept-amounts.ts';
import { ModelError, readRecipe } from './read-recipe.js';
import { readingFlags, wholeAmounts } from './whole-amounts.ts';
import { linesOf, MAX_LINES } from './shape.js';
import { standInModel } from './stand-in.js';

const MAX_INGREDIENTS_TEXT = 20_000;
const MAX_STEPS_TEXT = 40_000;
// The whole request, so that a field nobody reads cannot be large either.
const MAX_BODY_BYTES = 120_000;
const RETRY_WAITS = [2000, 5000];
// The route may run for 60 seconds; this leaves time to answer.
const BUDGET_MS = 50_000;
// Agents' reads stop at this share of the day's cap, so that the rest stays for the household.
const AGENT_SHARE = 0.8;
const TRY_MS = 40_000;
const BUSY_READING = 'Julia is already reading a recipe. Try again in a moment.';
const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

type Env = Record<string, string | undefined>;
type Text = { ingredients: string; steps: string };
type Timing = { sleep?: (ms: number) => Promise<unknown>; now?: () => number };
export type Model = (prompt: string, jsonSchema: object, options?: { timeoutMs?: number; signal?: AbortSignal }) => Promise<unknown>;
type Options = Timing & { env: Env; standIn?: Model; fetchImpl?: typeof fetch };
/** What a ModelError from the JavaScript reader may carry. */
type Facts = { status?: number; blocked?: boolean; noReply?: boolean; timedOut?: boolean; broken?: boolean; cancelled?: boolean };
type Event = { outcome: string; action?: string; ms?: number; ingredients?: number; steps?: number; flags?: number; weightsPutBack?: number; unitsPutBack?: number; status?: number };
/** `uncounted`: the day's count could not be kept, so the recipe was read without it. */
type Answer = { response: Response; event: Event | null; uncounted?: boolean };

// One reading at a time, so a second tab or a double press does not spend the
// allowance twice. The lock lives in this server instance's memory: it is a best
// effort, not a guarantee, because another instance has its own.
let running = false;

/**
 * Made-up answers: asked for by name, never where the AI key is set, and never
 * on a production deployment.
 */
export function standInAllowed(env: Env) {
  const local = env.NEXT_PUBLIC_FIREBASE_EMULATOR === '1' && env.VERCEL !== '1';
  return env.JULIA_AI_READ_FAKE === '1' && !env.GEMINI_API_KEY
    && env.VERCEL_ENV !== 'production' && env.VERCEL_TARGET_ENV !== 'production'
    && (local || recipePreviewEnabled(env));
}

/**
 * Whether this server may use a real AI key: the real Julia, the test site with its own key, or an
 * emulator run. A local or preview server cannot tell whose key it holds, so it may not.
 */
const mayAskAi = (env: Env) => env.NEXT_PUBLIC_FIREBASE_EMULATOR === '1' || isTestSite(env) || vercelJob(env) !== null;

const answer = (status: number, message: string): Answer => ({ response: Response.json({ message }, { status }), event: null });

// Our own words for a failure of the model, the status they are answered with
// and the word that is logged.
function failure({ status, blocked, noReply, timedOut, broken, cancelled }: Facts) {
  if (cancelled) return { outcome: 'cancelled', http: 499, message: 'The reading was cancelled.' };
  if (blocked) return { outcome: 'blocked', http: 502, message: 'Google does not let its AI be used from where the server is.' };
  if (timedOut) return { outcome: 'timeout', http: 504, message: 'The AI took too long to answer.' };
  if (noReply) return { outcome: 'no-reply', http: 502, message: 'The AI did not answer.' };
  if (status && (status === 429 || status >= 500)) return { outcome: 'busy', http: 503, message: 'The AI said it is busy. Try again in a minute.' };
  if (status) return { outcome: 'refused', http: 502, message: 'The AI service refused the request.' };
  return { outcome: 'broken', http: 502, message: broken ? 'The AI answer did not match the recipe, so none of it was used.' : 'The AI answer could not be used.' };
}

const gone = () => new ModelError('The caller went away', { cancelled: true });

/** `work`, given up at once if the caller goes away first. */
function unlessGone<T>(work: Promise<T>, signal: AbortSignal) {
  return new Promise<T>((resolve, reject) => {
    const leave = () => reject(gone());
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', leave));
    if (signal.aborted) leave();
    else signal.addEventListener('abort', leave, { once: true });
  });
}

async function ask(text: Text, model: Model, { signal, sleep = wait, now = Date.now }: Timing & { signal: AbortSignal }) {
  const deadline = now() + BUDGET_MS;
  for (let attempt = 0; ; attempt += 1) {
    if (signal.aborted) throw gone();
    try {
      return await unlessGone(readRecipe(text, model, { timeoutMs: Math.min(TRY_MS, deadline - now()), signal }), signal);
    } catch (error) {
      // Whatever the model made of being cut off, the caller leaving is why.
      if (signal.aborted) throw gone();
      // Anything else may hold anything, the key included, so it is not looked at.
      if (!(error instanceof ModelError)) throw new Error('The AI reading failed');
      const { status = 0 } = error as ModelError & Facts;
      const busy = status === 429 || status >= 500;
      if (!busy || attempt >= RETRY_WAITS.length || now() + RETRY_WAITS[attempt] >= deadline - 3000) throw error;
      await unlessGone(sleep(RETRY_WAITS[attempt]), signal);
    }
  }
}

/** The request body as text, or null when it is over the cap, having read no further. */
async function cappedBody(request: Request) {
  if (Number(request.headers.get('content-length')) > MAX_BODY_BYTES) return null;
  const chunks = [];
  let size = 0;
  for await (const chunk of request.body ?? []) {
    size += chunk.byteLength;
    if (size > MAX_BODY_BYTES) return null;
    chunks.push(chunk);
  }
  return new Blob(chunks).text();
}

/** The two texts to read, or null. */
function requestedText(sent: string): Text | null {
  let body = null;
  try { body = JSON.parse(sent); } catch {}
  const { ingredients, steps } = body ?? {};
  const fits = (text: unknown, max: number): text is string => typeof text === 'string' && text.length <= max && linesOf(text).length <= MAX_LINES;
  return fits(ingredients, MAX_INGREDIENTS_TEXT) && fits(steps, MAX_STEPS_TEXT) && linesOf(ingredients).length
    ? { ingredients, steps } : null;
}

async function handle(request: Request, { env, standIn = standInModel, fetchImpl, ...timing }: Options): Promise<Answer> {
  const preview = recipePreviewEnabled(env);
  const member = preview ? null : await householdMemberStatus(request);
  if (member && member.status !== 200) return { response: new Response(null, { status: member.status }), event: null };
  const demo = standInAllowed(env);
  if (!demo && !env.GEMINI_API_KEY) return answer(503, 'The AI key is not set up on the server (GEMINI_API_KEY is missing).');
  // A preview asks nobody to sign in, so it must never spend the household's key.
  if (preview && !demo) return answer(403, 'The real AI runs only on the live site, signed in as the household.');
  // A caller that brings its own `fetchImpl` reaches no AI.
  if (!demo && !fetchImpl && !mayAskAi(env)) {
    return {
      response: Response.json({ message: 'Refused: this server is not the real Julia, the test site or an emulator run, so it may not use an AI key.' }, { status: 403 }),
      event: { action: 'refused', outcome: 'not-allowed', status: 403 },
    };
  }
  const sent = await cappedBody(request);
  if (sent === null) return answer(413, 'That is too much text for Julia to read at once.');
  const text = requestedText(sent);
  if (!text) return answer(400, `There is nothing Julia can send: it needs ingredient lines, and no more than ${MAX_LINES} lines in each box.`);
  if (running) return answer(429, BUSY_READING);

  const started = Date.now();
  const counted = () => ({ ms: Date.now() - started, ingredients: linesOf(text.ingredients).length, steps: linesOf(text.steps).length });
  running = true;
  let uncounted = false;
  try {
    // An agent's reading: the test account's, or one on live-check's preview.
    const agent = member?.test === true || vercelJob(env) === 'live-check';
    const all = readsPerDay(env);
    const limit = agent ? Math.ceil(all * AGENT_SHARE) : all;
    // Stopped short of the day's cap, not at it.
    const keptBack = limit < all;
    // The stand-in asks no AI, so it is not counted. A limit of 0 stops it too, which
    // is how the message can be looked at on a preview.
    const taken = limit === 0 ? 'reached' : demo ? null : await countRead(request, limit, timing.now?.() ?? started);
    if (taken === 'gone') throw gone();
    if (taken === 'contended') return answer(429, BUSY_READING);
    if (taken === 'reached') {
      const message = keptBack
        ? 'Today’s reading limit for agents is reached. The rest is kept for the household.'
        : 'Today’s reading limit is reached. Try again tomorrow.';
      return {
        response: Response.json({ message }, { status: 429 }),
        event: { outcome: keptBack ? 'agent-limit' : 'daily-limit', ...counted() },
      };
    }
    // The household reads on when the day's count cannot be kept. An agent never does.
    if (taken === 'uncounted' && agent) {
      return {
        response: Response.json({ message: 'Julia could not count today’s readings, so she did not read this one. Try again in a moment.' }, { status: 503 }),
        event: { outcome: 'uncounted', ...counted() },
      };
    }
    uncounted = taken === 'uncounted';
    const model: Model = demo ? standIn : geminiModel({ apiKey: env.GEMINI_API_KEY, model: env.GEMINI_MODEL || undefined, fetchImpl });
    const read = await ask(text, model, { ...timing, signal: request.signal });
    const kept = keptWeights(wholeAmounts(read.reading, text.ingredients), text.ingredients);
    const { weightsPutBack } = kept;
    const { reading, unitsPutBack } = keptUnits(kept.reading, text.ingredients);
    const flags = readingFlags(reading, text);
    return {
      response: Response.json({ reading, flags, standIn: demo }),
      event: { outcome: 'ok', flags: flags.length, weightsPutBack, unitsPutBack, ...counted() },
      uncounted,
    };
  } catch (error) {
    if (!(error instanceof ModelError)) throw error;
    const { outcome, http, message } = failure(error as ModelError & Facts);
    const detail = shownDetail(error as ModelError & { status: number; word: string });
    return {
      response: Response.json({ message: detail ? `${message} Google's answer: ${detail}.` : message }, { status: http }),
      event: { outcome, ...counted() },
      uncounted,
    };
  } finally {
    running = false;
  }
}

/** What to log for an answer: its own event, or that it was refused before the AI was asked. */
export function loggedEvent({ response, event }: Pick<Answer, 'response' | 'event'>): Event | null {
  if (event || response.ok) return event;
  return { action: 'refused', outcome: response.status < 500 ? 'turned-away' : 'failed', status: response.status };
}

// A log that throws must never change an answer.
function quietly(log: () => void) {
  try { log(); } catch {}
}

/** Records one reading's outcome, counts and time. It never throws. */
export async function logReading(event: Event, userAgent: unknown, options?: Parameters<typeof sendAxiomEvent>[3]) {
  try {
    const marked = { ...event, ...browserMark(userAgent) };
    const axiom = await sendAxiomEvent('julia-next.recipe-reading', ['outcome', 'action', 'status', 'ms', 'ingredients', 'steps', 'flags', 'weightsPutBack', 'unitsPutBack', 'commit', 'test', 'browser'], { ...marked, commit: process.env.VERCEL_GIT_COMMIT_SHA, ...testTag() }, options);
    console.info(JSON.stringify({ event: 'julia-next.recipe-reading', ...marked, axiom: axiom.status }));
  } catch {}
}

/**
 * Reads one recipe's words with the AI. `event` is what may be logged: an
 * outcome, counts and a time, never the words or the key.
 * It never throws: an exception would reach Next's error hook and Sentry, and
 * could carry the key there.
 */
export async function handleRecipeReading(request: Request, options: Options): Promise<Answer> {
  try {
    return await handle(request, options);
  } catch {
    quietly(() => {
      const { browser } = browserMark(request.headers.get('user-agent'));
      console.error(browser ? `recipe-reading failed browser=${browser}` : 'recipe-reading failed');
    });
    return { response: Response.json({ message: 'The reading failed on the server.' }, { status: 500 }), event: { outcome: 'failed' } };
  }
}
