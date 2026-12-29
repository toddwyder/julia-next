import { test } from '@e2e-dev/web';
import { expect } from 'e2e';

test('the home page links an installable manifest that names Julia', async ({ app, browser, request }) => {
  await app.open('/');
  const href = await browser.locator('link[rel="manifest"]').getAttribute('href');
  const icons = await browser.locator('link[rel="icon"]').count();
  const manifestUrl = new URL(href, app.baseUrl);
  const response = await request.get(manifestUrl.href);
  const body = await response.json();

  expect(manifestUrl.origin).toBe(new URL(app.baseUrl).origin);
  expect(response).toBeOK();
  expect(response.headers['content-type']).toContain('application/manifest+json');
  expect(body).toMatchObject({
    name: 'Julia',
    short_name: 'Julia',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    // What puts Julia in an Android phone's Share menu.
    share_target: { action: '/recipes/import', method: 'GET', params: { text: 'shared-text', url: 'shared-url' } },
  });
  expect(icons).toBeGreaterThan(0);
});

test('the manifest icons are same-origin PNGs that decode at 192 and 512', async ({ app, browser, request }) => {
  await app.open('/');
  const href = await browser.locator('link[rel="manifest"]').getAttribute('href');
  const manifestUrl = new URL(href, app.baseUrl);
  const body = await (await request.get(manifestUrl.href)).json<{ icons: { src: string; sizes: string; type: string }[] }>();

  const results = [];
  for (const size of [192, 512]) {
    const icon = body.icons.find(candidate => candidate.sizes === `${size}x${size}`);
    const iconUrl = new URL(icon.src, manifestUrl);
    const response = await request.get(iconUrl.href);
    const dimensions = await browser.evaluate(src => new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve([image.naturalWidth, image.naturalHeight]);
      image.onerror = () => reject(new Error(`Cannot decode ${src}`));
      image.src = src;
    }), iconUrl.href);
    results.push({ size, icon, url: iconUrl, response, dimensions });
  }

  expect(body.icons).toHaveLength(2);
  for (const { size, icon, url, response, dimensions } of results) {
    expect(icon, `${size}x${size} icon`).toBeDefined();
    expect(icon.type).toBe('image/png');
    expect(url.origin).toBe(manifestUrl.origin);
    expect(response).toBeOK();
    expect(response.headers['content-type'], url.href).toContain('image/png');
    expect(dimensions, url.href).toEqual([size, size]);
  }
});
