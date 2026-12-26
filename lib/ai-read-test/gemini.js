// The one place that knows the AI vendor: Google's generateContent over REST.
//
// No error made here holds anything from the request or the reply: every message
// is our own fixed text and no cause is kept, so the key cannot ride along.
import { ModelError } from './read-recipe.js';

const STATUS_WORDS = new Set(['INVALID_ARGUMENT', 'FAILED_PRECONDITION', 'PERMISSION_DENIED', 'NOT_FOUND', 'RESOURCE_EXHAUSTED', 'UNAVAILABLE', 'DEADLINE_EXCEEDED', 'INTERNAL', 'UNAUTHENTICATED']);

/** All of an error that may be shown: the HTTP status and Google's status word, if known. */
export const shownDetail = ({ status, word }) => [status, word].filter(Boolean).join(' ') || undefined;

export const requestBody = (prompt, jsonSchema) => ({
  contents: [{ role: 'user', parts: [{ text: prompt }] }],
  // The cap is far above a long recipe's answer and counts the model's thinking too.
  generationConfig: { temperature: 0, responseMimeType: 'application/json', responseSchema: jsonSchema, maxOutputTokens: 8192 },
});

/** @returns {(prompt: string, jsonSchema: object, options?: { timeoutMs?: number }) => Promise<unknown>} */
export function geminiModel({ apiKey, model = 'gemini-flash-latest', fetchImpl = fetch }) {
  return async (prompt, jsonSchema, { timeoutMs = 20000 } = {}) => {
    try {
      const response = await fetchImpl(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
        body: JSON.stringify(requestBody(prompt, jsonSchema)),
        signal: AbortSignal.timeout(timeoutMs),
      });
      const body = await response.json().catch(error => { if (error.name === 'TimeoutError') throw error; return null; });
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
        throw new ModelError('The AI answer could not be read');
      }
    } catch (error) {
      if (error instanceof ModelError) throw error;
      throw new ModelError('Gemini request failed', { status: 503, noReply: true });
    }
  };
}
