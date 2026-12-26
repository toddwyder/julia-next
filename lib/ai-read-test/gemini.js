// The one place that knows the AI vendor: Google's generateContent over REST.

export class ModelError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/** @returns {(prompt: string, jsonSchema: object, options?: { timeoutMs?: number }) => Promise<unknown>} */
export function geminiModel({ apiKey, model = 'gemini-flash-latest', fetchImpl = fetch }) {
  // Errors are shown on the page, so the key is taken out of anything passed through.
  const fail = (status, message) => new ModelError(status, String(message).replaceAll(apiKey, '[key]').slice(0, 500));
  return async (prompt, jsonSchema, { timeoutMs = 20000 } = {}) => {
    let response;
    let body;
    try {
      response = await fetchImpl(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0, responseMimeType: 'application/json', responseSchema: jsonSchema },
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      body = await response.json().catch(error => { if (error.name === 'TimeoutError') throw error; return null; });
    } catch (error) {
      throw fail(503, error.name === 'TimeoutError' ? 'The AI took too long to answer' : 'The AI could not be reached');
    }
    if (!response.ok) throw fail(response.status, body?.error?.message ?? 'No message');
    const candidate = body?.candidates?.[0];
    const text = candidate?.content?.parts?.filter(part => !part.thought).map(part => part.text ?? '').join('');
    try {
      return JSON.parse(text);
    } catch {
      throw fail(undefined, `The AI answer could not be read (finish reason: ${candidate?.finishReason ?? 'none'})`);
    }
  };
}
