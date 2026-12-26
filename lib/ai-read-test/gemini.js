// The one place that knows the AI vendor: Google's generateContent over REST.

// `message` may hold text Google wrote: it is for this server only. The browser
// is given no more of an error than `status` and `word`.
export class ModelError extends Error {
  constructor(status, message, word) {
    super(message);
    this.status = status;
    this.word = word;
  }
}

const STATUS_WORDS = new Set(['INVALID_ARGUMENT', 'FAILED_PRECONDITION', 'PERMISSION_DENIED', 'NOT_FOUND', 'RESOURCE_EXHAUSTED', 'UNAVAILABLE', 'DEADLINE_EXCEEDED', 'INTERNAL', 'UNAUTHENTICATED']);

/** All of an error that may be shown: the HTTP status and Google's status word, if known. */
export const shownDetail = ({ status, word }) => [Number.isInteger(status) ? status : null, STATUS_WORDS.has(word) ? word : null].filter(Boolean).join(' ') || undefined;

// Every way one character of the key might come back: itself, JSON-escaped, or
// as percent-encoded bytes.
const written = char => [
  ...[char, JSON.stringify(char).slice(1, -1)].map(form => form.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
  [...Buffer.from(char)].map(byte => `%${byte.toString(16).padStart(2, '0')}`).join(''),
].join('|');

// So that the server never logs a credential by accident, the key is taken out of
// an error's message, and so is any long run that looks like some other one.
// This cannot catch every way of writing a key, so no message is ever shown.
export function modelError(apiKey, status, message, word) {
  const key = new RegExp([...apiKey].map(char => `(?:${written(char)})`).join(''), 'gi');
  return new ModelError(status, String(message).replace(key, '[key]').replace(/[\w-]{20,}/g, '[removed]').slice(0, 500), word);
}

export const requestBody = (prompt, jsonSchema) => ({
  contents: [{ role: 'user', parts: [{ text: prompt }] }],
  // The cap is far above a long recipe's answer and counts the model's thinking too.
  generationConfig: { temperature: 0, responseMimeType: 'application/json', responseSchema: jsonSchema, maxOutputTokens: 8192 },
});

/** @returns {(prompt: string, jsonSchema: object, options?: { timeoutMs?: number }) => Promise<unknown>} */
export function geminiModel({ apiKey, model = 'gemini-flash-latest', fetchImpl = fetch }) {
  const fail = (status, message, word) => modelError(apiKey, status, message, word);
  return async (prompt, jsonSchema, { timeoutMs = 20000 } = {}) => {
    let response;
    let body;
    try {
      response = await fetchImpl(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
        body: JSON.stringify(requestBody(prompt, jsonSchema)),
        signal: AbortSignal.timeout(timeoutMs),
      });
      body = await response.json().catch(error => { if (error.name === 'TimeoutError') throw error; return null; });
    } catch (error) {
      const failure = fail(503, error.name === 'TimeoutError' ? 'The AI took too long to answer' : 'The AI could not be reached');
      failure.noReply = true;
      throw failure;
    }
    if (!response.ok) throw fail(response.status, String(body?.error?.message ?? 'No message'), body?.error?.status);
    const candidate = body?.candidates?.[0];
    const text = candidate?.content?.parts?.filter(part => !part.thought).map(part => part.text ?? '').join('');
    try {
      return JSON.parse(text);
    } catch {
      throw fail(undefined, `The AI answer could not be read (finish reason: ${candidate?.finishReason ?? 'none'})`);
    }
  };
}
