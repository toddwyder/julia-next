import { test } from 'node:test';
import assert from 'node:assert/strict';

import { environment } from './setup-test-vercel.ts';

test('the test project gets production settings only, and secrets are stored unreadable', () => {
  assert.deepEqual(environment([{ key: 'A', value: '1' }, { key: 'B', value: '2', secret: true }]), [
    { key: 'A', value: '1', type: 'plain', target: ['production'] },
    { key: 'B', value: '2', type: 'sensitive', target: ['production'] },
  ]);
});
