import { once } from 'node:events';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';

import { fetchRecipePage } from '../../../../../lib/fetch-recipe-page.ts';

// A made-up bot check that refuses the visit but still sends the recipe in the page's code.
const REFUSED = `<!doctype html><title>Checking your browser</title><script type="application/ld+json">${JSON.stringify({
  '@type': 'Recipe', name: 'Lantern Bean Stew', recipeIngredient: ['2 cups beans'], recipeInstructions: 'Simmer the beans.',
})}</script><body>Please verify you are human.</body>`;

let server: Server;
before(async () => {
  server = createServer((_request, response) => {
    response.writeHead(403, { 'Content-Type': 'text/html', 'cf-mitigated': 'challenge' });
    response.end(REFUSED);
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
});
after(() => { server.closeAllConnections(); server.close(); });

test('When a recipe site blocks Julia (Cloudflare and others), Julia still gets the recipe.', async () => {
  const result = await fetchRecipePage(`http://127.0.0.1:${(server.address() as AddressInfo).port}/stew`, { allowLocalPages: true });
  assert.equal(result.status, 'recipe');
  assert.equal(result.draft?.title, 'Lantern Bean Stew');
  assert.equal(result.draft?.ingredients, '2 cups beans');
});
