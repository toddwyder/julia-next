import { householdMemberStatus } from '../household-member.js';
import { recipePreviewEnabled } from '../recipe-preview-mode.js';
import { demoModel } from './demo-model.js';
import { geminiModel } from './gemini.js';
import { runBatch } from './run-batch.js';

const MOST_RECIPES = 25;

/**
 * The browser says only which part of the sample to run; the recipe text is the
 * server's own. `event` is what may be logged: an outcome, counts and a time.
 * @returns {Promise<{ response: Response, event: object | null }>}
 */
export async function handleAiReadTest(request, { env, sample }) {
  const preview = recipePreviewEnabled(env);
  if (!preview) {
    const status = await householdMemberStatus(request);
    if (status !== 200) return { response: new Response(null, { status }), event: null };
  }
  const started = Date.now();
  // Made-up answers, for a local demo only: never on a Vercel deployment.
  const demo = preview && env.VERCEL !== '1' && env.JULIA_AI_READ_FAKE === '1';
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
  const body = await request.json().catch(() => null);
  const from = Number.isInteger(body?.from) && body.from >= 0 ? body.from : 0;
  const count = Number.isInteger(body?.count) && body.count > 0 ? Math.min(body.count, MOST_RECIPES) : MOST_RECIPES;
  const model = env.GEMINI_MODEL || 'gemini-flash-latest';
  const askModel = demo ? demoModel : geminiModel({ apiKey: env.GEMINI_API_KEY, model });
  const results = await runBatch(sample.slice(from, from + count), askModel, demo ? { spacingMs: 0 } : {});

  const read = results.filter(recipe => !recipe.notRun);
  const lines = read.flatMap(recipe => recipe.lines);
  const skipped = results.length - read.length;
  return {
    response: Response.json({ total: sample.length, model: demo ? null : model, demo, results }),
    event: {
      outcome: !skipped ? 'ok' : read.length ? 'partial' : 'failed', ms: Date.now() - started,
      recipes: read.length, lines: lines.length, flagged: lines.filter(line => line.flags.length).length, notRun: skipped,
    },
  };
}
