// The backup file and the two commands' refusals. The round trip through an emulator is the
// owner's decision test, .agents/skills/verify-julia/tests/decisions/backup.test.ts.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';

import { backupText, buildBackup, expired, parseBackup, prune, retarget, type Fields, type Value } from './backup-format.ts';
import { scratchDir } from './scratch-dir.mjs';

function folder(t: TestContext): string {
  mkdirSync(scratchDir, { recursive: true });
  const made = mkdtempSync(join(scratchDir, 'backup-unit-'));
  t.after(() => rmSync(made, { recursive: true, force: true }));
  return made;
}

const reference = (project: string): Value => ({ referenceValue: `projects/${project}/databases/(default)/documents/recipes/a` });
const VALUES: Record<string, Value> = {
  null: { nullValue: null },
  boolean: { booleanValue: false },
  integer: { integerValue: '-9223372036854775808' },
  double: { doubleValue: 5 },
  minusZero: { doubleValue: -0 },
  nan: { doubleValue: 'NaN' },
  timestamp: { timestampValue: '2026-12-01T10:00:00.000000001Z' },
  string: { stringValue: ' "quoted" \n é ' },
  bytes: { bytesValue: 'AAEC/w==' },
  reference: reference('source-project'),
  geoPoint: { geoPointValue: { latitude: -90, longitude: 180 } },
  array: { arrayValue: { values: [{ integerValue: '1' }, reference('source-project')] } },
  emptyArray: { arrayValue: {} },
  map: { mapValue: { fields: { b: { nullValue: null }, a: reference('source-project') } } },
  emptyMap: { mapValue: {} },
};

test('every Firestore value type comes out of a backup file as it went in', () => {
  const backup = buildBackup('source-project', '2026-12-27T00:00:00.000Z', [{ path: 'recipes/a', fields: VALUES }]);
  const read = parseBackup(backupText(backup)).documents[0].fields;
  // strict: -0 and 0 are told apart.
  assert.deepEqual(read, VALUES);
});

test('the same documents in any order make the same file', () => {
  const a = { path: 'recipes/a', fields: { x: { integerValue: '1' }, y: { integerValue: '2' } } };
  const b = { path: 'recipes/b', fields: {} };
  const swapped = { path: 'recipes/a', fields: { y: { integerValue: '2' }, x: { integerValue: '1' } } };
  assert.equal(backupText(buildBackup('p', 'now', [a, b])), backupText(buildBackup('p', 'now', [b, swapped])));
});

test('a changed file and another schema version are refused', () => {
  const written = backupText(buildBackup('p', 'now', [{ path: 'recipes/a', fields: { title: { stringValue: 'Soup' } } }]));
  assert.throws(() => parseBackup(written.replace('Soup', 'Stew')), /SHA-256/);
  assert.throws(() => parseBackup(written.replace('"schemaVersion": 1', '"schemaVersion": 2')), /schema version 2/);
});

test('a reference follows its document into the restored project', () => {
  const elsewhere = reference('unrelated-project');
  const moved = retarget({ ...VALUES, elsewhere } as Fields, 'source-project', 'target-project');
  assert.deepEqual(moved.reference, reference('target-project'));
  assert.deepEqual(moved.array, { arrayValue: { values: [{ integerValue: '1' }, reference('target-project')] } });
  assert.deepEqual(moved.map, { mapValue: { fields: { b: { nullValue: null }, a: reference('target-project') } } });
  assert.deepEqual(moved.elsewhere, elsewhere);
  assert.deepEqual(moved.integer, VALUES.integer);
});

/** One backup a day for 60 days ending Sunday 2026-12-27. */
const days = Array.from({ length: 60 }, (_, ago) => `julia-${new Date(Date.UTC(2026, 11, 27 - ago)).toISOString().slice(0, 10)}.json`);

test('old backups go, the newest seven and four weekly ones stay', t => {
  const kept = days.filter(name => !expired(days, 7).includes(name));
  assert.deepEqual(kept, [...days.slice(0, 7), 'julia-2026-12-20.json', 'julia-2026-12-13.json', 'julia-2026-12-06.json', 'julia-2026-11-29.json']);
  const directory = folder(t);
  const backup = backupText(buildBackup('p', 'now', []));
  for (const name of [...days, 'julia-2026-01-01.json.bak']) writeFileSync(join(directory, name), backup);
  writeFileSync(join(directory, 'notes.txt'), '');
  assert.equal(prune(directory, 7).length, 49);
  assert.deepEqual(readdirSync(directory).toSorted(), [...kept, 'julia-2026-01-01.json.bak', 'notes.txt'].toSorted());
});

