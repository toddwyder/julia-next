// What `pnpm backup` and `pnpm restore` refuse to do to real data, run as the commands are,
// against this run's own Firestore emulator. Everything stored here is made up.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { connect as connectSocket, createServer } from 'node:net';
import { join } from 'node:path';
import test, { after, before, beforeEach, type TestContext } from 'node:test';

import { startEmulators } from '../lib/firebase-emulators.ts';
import { libraryFor, TEST_EMAIL } from '../lib/test-household.ts';
import { connect, readDatabase, writeDocuments, type Database } from './backup-firestore.ts';
import { backupText, buildBackup, canonical, documentsRoot, prune, type Fields, type StoredDocument, type Value } from './backup-format.ts';
import { scratchDir } from './scratch-dir.mjs';

let emulators: Awaited<ReturnType<typeof startEmulators>>;
let database: Database;
let folder: string;
let host: string;
let project: string;

before(async () => {
  emulators = await startEmulators();
  project = emulators.stack.projectId;
  host = emulators.env.FIRESTORE_EMULATOR_HOST;
  database = await connect(project, host);
}, { timeout: 180_000 });
after(() => emulators?.stop());

beforeEach(async t => {
  mkdirSync(scratchDir, { recursive: true });
  folder = mkdtempSync(join(scratchDir, 'backup-guard-'));
  (t as TestContext).after(() => rmSync(folder, { recursive: true, force: true }));
  assert.equal((await fetch(`http://${host}/emulator/v1/${documentsRoot(project)}`, { method: 'DELETE' })).status, 200);
});

const AT = '2026-12-27T00:00:00.000Z';
const members: StoredDocument = { path: 'household/members', fields: { emails: { arrayValue: { values: [{ stringValue: 'cook@household.test' }] } } } };
const recipes = (count: number): StoredDocument[] => Array.from({ length: count }, (_, index) => ({ path: `recipes/r${index}`, fields: { id: { stringValue: `r${index}` } } }));
/** Makes the library hold exactly these many recipes, and the member list. */
async function library(count: number) {
  await fetch(`http://${host}/emulator/v1/${documentsRoot(project)}`, { method: 'DELETE' });
  await writeDocuments(database, [members, ...recipes(count)]);
}

function command(script: string, args: string[], env: Record<string, string> = {}) {
  return spawnSync(process.execPath, [join(import.meta.dirname, script), ...args], { encoding: 'utf8', env: { ...process.env, ...env } });
}
const backup = (out: string, more: string[] = [], env?: Record<string, string>) =>
  command('backup.ts', ['--emulator', host, '--project', project, '--out', out, ...more], env);
const lastLine = (output: string) => JSON.parse(output.trim().split('\n').at(-1)!);
const day = (date: number) => join(folder, `julia-2026-01-0${date}.json`);

test('only recipes count as recipes, and the last line says how many for a program', async () => {
  await library(3);
  await writeDocuments(database, [{ path: 'recipes/r0/notes/first', fields: {} }]);
  const run = backup(day(1));
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /Backed up 3 recipes/);
  assert.deepEqual(lastLine(run.stdout), { exit: 0, recipes: 3, previousRecipes: null, gone: null, documents: 5, file: day(1) });
});

test('a recipe that vanished while another was added is counted, and an ordinary delete is written as before', async () => {
  await library(10);
  assert.equal(backup(day(1)).status, 0);
  // One deleted and one added: as many as before, but one of them is gone.
  await library(9);
  await writeDocuments(database, [{ path: 'recipes/new', fields: {} }]);
  const swapped = backup(day(2));
  assert.equal(swapped.status, 0, swapped.stderr);
  assert.match(swapped.stdout, /the last backup had 10, 1 of them gone now/);
  assert.deepEqual(lastLine(swapped.stdout), { exit: 0, recipes: 10, previousRecipes: 10, gone: 1, documents: 11, file: day(2) });
  // The newest backup is the one compared: one recipe deleted on purpose since it.
  await library(9);
  const deleted = backup(day(3));
  assert.equal(deleted.status, 0, deleted.stderr);
  assert.deepEqual(lastLine(deleted.stdout), { exit: 0, recipes: 9, previousRecipes: 10, gone: 1, documents: 10, file: day(3) });
  assert.equal(existsSync(day(3)), true);
});

