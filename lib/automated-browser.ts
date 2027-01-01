/**
 * `{ browser: 'headless' }` for a request from a headless browser, as our automated ones are, so that
 * no line it causes passes for the household's (JUL-533). One with a visible window is not told apart.
 */
export const browserMark = (userAgent: unknown): { browser?: 'headless' } =>
  /\bHeadlessChrome\//.test(String(userAgent)) ? { browser: 'headless' } : {};
