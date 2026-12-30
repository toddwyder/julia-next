import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { extensionFiles, zip, ZIP } from './pack-extension.ts';

test('the extension offered in Settings is the one in this repository', () => {
  assert.ok(readFileSync(ZIP).equals(zip(extensionFiles())), 'Run `node scripts/pack-extension.ts` and commit public/send-to-julia.zip.');
});

test('the file offered opens as a zip holding each file whole', () => {
  // Python's reader checks every checksum. testzip names the first bad file, or None.
  const read = 'import json,sys,zipfile; z=zipfile.ZipFile(sys.argv[1]); print(json.dumps([z.testzip(), z.namelist(), z.read("julia.js").decode()]))';
  const [bad, names, script] = JSON.parse(execFileSync('python3', ['-I', '-c', read, ZIP], { encoding: 'utf8' }));
  assert.equal(bad, null);
  assert.deepEqual(names, Object.keys(extensionFiles()));
  assert.equal(script, readFileSync(new URL('../chrome-extension/julia.js', import.meta.url), 'utf8'));
});

test('the extension may see only the tab it is pressed on, and Julia’s Import screen', () => {
  const manifest = JSON.parse(extensionFiles('https://julia.example')['manifest.json'].toString());
  assert.deepEqual(manifest.permissions, ['activeTab', 'scripting', 'storage']);
  assert.equal(manifest.host_permissions, undefined);
  assert.deepEqual(manifest.content_scripts[0].matches, ['https://julia.example/recipes/import*']);
});
