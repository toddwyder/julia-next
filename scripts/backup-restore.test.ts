// What `pnpm backup` and `pnpm restore` refuse to do to real data, run as the commands are,
// against this run's own Firestore emulator. Everything stored here is made up.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test, { after, before, beforeEach, type TestContext } from 'node:test';

import { startEmulators } from '../lib/firebase-emulators.ts';
import { connect, readDatabase, writeDocuments, type Database } from './backup-firestore.ts';
import { backupText, buildBackup, documentsRoot, type StoredDocument } from './backup-format.ts';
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
  assert.deepEqual(lastLine(run.stdout), { exit: 0, recipes: 3, previousRecipes: null, documents: 5, file: day(1) });
});

test('a library with no member list was not read whole, so nothing is written', async () => {
  await writeDocuments(database, recipes(2));
  const run = backup(day(1));
  assert.equal(run.status, 2, run.stdout);
  assert.match(run.stderr, /household\/members/);
  assert.equal(existsSync(day(1)), false);
});

test('a same-day retry after recipes are deleted keeps the good file', async () => {
  await library(10);
  assert.equal(backup(day(1)).status, 0);
  const good = readFileSync(day(1), 'utf8');
  for (const [count, more] of [[0, []], [7, []], [9, []], [0, ['--allow-shrink']]] as const) {
    await library(count);
    const run = backup(day(1), [...more]);
    assert.equal(run.status, 4, `${count} ${more}: ${run.stdout}${run.stderr}`);
    assert.equal(readFileSync(day(1), 'utf8'), good);
  }
  assert.deepEqual(readdirSync(folder), ['julia-2026-01-01.json']);
});

test('a much smaller library than the last backup is refused unless allowed', async () => {
  await library(10);
  assert.equal(backup(day(1)).status, 0);
  for (const count of [0, 7]) {
    await library(count);
    const run = backup(day(2));
    assert.equal(run.status, 4, run.stdout);
    assert.match(run.stderr, new RegExp(`${count} recipes.*10`));
    assert.deepEqual(lastLine(run.stdout), { exit: 4, recipes: count, previousRecipes: 10, documents: count + 1, file: day(2) });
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
  const old = backupText(buildBackup('julia-home-261225', 'now', []));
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
    writeFileSync(file, backupText(buildBackup(project, 'now', [...recipes(200), document])));
    const run = command('restore.ts', [file, '--emulator', host, '--project', project]);
    assert.equal(run.status, 1, `${what}: ${run.stdout}${run.stderr}`);
    assert.deepEqual(await readDatabase(database), [], what);
  }
});
