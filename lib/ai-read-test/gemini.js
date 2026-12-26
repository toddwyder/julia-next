// The one place that knows the AI vendor: Google's generateContent over REST.

export class ModelError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// Every way one character of the key might come back: itself, JSON-escaped, or
// as percent-encoded bytes.
const written = char => [
  ...[char, JSON.stringify(char).slice(1, -1)].map(form => form.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
  [...Buffer.from(char)].map(byte => `%${byte.toString(16).padStart(2, '0')}`).join(''),
].join('|');

// Errors are shown on the page, so the key is taken out of anything passed
// through, and so is any long run that looks like some other credential.
export function modelError(apiKey, status, message) {
  const key = new RegExp([...apiKey].map(char => `(?:${written(char)})`).join(''), 'gi');
  return new ModelError(status, String(message).replace(key, '[key]').replace(/[\w-]{20,}/g, '[removed]').slice(0, 500));
}

export const requestBody = (prompt, jsonSchema) => ({
  contents: [{ role: 'user', parts: [{ text: prompt }] }],
  // The cap is far above a long recipe's answer and counts the model's thinking too.
  generationConfig: { temperature: 0, responseMimeType: 'application/json', responseSchema: jsonSchema, maxOutputTokens: 8192 },
});

/** @returns {(prompt: string, jsonSchema: object, options?: { timeoutMs?: number }) => Promise<unknown>} */
export function geminiModel({ apiKey, model = 'gemini-flash-latest', fetchImpl = fetch }) {
  const fail = (status, message) => modelError(apiKey, status, message);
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
    if (!response.ok) throw fail(response.status, [body?.error?.status, body?.error?.message].filter(Boolean).join(' ') || 'No message');
    const candidate = body?.candidates?.[0];
    const text = candidate?.content?.parts?.filter(part => !part.thought).map(part => part.text ?? '').join('');
    try {
      return JSON.parse(text);
    } catch {
      throw fail(undefined, `The AI answer could not be read (finish reason: ${candidate?.finishReason ?? 'none'})`);
    }
  };
}