test("the test household's collections and Julia's own counts and sync records are never saved, counted or restored", async () => {
  await library(3);
  // The household project holds these beside the recipes; one saved would stop every backup.
  const theirs = [...Object.values(libraryFor(TEST_EMAIL)), 'usage', 'keepSync', 'keepImported', 'keepSignIn', 'recipeIndex'];
  await writeDocuments(database, [...theirs.map(name => `${name}/x`), 'testRecipes/x/notes/first'].map(path => ({ path, fields: {} })));
  const run = backup(day(1));
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(lastLine(run.stdout), { exit: 0, recipes: 3, previousRecipes: null, gone: null, documents: 4, file: day(1) });
  await fetch(`http://${host}/emulator/v1/${documentsRoot(project)}`, { method: 'DELETE' });
  const back = command('restore.ts', [day(1), '--emulator', host, '--project', project]);
  assert.equal(back.status, 0, back.stderr);
  assert.deepEqual((await readDatabase(database)).map(document => document.path).toSorted(), ['household/members', 'recipes/r0', 'recipes/r1', 'recipes/r2']);
});

/** The ids the household's recipe index has an entry for, each with a server's time. */
async function indexed() {
  const answer = await fetch(`http://${host}/v1/${documentsRoot(project)}/recipeIndex/all`, { headers: { authorization: 'Bearer owner' } });
  const { fields } = await answer.json() as { fields: { v: { mapValue: { fields: Record<string, { timestampValue?: string }> } } } };
  const entries = Object.entries(fields.v.mapValue.fields);
  assert.ok(entries.every(([, value]) => value.timestampValue));
  return entries.map(([id]) => id).toSorted();
}

test('restoring gives every restored recipe its index entry, leaves the others, and counts only documents', async () => {
  // Ids with a hyphen or a backquote have to be quoted in a field path.
  const odd = ['samsung-1a', 'a`b\\c', '7f3e-uuid'].map(id => ({ path: `recipes/${id}`, fields: { id: { stringValue: id } } }));
  await writeDocuments(database, [members, ...odd]);
  assert.deepEqual(await indexed(), odd.map(document => document.path.slice(8)).toSorted());
  assert.equal(await writeDocuments(database, recipes(501)), 501);
  assert.equal((await indexed()).length, 504);
});

test('a write the database refuses says why and how far it got', async () => {
  // Firestore keeps ids like __a__ for itself. Writing directly skips the check that refuses one first.
  await assert.rejects(writeDocuments(database, [{ path: 'recipes/__a__', fields: {} }]), {
    message: `Firestore answered 400 INVALID_ARGUMENT for ${project}. 0 of 1 documents were written; running it again is safe`,
  });
});

test('a database with more collections than one answer lists is read whole', async () => {
  const paths = Array.from({ length: 301 }, (_, index) => `c${index}/x`);
  await writeDocuments(database, paths.map(path => ({ path, fields: {} })));
  assert.deepEqual((await readDatabase(database)).map(document => document.path).toSorted(), paths.toSorted());
});

test('a backup costs a query a page of documents, and asks nothing about each one', async t => {
  await library(4);
  await writeDocuments(database, [{ path: 'recipes/r0/notes/first', fields: {} }, { path: 'recipes/gone/notes/orphan', fields: {} }]);
  const asked: string[] = [];
  const real = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', (url: string, init: RequestInit) => {
    asked.push(url.split('/documents')[1]);
    return real(url, init);
  });
  // 4 recipes, 2 notes, the member list and the index restoring writes: 8 documents, 3 at a time.
  const held = await readDatabase(database, 3);
  assert.deepEqual(held.map(document => document.path), [
    'household/members', 'recipes/gone/notes/orphan', 'recipes/r0', 'recipes/r0/notes/first', 'recipes/r1', 'recipes/r2', 'recipes/r3',
  ]);
  assert.deepEqual(asked, Array(4).fill(':runQuery'));
});

