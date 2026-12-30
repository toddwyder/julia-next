// `probeBuild` in a real browser, against stand-ins for a build of each kind: each renews a kept
// sign-in under its own key, as the Firebase SDK does.
import { createServer, type Server } from 'node:http';
import { expect, test } from '@playwright/test';

import { HOUSEHOLD_WEB_CONFIG } from '../lib/firebase-household-config.js';
import { TEST_SITE_FIREBASE_CONFIG } from '../lib/site.ts';
import { probeBuild } from './repeat-guard.ts';

const page = (apiKey: string, host: string) => `<script>
  const request = indexedDB.open('firebaseLocalStorageDb', 1);
  request.onsuccess = () => {
    const get = request.result.transaction('firebaseLocalStorage').objectStore('firebaseLocalStorage').get('firebase:authUser:${apiKey}:[DEFAULT]');
    get.onsuccess = () => get.result && fetch('${host}/v1/token?key=${apiKey}', { method: 'POST' });
  };
</script>`;

const servers: Server[] = [];
async function serve(html: string): Promise<string> {
  const server = createServer((request, response) => response.writeHead(200, { 'Content-Type': 'text/html' }).end(request.url === '/shopping' ? html : 'ok'));
  servers.push(server);
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
  return `http://127.0.0.1:${(server.address() as { port: number }).port}`;
}
test.afterAll(() => servers.forEach(server => server.close()));

test('a local build is known by the key it signs in with', async () => {
  const google = 'https://securetoken.googleapis.com';
  expect(await probeBuild(await serve(page(HOUSEHOLD_WEB_CONFIG.apiKey, google)))).toBe('julia-home-261225');
  expect(await probeBuild(await serve(page(TEST_SITE_FIREBASE_CONFIG.apiKey, google)))).toBe('julia-test-261230');
  expect(await probeBuild(await serve(page('demo-key', 'http://127.0.0.1:1/securetoken.googleapis.com')))).toBe('demo-julia');
});

test('a page that asks for no known sign-in is not taken for anything', async () => {
  expect(await probeBuild(await serve('<p>nothing</p>'), 2000)).toBeNull();
});
