// The backup file and the two commands' refusals. The round trip through an emulator is the
// owner's decision test, .agents/skills/verify-julia/tests/decisions/backup.test.ts.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { basename, join } from 'node:path';
import test, { type TestContext } from 'node:test';

import * as format from './backup-format.ts';
import { commits } from './backup-firestore.ts';
import { backupText, buildBackup, canonical, checkDocuments, expired, freeNames, parseBackup, prune, publish, retarget, type Fields, type Value } from './backup-format.ts';
import { testFolder } from './test-folder.ts';

function folder(t: TestContext): string {
  return testFolder(t, 'backup-unit-');
}

const AT = '2026-12-27T00:00:00.000Z';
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
  const backup = buildBackup('source-project', AT, [{ path: 'recipes/a', fields: VALUES }]);
  const read = parseBackup(backupText(backup)).documents[0].fields;
  // strict: -0 and 0 are told apart.
  assert.deepEqual(read, VALUES);
});

test('the same documents in any order make the same file', () => {
  const a = { path: 'recipes/a', fields: { x: { integerValue: '1' }, y: { integerValue: '2' } } };
  const b = { path: 'recipes/b', fields: {} };
  const swapped = { path: 'recipes/a', fields: { y: { integerValue: '2' }, x: { integerValue: '1' } } };
  assert.equal(backupText(buildBackup('demo-julia', AT, [a, b])), backupText(buildBackup('demo-julia', AT, [b, swapped])));
});

test('a backup an earlier version wrote, which names how it was saved, still reads', () => {
  const { sha256: _, ...content } = buildBackup('demo-julia', AT, [{ path: 'recipes/a', fields: {} }]);
  const signed = (savedAs: unknown) => {
    const all = { ...content, savedAs };
    return canonical({ ...all, sha256: createHash('sha256').update(canonical(all)).digest('hex') });
  };
  assert.equal(parseBackup(signed('daily')).documents.length, 1);
  assert.throws(() => parseBackup(signed(1)), /something a backup does not/);
});

test('a changed file and another schema version are refused', () => {
  const written = backupText(buildBackup('demo-julia', AT, [{ path: 'recipes/a', fields: { title: { stringValue: 'Soup' } } }]));
  assert.throws(() => parseBackup(written.replace('Soup', 'Stew')), /SHA-256/);
  assert.throws(() => parseBackup(written.replace('"schemaVersion": 1', '"schemaVersion": 2')), /schema version/);
});

// Written by this code on 30 Dec 2026. A change to how the checksum is made would refuse every backup already saved.
const SAVED = '{"capturedAt":"2026-12-27T00:00:00.000Z","count":1,"documents":[{"fields":{"lines":{"arrayValue":{"values":[{"stringValue":"water"},{"integerValue":"2"}]}},"made":{"mapValue":{"fields":{"by":{"nullValue":null}}}},"tags":{"arrayValue":{}},"title":{"stringValue":"Soup"}},"path":"recipes/a"}],"project":"demo-julia","schemaVersion":1,"sha256":"a578f5b8ee25240f2d345a27c4aa5d27780b7e207f63a153108166c366a59c8f"}';

test('a backup saved before still reads', () => {
  assert.equal(parseBackup(SAVED).documents[0].path, 'recipes/a');
});

