import { householdMemberStatus } from '../household-member.js';
import { recipePreviewEnabled } from '../recipe-preview-mode.js';
import { demoModel } from './demo-model.js';
import { geminiModel } from './gemini.js';
import { countLines } from './read-recipe.js';
import { runBatch } from './run-batch.js';

// One run at a time, so a second tab or a double press does not spend the free
// allowance twice. The lock lives in this server instance's memory: it is a best
// effort, not a guarantee, because another instance has its own.
let running = false;

/**
 * The browser says only which part of the sample to run; the recipe text is the
 * server's own. `event` is what may be logged: an outcome, counts and a time.
 * `fakeModel` is the stand-in a local demo uses; tests pass their own.
 * It never throws: an exception would reach Next's error hook and Sentry, and
 * could carry the key there.
 * @returns {Promise<{ response: Response, event: object | null }>}
 */
export async function handleAiReadTest(request, options) {
  try {
    return await handle(request, options);
  } catch (error) {
    console.error('ai-read-test failed', String(error?.name));
    return { response: Response.json({ message: 'The test failed on the server.' }, { status: 500 }), event: null };
  }
}

async function handle(request, { env, sample, fakeModel = demoModel }) {
  const preview = recipePreviewEnabled(env);
  if (!preview) {
    const status = await householdMemberStatus(request);
    if (status !== 200) return { response: new Response(null, { status }), event: null };
  }
  const started = Date.now();
  // Made-up answers, for a local demo only: never on a Vercel deployment, and
  // never where the AI key is set, as it always is on the live site.
  const demo = preview && env.VERCEL !== '1' && env.JULIA_AI_READ_FAKE === '1' && !env.GEMINI_API_KEY;
  if (!demo && !env.GEMINI_API_KEY) {
    return {
      response: Response.json({ message: 'The AI key is not set up on the server (GEMINI_API_KEY is missing), so the test cannot run.' }, { status: 503 }),
      event: null,
    };
  }
  // A preview asks nobody to sign in, so it must never spend the household's key.
  if (preview && !demo) {
    return {
      response: Response.json({ message: 'The real AI runs only on the live site, signed in as the household.' }, { status: 403 }),
      event: null,
    };
  }
  const { from, count } = await request.json().then(body => body ?? {}, () => ({}));
  if (!Number.isInteger(from) || !Number.isInteger(count) || from < 0 || count < 1 || from + count > sample.length) {
    return {
      response: Response.json({ message: `The request must say which recipes to run: "from" and "count", within the ${sample.length} in the sample.` }, { status: 400 }),
      event: null,
    };
  }
  if (running) {
    return { response: Response.json({ message: 'A run is already going. Wait for it to finish.' }, { status: 429 }), event: null };
  }
  running = true;
  const model = env.GEMINI_MODEL || 'gemini-flash-latest';
  let results;
  try {
    const askModel = demo ? fakeModel : geminiModel({ apiKey: env.GEMINI_API_KEY, model });
    results = await runBatch(sample.slice(from, from + count), askModel, demo ? { spacingMs: 0 } : {});
  } finally {
    running = false;
  }

  const read = results.filter(recipe => !recipe.notRun);
  const lines = read.flatMap(recipe => recipe.lines);
  const skipped = results.length - read.length;
  return {
    response: Response.json({ total: sample.length, model: demo ? null : model, demo, results }),
    event: {
      outcome: !skipped ? 'ok' : read.length ? 'partial' : 'failed', ms: Date.now() - started,
      recipes: read.length, lines: lines.length, flagged: countLines(read).flagged, notRun: skipped,
    },
  };
}
