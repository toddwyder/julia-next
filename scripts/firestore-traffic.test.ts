import assert from 'node:assert/strict';
import test from 'node:test';

import { named } from './firestore-traffic.ts';

test('a recorded request is named without its address, which carries the sign-in', () => {
  const channel = 'https://firestore.googleapis.com/google.firestore.v1.Firestore/Listen/channel?database=projects%2Fp';
  assert.equal(named('POST', `${channel}&RID=1`), 'Listen POST (opening)');
  assert.equal(named('GET', `${channel}&SID=secret&CI=1&TYPE=xmlhttp&gsessionid=secret`), 'Listen GET CI=1 TYPE=xmlhttp');
  assert.equal(named('POST', 'https://firestore.googleapis.com/v1/projects/p/databases/(default)/documents:runQuery?key=secret'), 'runQuery POST');
  assert.equal(named('GET', 'https://firestore.googleapis.com/v1/projects/p/documents/testShopping/secret'), 'other GET');
});