test('an answer that is not whole, or a document with no place, fails the read', async t => {
  const document = (name: string) => ({ document: { name, fields: {} } });
  const inside = `${documentsRoot(project)}/recipes/r0`;
  const end = { readTime: '2026-12-01T00:00:00Z' };
  let pages: [unknown, number?][] = [];
  t.mock.method(globalThis, 'fetch', async () => {
    const [body, status = 200] = pages.shift()!;
    return Response.json(body, { status });
  });
  for (const [second, why] of [
    [[{ error: { status: 'UNAVAILABLE' } }], /not whole/],
    [{}, /not whole/],
    [[], /not whole/],
    [[{}], /not whole/],
    [[{ done: true }], /not whole/],
    [[end, {}], /not whole/],
    [[{ readTime: true }], /not whole/],
    [[{ readTime: 'invalid' }], /not whole/],
    [[{ readTime: 'invalid', done: true }, end], /not whole/],
    [[document(`${documentsRoot('demo-other')}/recipes/r1`)], /cannot place/],
    [[document(`${documentsRoot(project)}/recipes`)], /cannot place/],
  ] as const) {
    pages = [[[document(inside)]], [second], [[end]]];
    await assert.rejects(readDatabase(database), why);
  }
  pages = [[[document(inside)]], [{}, 503]];
  await assert.rejects(readDatabase(database), /answered 503/);
  // Firestore's own empty answer is the one that ends it.
  pages = [[[document(inside)]], [[end]]];
  assert.equal((await readDatabase(database)).length, 1);
  // A row that only says the answer is done may close a page or the empty answer.
  pages = [[[document(inside), { done: true }]], [[end, { done: true }]]];
  assert.equal((await readDatabase(database)).length, 1);
});

test('any other collection Julia does not know still stops the backup, one that only looks like a test one too', async () => {
  for (const path of ['pantry/p1', 'testimonials/t1']) {
    await library(3);
    await writeDocuments(database, [{ path, fields: {} }]);
    const run = backup(day(1));
    assert.equal(run.status, 2, `${path}: ${run.stdout}`);
    assert.match(run.stderr, /a collection Julia does not keep/);
    assert.equal(existsSync(day(1)), false);
  }
});

test('a library with no member list was not read whole, so nothing is written', async () => {
  await writeDocuments(database, recipes(2));
  const run = backup(day(1));
  assert.equal(run.status, 2, run.stdout);
  assert.match(run.stderr, /household\/members/);
  assert.equal(existsSync(day(1)), false);
});

test('a second run never replaces the file, even with as many recipes in it', async () => {
  await library(10);
  assert.equal(backup(day(1)).status, 0);
  const good = readFileSync(day(1), 'utf8');
  // One recipe deleted and another added: the same count, but only the old file has the first.
  await library(9);
  await writeDocuments(database, [{ path: 'recipes/new', fields: {} }]);
  for (const more of [[], ['--allow-shrink']]) {
    const run = backup(day(1), more);
    assert.equal(run.status, 1, run.stdout);
    assert.equal(readFileSync(day(1), 'utf8'), good);
  }
  assert.deepEqual(readdirSync(folder), ['julia-2026-01-01.json']);
});

/**
 * Runs a backup to `out` through a relay that passes every byte to the emulator, and does `act` as
 * the first request goes by: after the command has looked at the destination, before it can save.
 */
async function duringRead(t: TestContext, out: string, act: () => void) {
  let acted = false;
  const [address, port] = host.split(':');
  const relay = createServer(client => {
    const emulator = connectSocket(Number(port), address);
    client.once('data', first => {
      if (!acted) act();
      acted = true;
      emulator.write(first);
      client.pipe(emulator);
    });
    emulator.pipe(client);
    client.on('error', () => emulator.destroy());
    emulator.on('error', () => client.destroy());
  });
  await new Promise<void>(done => relay.listen(0, '127.0.0.1', done));
  t.after(() => relay.close());
  const through = `127.0.0.1:${(relay.address() as { port: number }).port}`;
  const child = spawn(process.execPath, [join(import.meta.dirname, 'backup.ts'), '--emulator', through, '--project', project, '--out', out], { stdio: 'ignore' });
  const exit = await new Promise(done => child.once('exit', done));
  assert.ok(acted);
  return exit;
}

