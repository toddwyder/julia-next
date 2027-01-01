// The Keep sync's writes, against this run's own Firestore emulator. Everything stored here is made up.
import assert from 'node:assert/strict';
import test, { after, before, beforeEach } from 'node:test';

import { startEmulators } from '../lib/firebase-emulators.ts';
import { connect, type Database } from './backup-firestore.ts';
import { documentsRoot } from './backup-format.ts';
import { readSignIn, readStatus, removeSignIn, saveToJulia, writeStatus } from './keep-firestore.ts';

let emulators: Awaited<ReturnType<typeof startEmulators>>;
let database: Database;
let base: string;

before(async () => {
  emulators = await startEmulators();
  database = await connect(emulators.stack.projectId, emulators.env.FIRESTORE_EMULATOR_HOST);
  base = `${database.origin}/v1/${documentsRoot(database.project)}`;
}, { timeout: 180_000 });
after(() => emulators?.stop());
beforeEach(async () => {
  assert.equal((await fetch(`${database.origin}/emulator/v1/${documentsRoot(database.project)}`, { method: 'DELETE' })).status, 200);
});

const owner = { authorization: 'Bearer owner' };
const listed = async () => ((await (await fetch(`${base}/shopping`, { headers: owner })).json() as any).documents ?? [])
  .map((document: any) => document.fields.name.stringValue).sort();

test('a said line lands on the list once, however often Keep still holds it', async () => {
  const lines = [{ id: 'a', text: 'oregano' }];
  assert.deepEqual(await saveToJulia(database, lines), { had: lines, added: 1 });
  assert.deepEqual(await saveToJulia(database, lines), { had: lines, added: 0 });
  assert.deepEqual(await listed(), ['oregano']);
});

test('once had, a line is not added again after it was ticked and cleared', async () => {
  await saveToJulia(database, [{ id: 'a', text: 'oregano' }]);
  const documents = (await (await fetch(`${base}/shopping`, { headers: owner })).json() as any).documents;
  await fetch(`${database.origin}/v1/${documents[0].name}`, { method: 'DELETE', headers: owner });
  await saveToJulia(database, [{ id: 'a', text: 'oregano' }]);
  assert.deepEqual(await listed(), []);
});

test('what was removed from a line\'s menu does not swallow the same thing said again', async () => {
  await saveToJulia(database, [{ id: 'a', text: 'oregano' }]);
  const [{ name }] = (await (await fetch(`${base}/shopping`, { headers: owner })).json() as any).documents;
  // Removed and then un-ticked by a phone that had not heard of the removal.
  await fetch(`${database.origin}/v1/${name}?updateMask.fieldPaths=removed`, { method: 'PATCH', headers: owner, body: JSON.stringify({ fields: { removed: { booleanValue: true } } }) });
  assert.equal((await saveToJulia(database, [{ id: 'b', text: 'oregano' }])).added, 1);
});

test('the same thing said twice is one entry, and both lines may be cleared', async () => {
  const lines = [{ id: 'a', text: 'oregano' }, { id: 'b', text: 'Oregano' }];
  assert.deepEqual(await saveToJulia(database, lines), { had: lines, added: 1 });
  assert.deepEqual(await listed(), ['oregano']);
});

test('a write the database refuses leaves nothing that may be cleared from Keep', async () => {
  await assert.rejects(saveToJulia({ ...database, token: 'not-a-sign-in' }, [{ id: 'a', text: 'oregano' }]));
  assert.deepEqual(await listed(), []);
});

test('the status the screen reads is kept whole', async () => {
  assert.equal(await readStatus(database), undefined);
  const status = { startedAt: '2026-01-01T00:00:00.000Z', lastSyncAt: '2026-01-02T00:00:00.000Z', needsPerson: true };
  await writeStatus(database, status);
  assert.deepEqual(await readStatus(database), status);
});

test('a sign-in code is removed once used, unless a newer one has taken its place', async () => {
  const leave = (code: string) => fetch(`${base}/keepSignIn/pending`, {
    method: 'PATCH', headers: owner, body: JSON.stringify({ fields: { code: { stringValue: code } } }),
  });
  await leave('first');
  const first = (await readSignIn(database))!;
  await leave('second');
  await removeSignIn(database, first.version);
  const second = (await readSignIn(database))!;
  assert.equal(second.code, 'second');
  await removeSignIn(database, second.version);
  assert.equal(await readSignIn(database), undefined);
});
