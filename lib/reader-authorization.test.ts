import assert from 'node:assert/strict';
import test from 'node:test';

import { readerAuthorization } from './fetch-recipe-page.ts';

const env = { JINA_API_KEY: 'test-key-not-real' };

test('the key goes to the reader and nowhere else', () => {
  assert.deepEqual(readerAuthorization(new URL('https://r.jina.ai/https://example.com/x'), env), { Authorization: 'Bearer test-key-not-real' });
  assert.deepEqual(readerAuthorization(new URL('https://example.com/recipe'), env), {});
  assert.deepEqual(readerAuthorization(new URL('https://r.jina.ai.example.com/'), env), {});
  assert.deepEqual(readerAuthorization(new URL('http://r.jina.ai/x'), env), {});
  assert.deepEqual(readerAuthorization(new URL('https://web.archive.org/web/1/https://example.com'), env), {});
});

test('with no key set, no header is sent', () => {
  assert.deepEqual(readerAuthorization(new URL('https://r.jina.ai/x'), {}), {});
  assert.deepEqual(readerAuthorization(new URL('https://r.jina.ai/x'), { JINA_API_KEY: '' }), {});
});
