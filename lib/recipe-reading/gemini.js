// The one place that knows the AI vendor: Google's generateContent over REST.
//
// No error made here holds anything from the request or the reply: every message
// is our own fixed text and no cause is kept, so the key cannot ride along.
import { ModelError } from './read-recipe.js';

// Google's alias for its current Flash model. GEMINI_MODEL on the server replaces
// it (gemini-flash-lite-latest, say), so switching needs no code change.
const DEFAULT_MODEL = 'gemini-flash-latest';
// Hidden thinking off: with it on, a long recipe took longer than the route may run.
const THINKING_OFF = { thinkingBudget: 0 };
const STATUS_WORDS = new Set(['INVALID_ARGUMENT', 'FAILED_PRECONDITION', 'PERMISSION_DENIED', 'NOT_FOUND', 'RESOURCE_EXHAUSTED', 'UNAVAILABLE', 'DEADLINE_EXCEEDED', 'INTERNAL', 'UNAUTHENTICATED']);

/** All of an error that may be shown: the HTTP status and Google's status word, if known. */
export const shownDetail = ({ status, word }) => [status, word].filter(Boolean).join(' ') || undefined;

// Google's schema names types in capitals and marks "or null" with `nullable`.
function googleSchema({ type, properties, items, ...rest }) {
  const [name, orNull] = [type].flat();
  return {
    ...rest,
    type: name.toUpperCase(),
    ...(orNull === 'null' ? { nullable: true } : {}),
    ...(properties ? { properties: Object.fromEntries(Object.entries(properties).map(([key, value]) => [key, googleSchema(value)])) } : {}),
    ...(items ? { items: googleSchema(items) } : {}),
  };
}

export const requestBody = (prompt, jsonSchema, thinkingConfig = THINKING_OFF) => ({
  contents: [{ role: 'user', parts: [{ text: prompt }] }],
  // The cap is far above a long recipe's answer and counts the model's thinking too.
  generationConfig: {
    temperature: 0, responseMimeType: 'application/json', responseSchema: googleSchema(jsonSchema), maxOutputTokens: 16384,
    ...(thinkingConfig ? { thinkingConfig } : {}),
  },
});

/** @returns {(prompt: string, jsonSchema: object, options?: { timeoutMs?: number }) => Promise<unknown>} */
export function geminiModel({ apiKey, model = DEFAULT_MODEL, fetchImpl = fetch }) {
  return async (prompt, jsonSchema, { timeoutMs = 40000, signal: caller } = {}) => {
    // One time limit, shared by the request and its second go. The caller's own
    // signal ends them too.
    const limit = AbortSignal.timeout(timeoutMs);
    const signal = caller ? AbortSignal.any([limit, caller]) : limit;
    const send = async thinkingConfig => {
      const response = await fetchImpl(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
        body: JSON.stringify(requestBody(prompt, jsonSchema, thinkingConfig)),
        signal,
      });
      const body = await response.json().catch(error => { if (signal.aborted) throw error; return null; });
      return { response, body };
    };
    try {
      let { response, body } = await send(THINKING_OFF);
      // The model named may refuse the thinking setting, so ask once more without it.
      if (response.status === 400 && body?.error?.status === 'INVALID_ARGUMENT') ({ response, body } = await send(null));
      if (!response.ok) {
        const { status: word, message } = body?.error ?? {};
        throw new ModelError('Gemini refused the request', {
          status: response.status,
          word: STATUS_WORDS.has(word) ? word : undefined,
          blocked: /location is not supported/i.test(message),
        });
      }
      const text = body?.candidates?.[0]?.content?.parts?.filter(part => !part.thought).map(part => part.text ?? '').join('');
      try {
        return JSON.parse(text);
      } catch {
        throw new ModelError('The AI answer could not be read', { broken: true });
      }
    } catch (error) {
      if (error instanceof ModelError) throw error;
      // What was thrown may hold the key, so none of it goes on. The limit says
      // whether our own time ran out.
      throw new ModelError('Gemini request failed', limit.aborted ? { timedOut: true } : { noReply: true });
    }
  };
}
