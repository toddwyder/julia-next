import assert from 'node:assert/strict';
import { test } from 'node:test';

import { errorCode } from './report-recipe-event.ts';

test('a failure is named by its code, or by its name where the code is no word', () => {
  assert.equal(errorCode({ code: 'permission-denied', name: 'FirebaseError' }), 'permission-denied');
  assert.equal(errorCode(new DOMException('refused', 'QuotaExceededError')), 'quotaexceedederror');
  for (const thrown of [null, undefined, 'refused', {}, { name: 'a name with free text' }]) assert.equal(errorCode(thrown), 'unknown');
});
