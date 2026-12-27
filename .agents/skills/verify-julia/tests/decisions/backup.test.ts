// A real backup and a real restore, run as the commands are, against this run's own Firestore
// emulator. The recipes here are made up.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

import { startEmulators } from '../../../../../lib/firebase-emulators.ts';
import { connect, readDatabase, writeDocuments } from '../../../../../scripts/backup-firestore.ts';
import { canonical, documentsRoot, parseBackup, type Fields, type StoredDocument } from '../../../../../scripts/backup-format.ts';
import { scratchDir } from '../../../../../scripts/scratch-dir.mjs';

const ROOT = join(import.meta.dirname, '../../../../..');
/** More than two pages of a read and two batches of a write. */
const RECIPES = 650;

const text = (stringValue: string) => ({ stringValue });
const recipe = (id: string): Fields => ({
  id: text(id), title: text(`Made-up stew ${id}`), ingredients: text('1 onion\n2 cups stock'), steps: text('Chop.\nSimmer.'), createdAt: text('2026-12-01T10:00:00.000Z'),
});

/** One of every type Firestore stores. */
const everyType = (project: string): Fields => ({
  nothing: { nullValue: null },
  yes: { booleanValue: true },
  whole: { integerValue: '9223372036854775807' },
  wholeDouble: { doubleValue: 5 },
  fraction: { doubleValue: 0.1 },
  minusZero: { doubleValue: -0 },
  notANumber: { doubleValue: 'NaN' },
  endless: { doubleValue: '-Infinity' },
  when: { timestampValue: '2026-12-01T10:00:00.123456Z' },
  words: text('crème “fraîche”\n'),
  bytes: { bytesValue: 'AAEC/w==' },
  other: { referenceValue: `${documentsRoot(project)}/recipes/r000` },
  place: { geoPointValue: { latitude: 51.5, longitude: -0.12 } },
  list: { arrayValue: { values: [{ integerValue: '1' }, { mapValue: { fields: { deep: { nullValue: null } } } }] } },
  emptyList: { arrayValue: {} },
  map: { mapValue: { fields: { z: text('last'), a: { arrayValue: { values: [text('first')] } } } } },
  emptyMap: { mapValue: {} },
  vector: { mapValue: { fields: { __type__: text('__vector__'), value: { arrayValue: { values: [{ doubleValue: 1.5 }] } } } } },
});

test("If recipes are deleted, I can get them back from yesterday's backup.", { timeout: 300_000 }, async t => {
  const emulators = await startEmulators();
  t.after(emulators.stop);
  mkdirSync(scratchDir, { recursive: true });
  const folder = mkdtempSync(join(scratchDir, 'backup-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));

  const project = emulators.stack.projectId;
  const host = emulators.env.FIRESTORE_EMULATOR_HOST;
  const database = await connect(project, host);
  const run = (script: string, ...args: string[]) => execFileSync(process.execPath, [join(ROOT, 'scripts', script), ...args], { encoding: 'utf8' });
  const stored = async () => canonical((await readDatabase(database)).toSorted((a, b) => a.path.localeCompare(b.path)));
  const wipe = async () => {
    const response = await fetch(`http://${host}/emulator/v1/${documentsRoot(project)}`, { method: 'DELETE' });
    assert.equal(response.status, 200);
  };

  const recipes: StoredDocument[] = Array.from({ length: RECIPES }, (_, index) => {
    const id = `r${String(index).padStart(3, '0')}`;
    return { path: `recipes/${id}`, fields: recipe(id) };
  });
  await writeDocuments(database, [
    ...recipes,
    { path: 'recipes/every-type', fields: everyType(project) },
    { path: 'recipes/r000/notes/first', fields: { words: text('under a recipe') } },
    { path: 'recipes/gone/notes/orphan', fields: { words: text('under a recipe that is not there') } },
    { path: 'recipes/empty', fields: {} },
    { path: 'household/members', fields: { emails: { arrayValue: { values: [text('cook@household.test')] } } } },
    { path: 'usage/ai-reads-2026-12-01', fields: { count: { integerValue: '4' } } },
  ]);
  await fetch(`http://${host}/v1/${documentsRoot(project)}/usage/ai-reads-2026-12-01`, { method: 'DELETE', headers: { authorization: 'Bearer owner' } });
  const before = await stored();

  const file = join(folder, 'yesterday.json');
  const said = run('backup.ts', '--emulator', host, '--project', project, '--out', file);
  assert.match(said, new RegExp(`Backed up ${RECIPES + 2} recipes`));
  assert.equal(statSync(file).mode & 0o777, 0o600);
  const backup = parseBackup(readFileSync(file, 'utf8'));
  assert.equal(backup.count, RECIPES + 5);

  await wipe();
  assert.equal(await stored(), '[]');
  run('restore.ts', file, '--emulator', host, '--project', project, '--i-know-it-may-be-partial');
  assert.equal(await stored(), before);

  // A recipe kept after the backup is not deleted by restoring.
  await writeDocuments(database, [{ path: 'recipes/since', fields: recipe('since') }]);
  run('restore.ts', file, '--emulator', host, '--project', project, '--i-know-it-may-be-partial');
  const after = await readDatabase(database);
  assert.equal(after.length, backup.count + 1);
  assert.ok(after.some(document => document.path === 'recipes/since'));
});