test('a file that appears while the library is being read is left as it is', async t => {
  await library(3);
  assert.equal(await duringRead(t, day(1), () => writeFileSync(day(1), 'put here by someone else')), 1);
  assert.equal(readFileSync(day(1), 'utf8'), 'put here by someone else');
  assert.deepEqual(readdirSync(folder), ['julia-2026-01-01.json']);
});

test('a destination that turns into a checkout while the library is being read gets nothing', async t => {
  await library(3);
  // Looks like a checkout of the app, without being this one.
  const checkout = join(folder, 'checkout');
  mkdirSync(join(checkout, '.git'), { recursive: true, mode: 0o700 });
  writeFileSync(join(checkout, 'package.json'), '{"name":"julia-next"}');
  const out = join(folder, 'out');
  mkdirSync(out, { mode: 0o700 });
  const exit = await duringRead(t, join(out, 'b.json'), () => {
    renameSync(out, join(folder, 'moved'));
    symlinkSync(checkout, out);
  });
  assert.equal(exit, 2);
  assert.deepEqual(readdirSync(checkout).toSorted(), ['.git', 'package.json']);
  assert.deepEqual(readdirSync(join(folder, 'moved')), []);
});

test('the last backup counts whatever its name, and none with no recipes is saved unasked', async () => {
  const named = (name: string) => join(folder, name);
  await library(0);
  const first = backup(named('first.json'));
  assert.equal(first.status, 4, first.stdout);
  await library(10);
  assert.equal(backup(named('yesterday.json')).status, 0);
  for (const count of [0, 5]) {
    await library(count);
    const run = backup(named('today.json'));
    assert.equal(run.status, 4, run.stdout);
    assert.equal(lastLine(run.stdout).previousRecipes, 10);
    assert.equal(existsSync(named('today.json')), false);
  }
  await library(0);
  assert.equal(backup(named('today.json'), ['--allow-shrink']).status, 0);
});

test('a backup brought in from elsewhere is never pruned, whatever it is called', async () => {
  await library(1);
  const home = join(folder, 'home');
  const backups = join(home, '.local', 'state', 'julia-backups');
  mkdirSync(backups, { recursive: true, mode: 0o700 });
  // Saved with --out somewhere else under dated names, then copied in: six weeks of them.
  const names = ['01-05', '01-12', '01-19', '01-26', '02-02', '02-09'].map(date => `julia-2026-${date}.json`);
  for (const name of names) {
    assert.equal(backup(join(folder, name)).status, 0);
    copyFileSync(join(folder, name), join(backups, name));
  }
  assert.deepEqual(prune(home, 1, project), []);
  assert.deepEqual(readdirSync(backups).toSorted(), names);
});

test('a file with anything odd about it besides its documents is refused, and never quoted', async () => {
  const marker = 'synthetic secret stew';
  const whole = buildBackup(project, AT, recipes(2));
  const { sha256: _, ...content } = whole;
  const signed = (changed: object) => {
    const all = { ...content, ...changed };
    return canonical({ ...all, sha256: createHash('sha256').update(canonical(all)).digest('hex') });
  };
  const file = join(folder, 'odd.json');
  for (const changed of [
    { capturedAt: marker }, { project: marker }, { capturedAt: '2026-13-45T00:00:00.000Z' }, { note: marker },
    { schemaVersion: marker }, { count: marker }, { documents: [{ path: 'recipes/a', fields: {}, note: marker }], count: 1 },
  ]) {
    writeFileSync(file, signed(changed));
    const run = command('restore.ts', [file, '--emulator', host, '--project', project]);
    assert.equal(run.status, 1, `${Object.keys(changed)}: ${run.stdout}`);
    assert.ok(!`${run.stdout}${run.stderr}`.includes(marker), run.stderr);
    assert.deepEqual(await readDatabase(database), []);
  }
});

test('a much smaller library than the last backup is refused unless allowed', async () => {
  await library(10);
  assert.equal(backup(day(1)).status, 0);
  for (const count of [0, 7]) {
    await library(count);
    const run = backup(day(2));
    assert.equal(run.status, 4, run.stdout);
    assert.match(run.stderr, new RegExp(`${count} recipes.*10`));
    assert.deepEqual(lastLine(run.stdout), { exit: 4, recipes: count, previousRecipes: 10, gone: 10 - count, documents: count + 1, file: day(2) });
    assert.equal(existsSync(day(2)), false);
  }
  await library(8);
  assert.equal(backup(day(2)).status, 0, 'a fifth fewer is allowed');
  await library(0);
  assert.equal(backup(day(3), ['--allow-shrink']).status, 0);
});

