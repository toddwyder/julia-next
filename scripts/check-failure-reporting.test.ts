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

// The files that broke a rule; a silent catch in a route that also records nothing names it twice.
const failing = (root: string) => [...new Set(problems(root, NONE).map(line => line.split(':')[0]))];

test('every route, page and catch in this repository reports its failures', () => {
  assert.deepEqual(problems(join(import.meta.dirname, '..')), []);
});

test('a new route and a new page that report nothing fail', t => {
  const root = repository(t, {
    'app/api/menus/route.ts': "export const GET = () => new Response('');",
    'app/menus/page.tsx': 'export default () => null;',
  });
  assert.deepEqual(failing(root), ['app/api/menus/route.ts', 'app/menus/page.tsx']);
});

// A route and a page whose failure paths report, each in one of the places that count.
const route = (body: string, imports = "import { reportMenus } from '../../../lib/menus';") => `${imports}\nexport async function GET() {\n${body}\n}`;
const LOG = { 'lib/menus.ts': "export const reportMenus = () => sendAxiomEvent('menus');\nexport const other = () => 1;" };
const MENUS = 'app/api/menus/route.ts';

test('a report in a catch, or in a branch that answers 400 or more, passes', t => {
  for (const body of [
    "try { await cook(); } catch { await reportMenus(); return new Response(null, { status: 500 }); }",
    "return cook().catch(() => reportMenus());",
    "if (!cook()) { reportMenus(); return Response.json({}, { status: 404 }); }\nreturn new Response('');",
    "const answer = await cook();\nif (answer.status >= 400) { after(() => reportMenus()); return answer; }\nreturn answer;",
  ]) {
    assert.deepEqual(failing(repository(t, { ...LOG, [MENUS]: route(body) })), [], body);
  }
});

test('a reporter that is imported and never called fails', t => {
  assert.deepEqual(failing(repository(t, { ...LOG, [MENUS]: route("return new Response('');") })), [MENUS]);
});

test('a report of success alone fails, here or in a helper', t => {
  const here = "try { await cook(); reportMenus(); return new Response(''); } catch { return new Response(null, { status: 500 }); }";
  assert.deepEqual(failing(repository(t, { ...LOG, [MENUS]: route(here) })), [MENUS]);
  const helper = {
    'lib/menus.ts': "export async function reportMenus() { try { await cook(); await sendAxiomEvent('ok'); return 200; } catch { return 500; } }",
    [MENUS]: route('return new Response(null, { status: await reportMenus() });'),
  };
  // The helper is called on the way to every answer, and it is its own failure path that is silent.
  assert.deepEqual(failing(repository(t, helper)), [MENUS]);
});

test('a helper in another file that reports its own failure passes', t => {
  assert.deepEqual(failing(repository(t, {
    'lib/cook.ts': "export async function cook() { try { await stove(); } catch { await sendAxiomEvent('cook'); } }",
    [MENUS]: route("await cook();\nreturn new Response('');", "import { cook } from '../../../lib/cook';"),
  })), []);
});

test('a report in an import that is never called for it fails', t => {
  assert.deepEqual(failing(repository(t, {
    ...LOG,
    [MENUS]: route("try { other(); } catch { return new Response(null, { status: 500 }); }\nreturn new Response('');", "import { other } from '../../../lib/menus';"),
  })), [MENUS]);
});

test('a page passes under an error screen that reports in its effect, and not one that only could', t => {
  const page = { 'app/menus/lunch/page.tsx': 'export default () => null;' };
  const reporting = "export default function Screen() { const library = useSource(); useEffect(() => { library.report({}); }, []); return null; }";
  assert.deepEqual(failing(repository(t, { ...page, 'app/menus/error.tsx': reporting })), []);
  assert.deepEqual(failing(repository(t, { ...page, 'app/menus/error.tsx': reporting, 'app/shop/page.tsx': '', 'app/shop/error.tsx': "export { default } from '../menus/error';" })), []);
  const idle = "import { reportRecipeEvent } from '../../lib/report';\nexport default function Screen() { useEffect(() => {}, []); return <button onClick={() => 'library.report()'} />; }";
  assert.deepEqual(failing(repository(t, { ...page, 'app/menus/error.tsx': idle, 'lib/report.ts': 'export function reportRecipeEvent() {}' })), ['app/menus/lunch/page.tsx']);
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
  assert.deepEqual(silentCatches("try { a(); } catch {\n  setProblem('throw failed');\n}"), [1]);
  assert.deepEqual(silentCatches("try { a(); } catch (thrown) {\n  show('}');\n  reportRecipeEvent(user, thrown);\n}"), []);
});
