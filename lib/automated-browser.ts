/**
 * `{ browser: 'headless' }` for a request from a headless browser, as our automated ones are, so that
 * no line it causes passes for the household's (JUL-533). One with a visible window is not told apart.
 */
export const browserMark = (userAgent: unknown): { browser?: 'headless' } =>
  /\bHeadlessChrome\//.test(String(userAgent)) ? { browser: 'headless' } : {};

/** What a visible window of ours tells Julia, and only Julia: other sites see the browser as it is. */
export const asAutomated = (userAgent: string) => `${userAgent} HeadlessChrome/visible`;
