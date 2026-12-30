import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { extensionFiles, ZIP } from '../pack-extension.ts';
import { listRunFiles, queueFrom } from './pack.ts';

const recipe = (id: string, original: string | null, why = 'original blocked') => ({ title: id, link: `https://app.samsungfood.com/recipes/${id}`, original, why });
const queue = queueFrom([
  ...[1, 2, 3, 4, 5].map(at => recipe(`w${at}`, `https://www.foodandwine.com/${at}`)), recipe('m1', 'https://medium.com/1'),
  ...[1, 2, 3].map(at => recipe(`s${at}`, `https://www.seriouseats.com/${at}`)),
  recipe('k1', 'https://www.177milkstreet.com/1', 'original cut off by a sign-up wall'), recipe('gone', 'https://gone.example/1', 'original not-found'), recipe('none', null, 'no link to an original'),
]);

test('the run starts with 3 pages of Food & Wine and 2 of Serious Eats, then goes from site to site', () => {
  assert.equal(queue.firstPages, 5);
  assert.deepEqual(queue.pages.map(({ id }) => id), ['w1', 'w2', 'w3', 's1', 's2', 'w4', 'm1', 's3', 'k1', 'w5']);
});

test('two recipes from one address are one page, which keeps both', () => {
  const { pages } = queueFrom([recipe('a', 'https://www.foodandwine.com/1'), recipe('b', 'https://www.foodandwine.com/2'), recipe('c', 'https://www.foodandwine.com/1')]);
  assert.deepEqual(pages.map(({ id, url, also }) => [id, url, also]), [['a', 'https://www.foodandwine.com/1', ['c']], ['b', 'https://www.foodandwine.com/2', undefined]]);
});

test('Chrome is asked for the named sites only, and only when the run is pressed', () => {
  const manifest = JSON.parse(listRunFiles(queue)['manifest.json'].toString());
  assert.deepEqual(manifest.optional_host_permissions, ['app.samsungfood.com', 'foodandwine.com', 'medium.com', 'seriouseats.com', '177milkstreet.com'].map(site => `*://*.${site}/*`));
  assert.equal(manifest.host_permissions, undefined);
  assert.deepEqual(manifest.permissions, ['activeTab', 'scripting', 'storage']);
});

test('the extension everyone can download has nothing of the list run in it', () => {
  assert.deepEqual(Object.keys(extensionFiles()), ['manifest.json', 'background.js', 'julia.js', 'read-page.js', 'icon.png']);
  assert.ok(!readFileSync(ZIP).includes('list.html'));
});