test('a run with --out never prunes the household folder', async () => {
  const household = join(folder, '.local', 'state', 'julia-backups');
  mkdirSync(household, { recursive: true });
  const old = backupText(buildBackup('julia-home-261225', AT, []));
  const names = Array.from({ length: 20 }, (_, index) => `julia-2025-01-${String(index + 1).padStart(2, '0')}.json`);
  for (const name of names) writeFileSync(join(household, name), old);
  await library(1);
  const run = backup(day(1), ['--keep', '1'], { HOME: folder });
  assert.equal(run.status, 1, run.stdout);
  assert.deepEqual(readdirSync(household).toSorted(), names);
});

test('one bad value anywhere in a file means nothing is restored', async () => {
  const file = join(folder, 'bad.json');
  const bad: [string, StoredDocument][] = [
    ['a bad value', { path: 'recipes/zz', fields: { count: { integerValue: 'many' } } }],
    ['an unknown type', { path: 'recipes/zz', fields: { list: { arrayValue: { values: [{ colourValue: 'red' }] } } } }],
    ['a collection that is not kept', { path: 'elsewhere/zz', fields: {} }],
    ['half a path', { path: 'recipes', fields: {} }],
    ['the same document twice', { path: 'recipes/r0', fields: {} }],
  ];
  for (const [what, document] of bad) {
    // Sorted last, or beside its twin: 200 good documents fill the first batch.
    writeFileSync(file, backupText(buildBackup(project, AT, [...recipes(200), document])));
    const run = command('restore.ts', [file, '--emulator', host, '--project', project]);
    assert.equal(run.status, 1, `${what}: ${run.stdout}${run.stderr}`);
    assert.deepEqual(await readDatabase(database), [], what);
  }
});

const text = (stringValue: string) => ({ stringValue });
const nested = (levels: number): Value => (levels === 0 ? text('bottom') : { mapValue: { fields: { d: nested(levels - 1) } } });
const restore = (documents: StoredDocument[], more: string[] = []) => {
  const file = join(folder, 'limits.json');
  writeFileSync(file, backupText(buildBackup(project, AT, documents)));
  return command('restore.ts', [file, '--emulator', host, '--project', project, ...more]);
};

test("a value over one of Firestore's limits means nothing is restored", async () => {
  const over: [string, Fields][] = [
    ['a long field name', { ['n'.repeat(1501)]: text('x') }],
    ['a long field path', { ['a'.repeat(800)]: { mapValue: { fields: { ['b'.repeat(800)]: text('x') } } } }],
    ['too deep', { deep: nested(21) }],
    ['too large', { a: text('x'.repeat(600_000)), b: text('x'.repeat(600_000)) }],
    ['half a character', { a: text('\ud800') }],
    ['a reserved map', { m: { mapValue: { fields: { __type__: text('other') } } } }],
    ['bytes that are not base64', { b: { bytesValue: 'A' } }],
  ];
  for (const [what, fields] of over) {
    const run = restore([...recipes(200), { path: 'recipes/zz', fields }]);
    assert.equal(run.status, 1, `${what}: ${run.stdout}${run.stderr}`);
    assert.deepEqual(await readDatabase(database), [], what);
  }
});

test('values at the limits are restored', async () => {
  const run = restore([{ path: `recipes/${'i'.repeat(1500)}`, fields: { ['n'.repeat(1500)]: text('x'), deep: nested(20), big: text('x'.repeat(1_000_000)) } }]);
  assert.equal(run.status, 0, run.stderr);
});

test('a restore too large to be all or nothing asks first', async () => {
  const refused = restore(recipes(501));
  assert.equal(refused.status, 1, refused.stdout);
  assert.match(refused.stderr, /--i-know-it-may-be-partial/);
  assert.deepEqual(await readDatabase(database), []);
  const run = restore(recipes(501), ['--i-know-it-may-be-partial']);
  assert.equal(run.status, 0, run.stderr);
  assert.equal((await readDatabase(database)).length, 501);
});

