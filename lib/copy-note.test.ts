import { test } from 'node:test';
import assert from 'node:assert/strict';

import { copyNote } from './copy-note.ts';

const said = (copy: unknown) => { const { before, after } = copyNote(copy); return `${before}kitchen.example${after}`; };

test('the review screen says when a recipe did not come from the site itself', () => {
  assert.equal(said(undefined), 'From kitchen.example');
  assert.equal(said({ from: 'archive', captured: '20260312235959' }), 'From a saved copy of kitchen.example (captured 12 Mar 2026)');
  assert.equal(said({ from: 'reader' }), 'From kitchen.example, read through the Jina Reader service');
  // A draft put back after a reload is not trusted to have the right shape.
  for (const broken of [null, 'archive', {}, { from: 'archive' }, { from: 'archive', captured: 'soon' }]) assert.match(said(broken), /^From (a saved copy of )?kitchen\.example$/, JSON.stringify(broken));
});
