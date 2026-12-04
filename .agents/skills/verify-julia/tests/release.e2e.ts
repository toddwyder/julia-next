import { test } from '@e2e-dev/web';
import { expect } from 'e2e';

// Production smoke, the check docs/retros/jul-208.md asked for. Against a URL
// the config fills JULIA_SMOKE_COMMIT from the checkout that runs the suite, so
// every URL run proves the address serves this build. It skips only when the
// run has no address, or when git cannot name a commit; JULIA_SMOKE_COMMIT names
// another commit when the address should serve one:
//   JULIA_VERIFY_URL=https://julia.example JULIA_SMOKE_COMMIT=<sha> npm run test:e2e
test('the deployment serves the expected commit without browser errors', async ({ app, browser, request, screen }) => {
  const commit = process.env.JULIA_SMOKE_COMMIT;
  test.skip(!commit, 'release-only deployment identity check');

  await browser.addInitScript(() => {
    const errors = [];
    globalThis.__browserErrors = errors;
    addEventListener('error', event => errors.push(String(event.message)));
    addEventListener('unhandledrejection', event => errors.push(String(event.reason)));
    const fail = console.error;
    console.error = (...args) => {
      errors.push(args.map(String).join(' '));
      fail(...args);
    };
  });
  const response = await request.get('/api/health');
  const health = await response.json();
  await app.open('/');
  await expect(screen.getByText('what are we cooking today?')).toBeVisible();
  const errors = await browser.evaluate(() => globalThis.__browserErrors);

  expect(response).toBeOK();
  expect(health).toEqual({ status: 'ok', commit });
  expect(errors).toEqual([]);
});