test('a capture time that no calendar has is refused', () => {
  assert.throws(() => parseBackup(backupText(buildBackup('demo-julia', '2026-02-30T00:00:00.000Z', []))), /capture time/);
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

/** Writes a backup into `directory` and records it, as a household run does. */
function keep(directory: string, name: string, project = 'demo-julia') {
  const backup = buildBackup(project, AT, []);
  writeFileSync(join(directory, name), backupText(backup));
  format.record(directory, name, backup.sha256);
}

test('old backups go, the newest seven and four weekly ones stay', t => {
  const kept = days.filter(name => !expired(days, 7).includes(name));
  assert.deepEqual(kept, [...days.slice(0, 7), 'julia-2026-12-20.json', 'julia-2026-12-13.json', 'julia-2026-12-06.json', 'julia-2026-11-29.json']);
  const { root, backups } = home(t);
  for (const name of days) keep(backups, name);
  writeFileSync(join(backups, 'julia-2026-01-01.json.bak'), '');
  writeFileSync(join(backups, 'notes.txt'), '');
  assert.equal(prune(root, 7, 'demo-julia').length, 49);
  assert.deepEqual(readdirSync(backups).toSorted(), [...kept, '.julia-written.json', 'julia-2026-01-01.json.bak', 'notes.txt'].toSorted());
});

const command = (script: string, ...args: string[]) => spawnSync(process.execPath, [join(import.meta.dirname, script), ...args], { encoding: 'utf8' });

test('restore will not write into the household library without being told to', t => {
  const file = join(folder(t), 'b.json');
  writeFileSync(file, backupText(buildBackup('julia-home-261225', AT, [])));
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

test('pruning deletes only what it recorded writing there, unchanged, never through a link', t => {
  const { root, backups } = home(t);
  const elsewhere = join(folder(t), 'target.json');
  writeFileSync(elsewhere, backupText(buildBackup('demo-julia', AT, [])));
  // Each is old enough to go, if its name were all that was looked at.
  for (const day of [1, 2, 3, 4]) keep(backups, `julia-2020-01-0${day}.json`);
  rmSync(join(backups, 'julia-2020-01-01.json'));
  symlinkSync(elsewhere, join(backups, 'julia-2020-01-01.json'));
  writeFileSync(join(backups, 'julia-2020-01-02.json'), 'not a backup');
  // Another backup put under a recorded name.
  writeFileSync(join(backups, 'julia-2020-01-03.json'), backupText(buildBackup('demo-julia', '2019-05-05T00:00:00.000Z', [])));
  keep(backups, 'julia-2020-01-04.json', 'demo-other');
  writeFileSync(join(backups, 'julia-2020-01-05.json'), backupText(buildBackup('demo-julia', AT, [])));
  for (const name of days) keep(backups, name);
  const removed = prune(root, 7, 'demo-julia');
  assert.ok(removed.length && removed.every(name => name.startsWith('julia-2026-')), removed.join());
  for (const day of [1, 2, 3, 4, 5]) assert.ok(readdirSync(backups).includes(`julia-2020-01-0${day}.json`), `${day}`);

  // A record that is not this tool's is left as it is, and nothing is deleted.
  writeFileSync(join(backups, '.julia-written.json'), 'someone else');
  assert.throws(() => prune(root, 1, 'demo-julia'), /record/);
  assert.equal(readFileSync(join(backups, '.julia-written.json'), 'utf8'), 'someone else');

  // A link anywhere between the home directory and the folder.
  for (const part of ['.local', join('.local', 'state'), join('.local', 'state', 'julia-backups')]) {
    const real = home(t);
    for (const name of days) keep(real.backups, name);
    const linked = folder(t);
    mkdirSync(join(linked, part, '..'), { recursive: true });
    symlinkSync(join(real.root, part), join(linked, part));
    const before = readdirSync(real.backups);
    assert.throws(() => prune(linked, 1, 'demo-julia'), /link/, part);
    assert.deepEqual(readdirSync(real.backups), before, part);
  }
});

test('a folder swapped for another after the backup is not pruned', t => {
  const { root, backups } = home(t);
  const held = format.openFolder(backups);
  t.after(() => held.close());
  for (const name of days) keep(backups, name);
  renameSync(backups, `${backups}.moved`);
  mkdirSync(backups);
  for (const name of days) keep(backups, name);
  const before = readdirSync(backups);
  assert.throws(() => prune(root, 1, 'demo-julia', held), /replaced/);
  assert.deepEqual(readdirSync(backups), before);
  assert.equal(readdirSync(`${backups}.moved`).length, days.length + 1);
});

test('a port of 0 is a wrong command, and a folder that cannot be read is a failed run', async t => {
  const directory = folder(t);
  const file = join(directory, 'b.json');
  writeFileSync(file, backupText(buildBackup('demo-julia', AT, [])));
  assert.equal(command('backup.ts', '--emulator', '127.0.0.1:0', '--project', 'demo-julia', '--out', join(directory, 'new.json')).status, 1);
  assert.equal(command('restore.ts', file, '--emulator', '127.0.0.1:0', '--project', 'demo-julia').status, 1);
  const sealed = folder(t);
  chmodSync(sealed, 0o300);
  const run = await practice(join(sealed, 'b.json'));
  assert.equal(run.status, 2, run.stderr);
  assert.equal(lastLine(run.stdout).exit, 2);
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
  const household = backupText(buildBackup('julia-home-261225', AT, []));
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

/** Another process that holds the folder's lock until it is killed. */
async function holder(t: TestContext, directory: string) {
  const code = `const { lock } = await import(${JSON.stringify(join(import.meta.dirname, 'backup-lock.ts'))});
    await lock(process.argv[1]); console.log('held'); setInterval(() => {}, 1000);`;
  const child = spawn(process.execPath, ['--input-type=module', '-e', code, directory], { stdio: ['ignore', 'pipe', 'inherit'] });
  const ended = new Promise(done => child.once('exit', done));
  const end = async () => {
    child.kill('SIGKILL');
    await ended;
  };
  t.after(end);
  await new Promise(held => child.stdout.once('data', held));
  return end;
}

test('a second backup does not start while one is running, whatever happens to the files', async t => {
  const directory = folder(t);
  const end = await holder(t, directory);
  for (const attempt of ['as left', 'with every file in the folder removed']) {
    for (const runtime of [process.execPath, 'bun']) {
      const second = spawnSync(runtime, [join(import.meta.dirname, 'backup.ts'), '--emulator', `127.0.0.1:${await deadPort()}`, '--project', 'demo-julia', '--out', join(directory, 'b.json')], { encoding: 'utf8' });
      assert.equal(second.status, 1, `${runtime}, ${attempt}: ${second.stderr}`);
      assert.match(second.stderr, /already running/);
    }
    for (const name of readdirSync(directory)) rmSync(join(directory, name));
  }
  // Killed outright, the holder leaves nothing that could stop the next run.
  await end();
  const next = await practice(join(directory, 'b.json'));
  assert.equal(next.status, 2, next.stderr);
});

test('a run removes the unfinished copies a crashed one left, and nothing else', async t => {
  const directory = folder(t);
  const draft = '.julia-draft-0123456789abcdef.tmp';
  const others = ['notes.tmp', '.julia-draft-mine.tmp', '.julia-backup.lock'];
  for (const name of [draft, ...others]) writeFileSync(join(directory, name), 'made-up words');
  const run = await practice(join(directory, 'b.json'));
  assert.equal(run.status, 2, run.stderr);
  assert.deepEqual(readdirSync(directory).toSorted(), others.toSorted());
});

test('a wrong --emulator is a wrong command', t => {
  const directory = folder(t);
  const file = join(directory, 'b.json');
  writeFileSync(file, backupText(buildBackup('demo-julia', AT, [])));
  for (const emulator of ['nonsense', 'firestore.googleapis.com:443', 'recipes.example/localhost:8080', 'localhost:8080.example', '']) {
    const backup = command('backup.ts', '--emulator', emulator, '--project', 'demo-julia', '--out', join(directory, 'new.json'));
    assert.equal(backup.status, 1, `${emulator}: ${backup.stderr}`);
    const restore = command('restore.ts', file, '--emulator', emulator, '--project', 'demo-julia');
    assert.equal(restore.status, 1, `${emulator}: ${restore.stderr}`);
  }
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

test('a later run of a day gets its own file, and replaces nothing', t => {
  const { root, backups } = home(t);
  const save = (date: string) => {
    const backup = buildBackup('demo-julia', AT, []);
    const path = publish(backups, freeNames(backups, date), () => backupText(backup))!;
    format.record(backups, basename(path), backup.sha256);
    return path;
  };
  const first = save('2026-01-05')!;
  const before = readFileSync(first, 'utf8');
  assert.deepEqual([first, save('2026-01-05'), save('2026-01-05')], ['', '-2', '-3'].map(run => join(backups, `julia-2026-01-05${run}.json`)));
  assert.equal(readFileSync(first, 'utf8'), before);
  assert.equal(statSync(first).mode & 0o777, 0o600);
  // A name that is taken is never written over.
  writeFileSync(join(backups, 'julia-2026-01-06.json'), 'put here by someone else');
  assert.equal(publish(backups, ['julia-2026-01-06.json'], () => 'mine'), undefined);
  assert.equal(readFileSync(join(backups, 'julia-2026-01-06.json'), 'utf8'), 'put here by someone else');
  // All of a day's runs are kept or go together.
  save('2026-01-07');
  assert.deepEqual(prune(root, 1, 'demo-julia').length, 0, 'both older days are the newest of their week');
  assert.deepEqual(expired(readdirSync(backups), 1, 0).toSorted(), ['julia-2026-01-05-2.json', 'julia-2026-01-05-3.json', 'julia-2026-01-05.json', 'julia-2026-01-06.json']);
});

test('a restore the database does not take ends 2 and says it failed, never that it restored', async t => {
  const directory = folder(t);
  const file = join(directory, 'b.json');
  writeFileSync(file, backupText(buildBackup('demo-julia', AT, [{ path: 'recipes/a', fields: {} }])));
  for (const [answer, body, why] of [
    ['403 Forbidden', '{"error":{"status":"PERMISSION_DENIED"}}', /RESTORE FAILED: Firestore answered 403 PERMISSION_DENIED/],
    // A hotel's sign-in page answers 200 to anything.
    ['200 OK', '<html>Sign in to this network</html>', /RESTORE FAILED: Firestore's answer for demo-julia could not be read/],
  ] as const) {
    const server = createServer(socket => socket.once('data', () => {
      socket.end(`HTTP/1.1 ${answer}\r\nContent-Length: ${body.length}\r\nConnection: close\r\n\r\n${body}`);
    }));
    await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
    t.after(() => new Promise(done => server.close(done)));
    const { port } = server.address() as { port: number };
    // Not spawnSync, which would leave this process unable to answer.
    const child = spawn(process.execPath, [join(import.meta.dirname, 'restore.ts'), file, '--emulator', `127.0.0.1:${port}`, '--project', 'demo-julia']);
    let said = '';
    child.stdout.on('data', chunk => (said += chunk));
    child.stderr.on('data', chunk => (said += chunk));
    const status = await new Promise(done => child.on('close', done));
    assert.equal(status, 2, said);
    assert.match(said, why);
    assert.doesNotMatch(said, /Restored/);
  }
});

test('a file is checked against the project it came from and the one it goes into', async t => {
  const directory = folder(t);
  const port = await deadPort();
  const restore = (name: string, from: string, to: string, path: string, fields: Fields) => {
    const file = join(directory, name);
    writeFileSync(file, backupText(buildBackup(from, AT, [{ path, fields }])));
    return command('restore.ts', file, '--emulator', `127.0.0.1:${port}`, '--project', to);
  };
  // A reference to another project than the file's own, even to the one being restored into.
  const stray = restore('stray.json', 'demo-source', 'demo-julia', 'recipes/a', { to: reference('demo-julia') });
  assert.equal(stray.status, 1, stray.stderr);
  // A name that just fits under the short project id and not under the longer one.
  const long = `recipes/${['a', 'b', 'c', 'd'].map(letter => letter.repeat(1500)).join('/')}/${'e'.repeat(82)}`;
  const over = restore('long.json', 'demo-a', 'demo-much-longer-project', long, {});
  assert.equal(over.status, 1, over.stderr);
  assert.match(over.stderr, /no well-formed path/);
});

test('the household project is read at Google, signed in, through every page of its collections', t => {
  const home = folder(t);
  mkdirSync(join(home, '.config', 'configstore'), { recursive: true });
  writeFileSync(join(home, '.config', 'configstore', 'firebase-tools.json'), '{"tokens":{"refresh_token":"made-up"}}');
  // Every request is answered here, by a stand-in for fetch: none leaves this process.
  const script = `
    const root = 'projects/julia-home-261225/databases/(default)/documents';
    const wrong = [];
    globalThis.fetch = async (url, init = {}) => {
      url = String(url);
      const answer = value => new Response(JSON.stringify(value));
      if (url === 'https://oauth2.googleapis.com/token') return answer({ access_token: 'made-up-token' });
      if (!url.startsWith('https://firestore.googleapis.com/v1/' + root) || init.headers.authorization !== 'Bearer made-up-token' || init.headers['content-type'] !== 'application/json') wrong.push(url);
      if (url.endsWith(root + ':listCollectionIds')) return answer(JSON.parse(init.body).pageToken === 'more' ? { collectionIds: ['shopping'] } : { collectionIds: ['recipes'], nextPageToken: 'more' });
      if (url.endsWith(':listCollectionIds')) return answer({});
      const collection = new URL(url).pathname.split('/').at(-1);
      return answer({ documents: [{ name: root + '/' + collection + '/x', createTime: '2026-01-01T00:00:00Z' }] });
    };
    const { connect, readDatabase } = await import(${JSON.stringify(new URL('backup-firestore.ts', import.meta.url).href)});
    const documents = await readDatabase(await connect('julia-home-261225'));
    console.log(JSON.stringify({ paths: documents.map(document => document.path), wrong }));
  `;
  const run = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8', env: { ...process.env, HOME: home }, timeout: 20_000 });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(lastLine(run.stdout), { paths: ['recipes/x', 'shopping/x'], wrong: [] });
});

test('the household backup signs in as this machine, and says so when it has no sign-in', t => {
  // An empty HOME: no Firebase session, so nothing here can reach the real project.
  const run = spawnSync(process.execPath, [join(import.meta.dirname, 'backup.ts')], { encoding: 'utf8', env: { ...process.env, HOME: folder(t) } });
  assert.equal(run.status, 2, run.stderr);
  assert.match(run.stderr, /No Firebase CLI session/);
});
