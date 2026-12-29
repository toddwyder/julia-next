import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

// A device keeps a write a moment after the click that made it, so a browser test that reloads or
// changes page at once after writing with no signal fails only sometimes (JUL-482). Such a test
// waits with `reloadOnceKept` (tests/household/household.ts).
const tests = join(import.meta.dirname, '..', '.agents', 'skills', 'verify-julia', 'tests');

export function hastyReloads(file: string, text: string): string[] {
  let offline = false;
  let written = false;
  return text.split('\n').flatMap((line, at) => {
    if (/^test(\.\w+)?\(|setNetwork\('online'\)/.test(line.trim())) offline = written = false;
    if (line.includes("setNetwork('offline')")) offline = true;
    if (line.includes('reloadOnceKept(')) written = false;
    const hasty = offline && written && /\bbrowser\.(reload|goto)\(|\bapp\.open\(/.test(line);
    if (offline && /\badd\(|\.(click|tap|press)\(/.test(line)) written = true;
    return hasty ? [`${file}:${at + 1}: use reloadOnceKept before leaving the page: ${line.trim()}`] : [];
  });
}

test('no browser test leaves the page before what it wrote with no signal is on the device', () => {
  const specs = readdirSync(tests, { recursive: true, encoding: 'utf8' }).filter(name => name.endsWith('.e2e.ts'));
  assert.ok(specs.length > 10);
  assert.deepEqual(specs.flatMap(name => hastyReloads(name, readFileSync(join(tests, name), 'utf8'))), []);
});

test('a reload straight after an offline write is named', () => {
  const spec = (leave: string) => ["test('x', async () => {", "  await browser.setNetwork('offline');", '  await browser.reload();', "  await box(screen, 'Milk').click();", `  ${leave}`, '});'].join('\n');
  assert.equal(hastyReloads('f', spec('await browser.reload();')).length, 1);
  assert.equal(hastyReloads('f', spec("await app.open('/');")).length, 1);
  assert.deepEqual(hastyReloads('f', spec('await reloadOnceKept(browser);')), []);
});
