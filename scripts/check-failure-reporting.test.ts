import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';

import { problems, silentCatches } from './check-failure-reporting.ts';
import { testFolder } from './test-folder.ts';

const NONE = { routes: {}, pages: {} };

function repository(t: Parameters<typeof testFolder>[0], tree: Record<string, string>) {
  const root = testFolder(t, 'julia-reporting-');
  for (const [path, source] of Object.entries(tree)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), source);
  }
  return root;
}

test('every route, page and catch in this repository reports its failures', () => {
  assert.deepEqual(problems(join(import.meta.dirname, '..')), []);
});

test('a new route and a new page that report nothing fail', t => {
  const root = repository(t, {
    'app/api/menus/route.ts': "export const GET = () => new Response('');",
    'app/menus/page.tsx': 'export default () => null;',
  });
  assert.deepEqual(problems(root, NONE).map(line => line.split(':')[0]), ['app/api/menus/route.ts', 'app/menus/page.tsx']);
});

test('a route that records, and a page under a reporting error screen, pass', t => {
  const root = repository(t, {
    'lib/menus.ts': 'export const log = () => sendAxiomEvent();',
    'app/api/menus/route.ts': "import { log } from '../../../lib/menus';",
    'app/menus/error.tsx': 'export default () => library.report({});',
    'app/menus/lunch/page.tsx': 'export default () => null;',
  });
  assert.deepEqual(problems(root, NONE), []);
});

test('an exemption for a file that is gone fails', t => {
  const root = repository(t, { 'app/page.jsx': '' });
  assert.equal(problems(root, { routes: { 'app/api/gone/route.ts': 'why' }, pages: { 'app/page.jsx': 'why' } }).length, 1);
});

test('a catch that only tells the person is silent; one that reports, rethrows or says why is not', () => {
  assert.deepEqual(silentCatches("try { a(); } catch {\n  setProblem('no');\n}"), [1]);
  assert.deepEqual(silentCatches("x.catch(() => setProblem('report it (later)'));"), [1]);
  assert.deepEqual(silentCatches('try { a(); } catch (thrown) {\n  reportRecipeEvent(user, thrown);\n}'), []);
  assert.deepEqual(silentCatches('try { a(); } catch (thrown) {\n  cleanUp();\n  throw thrown;\n}'), []);
  assert.deepEqual(silentCatches('x.catch(thrown => library.report(thrown));'), []);
  assert.deepEqual(silentCatches('// unreported: the source reports it\nx.catch(() => {});'), []);
  assert.deepEqual(silentCatches('try { a(); } catch {\n  // unreported: nothing is lost\n}'), []);
  assert.deepEqual(silentCatches('// a later catch (of this) is no catch'), []);
});