test('bytes that are not Base64 at the end of a large file write nothing, with the flag or without', async () => {
  const documents = [...recipes(500), { path: 'recipes/zz', fields: { b: { bytesValue: 'AB==' } } }];
  for (const more of [[], ['--i-know-it-may-be-partial']]) {
    const run = restore(documents, more);
    assert.equal(run.status, 1, `${more}: ${run.stdout}`);
    assert.match(run.stderr, /cannot store/);
    assert.deepEqual(await readDatabase(database), []);
  }
});

test('a document too large to send is named before anything is written', async () => {
  // Small in Firestore, one byte each, and many times that as a request.
  const flags = { arrayValue: { values: Array.from({ length: 500_000 }, () => ({ booleanValue: true })) } };
  const run = restore([...recipes(201), { path: 'recipes/synthetic-secret-stew', fields: { flags } }], ['--i-know-it-may-be-partial']);
  assert.equal(run.status, 1, run.stdout);
  assert.match(run.stderr, /too large to send.*[0-9a-f]{8}/);
  assert.ok(!`${run.stdout}${run.stderr}`.includes('secret-stew'), run.stderr);
  assert.deepEqual(await readDatabase(database), []);
});

const shopping: StoredDocument = {
  path: 'shopping/s1',
  fields: { id: text('s1'), name: text('Milk'), aisle: text('dairy'), done: { booleanValue: false }, createdAt: text(AT) },
};

test('the shopping list is backed up and put back, and does not count as recipes', async () => {
  await library(3);
  await writeDocuments(database, [shopping]);
  const run = backup(day(1));
  assert.equal(run.status, 0, run.stderr);
  assert.equal(lastLine(run.stdout).recipes, 3);
  await fetch(`http://${host}/emulator/v1/${documentsRoot(project)}`, { method: 'DELETE' });
  const back = command('restore.ts', [day(1), '--emulator', host, '--project', project]);
  assert.equal(back.status, 0, back.stderr);
  assert.deepEqual((await readDatabase(database)).find(document => document.path === 'shopping/s1'), shopping);
});

test('a backup made before there was a shopping list still restores, and leaves the list alone', async () => {
  const file = join(folder, 'old.json');
  writeFileSync(file, backupText(buildBackup(project, AT, [members, ...recipes(2)])));
  await writeDocuments(database, [shopping]);
  const run = command('restore.ts', [file, '--emulator', host, '--project', project]);
  assert.equal(run.status, 0, run.stderr);
  assert.equal((await readDatabase(database)).length, 4);
});

test('--test-site never writes into the household project, whatever else is asked', () => {
  const file = join(folder, 'copy.json');
  writeFileSync(file, backupText(buildBackup('julia-home-261225', AT, [members])));
  for (const more of [['--project', 'julia-home-261225'], ['--project', 'julia-home-261225', '--really-household'], ['--really-household'], ['--project', project]]) {
    const run = command('restore.ts', [file, '--test-site', ...more, '--emulator', host]);
    assert.equal(run.status, 1, `${more}: ${run.stdout}`);
    assert.match(run.stderr, /--test-site writes only into julia-test-261230: a write to julia-home-261225 or any other project is refused/);
  }
});

test('the household library can be put back, told to and one file at a time', async () => {
  const file = join(folder, 'household.json');
  writeFileSync(file, backupText(buildBackup('julia-home-261225', AT, [members, ...recipes(2)])));
  // The emulator stands in for the household project. An empty HOME holds no sign-in, so that a
  // restore that lost its way to the emulator could not reach the real one.
  const restore = (...more: string[]) => command('restore.ts', [file, ...more, '--project', 'julia-home-261225', '--really-household', '--emulator', host], { HOME: folder });
  const two = restore(file);
  assert.equal(two.status, 1, two.stdout);
  const run = restore();
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /Restored 3 of 3 documents into julia-home-261225/);
  assert.equal((await readDatabase(await connect('julia-home-261225', host))).length, 3);
  const testSite = command('restore.ts', [file, '--test-site', '--emulator', host], { HOME: folder });
  assert.equal(testSite.status, 0, testSite.stderr);
  assert.match(testSite.stdout, /Restored 3 of 3 documents into julia-test-261230/);
});
