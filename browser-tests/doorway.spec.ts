// The doorway in a real browser, against stand-ins for a build of each kind: each renews a kept
// sign-in under its own key, as the Firebase SDK does.
import { spawn } from 'node:child_process';
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { delimiter, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test } from '@playwright/test';

import { HOUSEHOLD_WEB_CONFIG } from '../lib/firebase-household-config.js';
import { TEST_SITE_FIREBASE_CONFIG } from '../lib/site.ts';
import { probeBuild } from '../scripts/doorway.ts';
import { scratchDir } from '../scripts/scratch-dir.mjs';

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

// The 30 Dec run: timing started against a local build that carries the household's settings.
test('a timing run against a local household build is refused before its first read, and reported', async () => {
  const folder = await mkdtemp(join(scratchDir, 'doorway-'));
  try {
    // A stand-in 1Password, and every request the script itself sends written down instead of sent.
    const sent = join(folder, 'sent.txt');
    await writeFile(join(folder, 'op'), '#!/bin/sh\necho stand-in-token\n');
    await chmod(join(folder, 'op'), 0o700);
    await writeFile(join(folder, 'no-network.mjs'), `
      import { appendFileSync } from 'node:fs';
      globalThis.fetch = async (url, init) => {
        appendFileSync(${JSON.stringify(sent)}, JSON.stringify({ url: String(url), body: String(init?.body ?? '') }) + '\\n');
        return Response.json({ ingested: 1, failed: 0 });
      };
    `);
    const base = await serve(page(HOUSEHOLD_WEB_CONFIG.apiKey, 'https://securetoken.googleapis.com'));
    const run = spawn(process.execPath, ['--import', pathToFileURL(join(folder, 'no-network.mjs')).href, join(import.meta.dirname, '..', 'scripts', 'sync-timing.ts'), '--out', join(folder, 'out'), '--base', base], {
      env: { ...process.env, PATH: `${folder}${delimiter}${process.env.PATH}` },
    });
    let said = '';
    run.stderr.on('data', chunk => { said += chunk; });
    expect(await new Promise(done => run.on('close', done))).toBe(2);
    expect(said).toContain("the household's project julia-home-261225");
    const requests = (await readFile(sent, 'utf8')).trim().split('\n').map(line => JSON.parse(line));
    expect(requests.map(request => new URL(request.url).host)).toEqual(['api.axiom.co']);
    expect(JSON.parse(requests[0].body)).toMatchObject([{ event: 'julia-next.delivery', stage: 'read-guard', outcome: 'failed', code: 'not-allowed' }]);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});