const command = (script: string, ...args: string[]) => spawnSync(process.execPath, [join(import.meta.dirname, script), ...args], { encoding: 'utf8' });

test('restore will not write into the household library without being told to', t => {
  const file = join(folder(t), 'b.json');
  writeFileSync(file, backupText(buildBackup('julia-home-261225', 'now', [])));
  const run = command('restore.ts', file, '--project', 'julia-home-261225');
  assert.equal(run.status, 1);
  assert.match(run.stderr, /--really-household/);
  // A project number would reach the same database under another name.
  assert.equal(command('restore.ts', file, '--project', '123456789').status, 1);
  assert.equal(command('restore.ts', file).status, 1);
});

test('a backup that cannot read everything ends 2 and writes nothing', async t => {
  // A port that was free a moment ago: nothing answers there.
  const server = createServer();
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
  const { port } = server.address() as { port: number };
  await new Promise(done => server.close(done));
  const directory = folder(t);
  const run = command('backup.ts', '--emulator', `127.0.0.1:${port}`, '--project', 'demo-julia', '--out', join(directory, 'out', 'b.json'));
  assert.equal(run.status, 2, run.stderr);
  assert.equal(existsSync(join(directory, 'out')), false);
});

test('a practice run cannot replace a household backup file', () => {
  assert.equal(command('backup.ts', '--emulator', '127.0.0.1:1', '--project', 'demo-julia').status, 1);
});

test('pruning deletes only real backup files, never through a link', t => {
  const directory = folder(t);
  const elsewhere = folder(t);
  const backup = backupText(buildBackup('p', 'now', []));
  writeFileSync(join(elsewhere, 'target.json'), backup);
  // Old enough to go, if their names were all that was looked at.
  symlinkSync(join(elsewhere, 'target.json'), join(directory, 'julia-2020-01-06.json'));
  writeFileSync(join(directory, 'julia-2020-01-07.json'), 'not a backup');
  writeFileSync(join(directory, 'julia-2020-01-08.json'), '{"schemaVersion":"one"}');
  mkdirSync(join(directory, 'julia-2020-01-09.json'));
  for (const name of days) writeFileSync(join(directory, name), backup);
  const removed = prune(directory, 7);
  assert.ok(removed.length && removed.every(name => name.startsWith('julia-2026-')), removed.join());
  for (const day of ['06', '07', '08', '09']) assert.ok(readdirSync(directory).includes(`julia-2020-01-${day}.json`), day);

  const link = join(folder(t), 'linked');
  symlinkSync(directory, link);
  const before = readdirSync(directory);
  assert.throws(() => prune(link, 1), /link/);
  assert.deepEqual(readdirSync(directory), before);
});

test('a damaged file is reported by its place, never by what it says', t => {
  const file = join(folder(t), 'damaged.json');
  const marker = 'synthetic-marker-words';
  // Broken after the 2-byte é, so a count of characters is not a count of bytes.
  writeFileSync(file, `{"é": "${marker}" ${marker}}`);
  const offset = Buffer.byteLength(`{"é": "${marker}" `);
  for (const runtime of [process.execPath, 'bun']) {
    const run = spawnSync(runtime, [join(import.meta.dirname, 'restore.ts'), file, '--project', 'demo-julia'], { encoding: 'utf8' });
    assert.equal(run.status, 1, run.stderr);
    assert.ok(!`${run.stdout}${run.stderr}`.includes('synthetic'), run.stderr);
    assert.ok(run.stderr.includes(file) && run.stderr.includes(`byte ${offset}`), run.stderr);
  }
});

test('a backup is never written inside a checkout of this repository', t => {
  const root = join(import.meta.dirname, '..');
  const link = join(folder(t), 'way-in');
  symlinkSync(join(root, 'scripts'), link);
  for (const out of [join(root, 'julia-2026-12-27.json'), join(root, 'new-folder', 'b.json'), join(link, 'b.json')]) {
    const run = command('backup.ts', '--emulator', '127.0.0.1:1', '--project', 'demo-julia', '--out', out);
    assert.equal(run.status, 1, `${out}: ${run.stderr}`);
    assert.match(run.stderr, /repository/);
  }
  assert.match(readFileSync(join(root, '.gitignore'), 'utf8'), /^julia-\?\?\?\?-\?\?-\?\?\.json$/m);
});
