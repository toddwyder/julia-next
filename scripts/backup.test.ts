// The backup file and the two commands' refusals. The round trip through an emulator is the
// owner's decision test, .agents/skills/verify-julia/tests/decisions/backup.test.ts.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';

import { commits } from './backup-firestore.ts';
import { backupText, buildBackup, canonical, checkDocuments, expired, parseBackup, prune, retarget, type Fields, type Value } from './backup-format.ts';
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

/** A home directory with a default backup folder in it. */
function home(t: TestContext) {
  const root = folder(t);
  const backups = join(root, '.local', 'state', 'julia-backups');
  mkdirSync(backups, { recursive: true });
  return { root, backups };
}

test('old backups go, the newest seven and four weekly ones stay', t => {
  const kept = days.filter(name => !expired(days, 7).includes(name));
  assert.deepEqual(kept, [...days.slice(0, 7), 'julia-2026-12-20.json', 'julia-2026-12-13.json', 'julia-2026-12-06.json', 'julia-2026-11-29.json']);
  const { root, backups } = home(t);
  const backup = backupText(buildBackup('p', 'now', []));
  for (const name of [...days, 'julia-2026-01-01.json.bak']) writeFileSync(join(backups, name), backup);
  writeFileSync(join(backups, 'notes.txt'), '');
  assert.equal(prune(root, 7, 'p').length, 49);
  assert.deepEqual(readdirSync(backups).toSorted(), [...kept, 'julia-2026-01-01.json.bak', 'notes.txt'].toSorted());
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

test('pruning deletes only whole backups of this project, never through a link', t => {
  const { root, backups } = home(t);
  const backup = backupText(buildBackup('p', 'now', []));
  const elsewhere = join(folder(t), 'target.json');
  writeFileSync(elsewhere, backup);
  // Each is old enough to go, if its name were all that was looked at.
  symlinkSync(elsewhere, join(backups, 'julia-2020-01-01.json'));
  writeFileSync(join(backups, 'julia-2020-01-02.json'), 'not a backup');
  writeFileSync(join(backups, 'julia-2020-01-03.json'), '{"schemaVersion":1,"documents":[]}');
  writeFileSync(join(backups, 'julia-2020-01-04.json'), backup.replace('"now"', '"then"'));
  writeFileSync(join(backups, 'julia-2020-01-05.json'), backupText(buildBackup('another', 'now', [])));
  mkdirSync(join(backups, 'julia-2020-01-06.json'));
  for (const name of days) writeFileSync(join(backups, name), backup);
  const removed = prune(root, 7, 'p');
  assert.ok(removed.length && removed.every(name => name.startsWith('julia-2026-')), removed.join());
  for (const day of [1, 2, 3, 4, 5, 6]) assert.ok(readdirSync(backups).includes(`julia-2020-01-0${day}.json`), `${day}`);

  // A link anywhere between the home directory and the folder.
  for (const part of ['.local', join('.local', 'state'), join('.local', 'state', 'julia-backups')]) {
    const real = home(t);
    for (const name of days) writeFileSync(join(real.backups, name), backup);
    const linked = folder(t);
    mkdirSync(join(linked, part, '..'), { recursive: true });
    symlinkSync(join(real.root, part), join(linked, part));
    assert.throws(() => prune(linked, 1, 'p'), /link/, part);
    assert.equal(readdirSync(real.backups).length, days.length, part);
  }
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

/** A port that was free a moment ago: nothing answers there. */
async function deadPort() {
  const server = createServer();
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
  const { port } = server.address() as { port: number };
  await new Promise(done => server.close(done));
  return port;
}
const lastLine = (output: string) => JSON.parse(output.trim().split('\n').at(-1)!);
const practice = async (out: string, ...more: string[]) =>
  command('backup.ts', '--emulator', `127.0.0.1:${await deadPort()}`, '--project', 'demo-julia', '--out', out, ...more);

test('a practice run cannot write over anything that is not its own backup', async t => {
  const directory = folder(t);
  const household = backupText(buildBackup('julia-home-261225', 'now', []));
  for (const [name, content] of [['household.json', household], ['notes.txt', 'keep me'], ['damaged.json', household.slice(0, 20)]]) {
    const out = join(directory, name);
    writeFileSync(out, content);
    const run = await practice(out);
    assert.equal(run.status, 1, `${name}: ${run.stderr}`);
    assert.equal(readFileSync(out, 'utf8'), content);
  }
  // An emulator cannot call itself the household, whose backups those would then pass for.
  const named = command('backup.ts', '--emulator', `127.0.0.1:${await deadPort()}`, '--out', join(directory, 'new.json'));
  assert.equal(named.status, 1, named.stderr);
  // Nor leave a file where tomorrow's household backup will go.
  const { root, backups } = home(t);
  const run = spawnSync(process.execPath, [join(import.meta.dirname, 'backup.ts'), '--emulator', `127.0.0.1:${await deadPort()}`, '--project', 'demo-julia', '--out', join(backups, 'julia-2027-01-01.json')], { encoding: 'utf8', env: { ...process.env, HOME: root } });
  assert.equal(run.status, 1, run.stderr);
});

const lockRecord = (pid: number) => JSON.stringify({ julia: 'backup-lock', pid });
const endedPid = () => spawnSync(process.execPath, ['-e', '']).pid!;
const minutesAgo = (file: string, minutes: number) => utimesSync(file, new Date(Date.now() - minutes * 60_000), new Date(Date.now() - minutes * 60_000));

test('a second backup does not start while one is running', async t => {
  const directory = folder(t);
  const lock = join(directory, '.julia-backup.lock');
  writeFileSync(lock, lockRecord(process.pid));
  const held = await practice(join(directory, 'b.json'));
  assert.equal(held.status, 1, held.stderr);
  assert.match(held.stderr, /already running/);
  assert.equal(readFileSync(lock, 'utf8'), lockRecord(process.pid));
});

test('what a crashed backup left behind never blocks the next one', async t => {
  const left: [string, number, number, number, number][] = [
    // what, the lock's owner and age, the clearing file's owner and age
    ['both owners ended', endedPid(), 0, endedPid(), 0],
    ['a clearing file over ten minutes old', endedPid(), 0, process.pid, 11],
    ['a lock over an hour old, its number reused', process.pid, 61, endedPid(), 0],
  ];
  for (const [what, owner, age, clearer, clearingAge] of left) {
    const directory = folder(t);
    for (const [name, pid, minutes] of [['.julia-backup.lock', owner, age], ['.julia-backup.lock.clearing', clearer, clearingAge]] as const) {
      writeFileSync(join(directory, name), lockRecord(pid));
      minutesAgo(join(directory, name), minutes);
    }
    const run = await practice(join(directory, 'b.json'));
    // 2: it got past the lock and found nothing to read.
    assert.equal(run.status, 2, `${what}: ${run.stderr}`);
    assert.deepEqual(readdirSync(directory), [], what);
  }
});

test('nothing but a lock record is ever deleted to take the lock', async t => {
  const household = backupText(buildBackup('julia-home-261225', 'now', []));
  for (const name of ['.backup.lock', '.julia-backup.lock', '.julia-backup.lock.clearing']) {
    const directory = folder(t);
    writeFileSync(join(directory, name), household);
    minutesAgo(join(directory, name), 120);
    for (const out of [name, 'b.json']) {
      const run = await practice(join(directory, out));
      assert.notEqual(run.status, 0);
      assert.equal(readFileSync(join(directory, name), 'utf8'), household, `${name}, --out ${out}: ${run.stderr}`);
    }
  }
  // A lock's name is never a backup's.
  const run = await practice(join(folder(t), '.julia-backup.lock'));
  assert.equal(run.status, 1, run.stderr);
});

test('a folder that others can write to is refused', async t => {
  const directory = folder(t);
  chmodSync(directory, 0o770);
  const run = await practice(join(directory, 'b.json'));
  assert.equal(run.status, 1, run.stderr);
  assert.deepEqual(readdirSync(directory), []);
});

test('a value Firestore would not decode is refused', () => {
  const document = (value: Value) => [{ path: 'recipes/a', fields: { v: value } }];
  for (const value of [
    ...['AA', 'AAA', 'AB==', 'a-_b', 'AA =', '===='].map(bytesValue => ({ bytesValue })),
    { timestampValue: '0001-01-01T00:00:00+01:00' },
    { timestampValue: '9999-12-31T23:00:00-02:00' },
    { timestampValue: '2026-01-01T00:00:00+99:99' },
    { integerValue: '01' },
    reference('another-project'),
  ]) assert.throws(() => checkDocuments(document(value), 'source-project'), /cannot store/, JSON.stringify(value));
  for (const value of [{ bytesValue: '' }, { bytesValue: 'AA==' }, { timestampValue: '2026-01-01T00:00:00+05:30' }, reference('source-project')]) {
    checkDocuments(document(value), 'source-project');
  }
});

test('a commit is counted as the request that is sent, commas and all', () => {
  const root = 'projects/demo-julia/databases/(default)/documents';
  const write = (path: string, stringValue: string) => canonical({ update: { name: `${root}/${path}`, fields: { v: { stringValue } } } });
  // Ten writes that alone come to the limit exactly, so only the wrapper and commas go over.
  const documents = Array.from({ length: 10 }, (_, index) => ({
    path: `recipes/r${index}`, fields: { v: { stringValue: 'x'.repeat(900_000 - write(`recipes/r${index}`, '').length) } },
  }));
  const batches = commits('demo-julia', documents);
  for (const writes of batches) assert.ok(Buffer.byteLength(canonical({ writes })) <= 9_000_000);
  assert.equal(batches.flat().length, 10);
});

test('every place that names the two commands says to run them with -s', () => {
  const root = join(import.meta.dirname, '..');
  for (const file of ['AGENTS.md', '.gitignore', 'scripts/backup.ts', 'scripts/restore.ts', 'scripts/backup-format.ts', 'scripts/triage-handled.ts']) {
    assert.doesNotMatch(readFileSync(join(root, file), 'utf8'), /pnpm (backup|restore)\b/, file);
  }
  const run = spawnSync('pnpm', ['-s', 'backup', '--nonsense'], { cwd: root, encoding: 'utf8' });
  assert.equal(lastLine(run.stdout).exit, 1, run.stdout);
});

test('every way a backup ends says so in its last line, with the recipe count or null', async t => {
  const directory = folder(t);
  const refused = command('backup.ts', '--nonsense');
  assert.deepEqual(lastLine(refused.stdout), { exit: 1, recipes: null });
  const unread = await practice(join(directory, 'b.json'));
  assert.equal(unread.status, 2, unread.stderr);
  assert.equal(lastLine(unread.stdout).exit, 2);
  assert.equal(lastLine(unread.stdout).recipes, null);
});
