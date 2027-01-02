// What the sync calls a sign-in that is missing or refused, and how often it looks for a new one.
// Most cases run the sync itself for one round, against this run's own Firestore emulator.
import assert from 'node:assert/strict';
import { execFile, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { after, before } from 'node:test';
import { promisify } from 'node:util';

import { startEmulators } from '../lib/firebase-emulators.ts';
import { lookEvery } from './keep-account.ts';
import { KeepError } from './keep-helper.ts';
import { failureOf } from './keep-report.ts';

let emulators: Awaited<ReturnType<typeof startEmulators>>;
before(async () => { emulators = await startEmulators(); }, { timeout: 180_000 });
after(() => emulators?.stop());

/** One round of the sync, from an empty home: the `keep-sync` codes it sent. */
async function codes({ status, account, database }: { status?: Record<string, unknown>; account?: string; database?: string } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'julia-keep-'));
  const documents = `http://${emulators.env.FIRESTORE_EMULATOR_HOST}/v1/projects/${emulators.stack.projectId}/databases/(default)/documents`;
  try {
    await fetch(`${documents}/keepSync/status`, { method: 'DELETE', headers: { Authorization: 'Bearer owner' } });
    if (status) {
      const fields = Object.fromEntries(Object.entries(status).map(([name, value]) => [name, typeof value === 'boolean' ? { booleanValue: value } : { stringValue: value }]));
      const written = await fetch(`${documents}/keepSync/status`, { method: 'PATCH', headers: { Authorization: 'Bearer owner' }, body: JSON.stringify({ fields }) });
      assert.equal(written.status, 200);
    }
    if (account !== undefined) {
      mkdirSync(join(home, '.local/state/julia-keep'), { recursive: true });
      writeFileSync(join(home, '.local/state/julia-keep/master-token'), account);
    }
    const { stdout } = await promisify(execFile)(process.execPath, [join(import.meta.dirname, 'keep-sync.ts'), '--once'], {
      // This PATH holds no 1Password, so no event leaves the server.
      env: { NODE_ENV: 'test', HOME: home, PATH: '/usr/bin:/bin', JULIA_KEEP_EMULATOR: database ?? emulators.env.FIRESTORE_EMULATOR_HOST, JULIA_KEEP_PROJECT: emulators.stack.projectId },
      timeout: 60_000,
    });
    return stdout.split('\n').filter(line => line.startsWith('{')).map(line => JSON.parse(line).code);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

const HOURS_AGO = new Date(Date.now() - 5 * 3_600_000).toISOString();

test('before any sign-in was kept, the sync says only that, however long it has waited', async () => {
  assert.deepEqual(await codes(), ['never-signed-in']);
  assert.deepEqual(await codes({ status: { startedAt: HOURS_AGO, needsPerson: true } }), ['never-signed-in']);
  // A code Google refused was never a sign-in.
  assert.deepEqual(await codes({ status: { startedAt: HOURS_AGO, needsPerson: true, codeAt: HOURS_AGO, codeRefused: true } }), ['never-signed-in']);
  assert.equal(lookEvery(undefined), 60_000);
});

test('after a sign-in, a missing one is not-signed-in, and stale is said', async () => {
  assert.deepEqual(await codes({ status: { startedAt: HOURS_AGO, needsPerson: false, lastSyncAt: HOURS_AGO } }), ['not-signed-in', 'stale']);
  assert.deepEqual(await codes({ status: { startedAt: HOURS_AGO, needsPerson: false, codeAt: HOURS_AGO, codeRefused: false } }), ['not-signed-in', 'stale']);
});

test('a sign-in that cannot be read is failed, never never-signed-in', async () => {
  assert.deepEqual(await codes({ account: 'not json' }), ['failed']);
  // Nothing listens here, so whether one was ever kept cannot be read.
  assert.deepEqual(await codes({ database: '127.0.0.1:1' }), ['failed']);
});

test('a refused sign-in is still rejected, and a new one is looked for every 5 seconds', () => {
  assert.deepEqual(failureOf(new KeepError('rejected')), { problem: 'rejected', needsPerson: true });
  assert.equal(lookEvery({ email: 'a@b.test', token: 'made-up' }), 5_000);
});

// The helper itself, run with stand-ins for its two libraries, so no Google account and no
// installed gkeepapi is needed. The stand-in Keep holds the notes named in notes.json.
const GKEEPAPI = `
import json, os, sys

HERE = os.path.dirname(__file__)

class exception:
    class LoginException(Exception):
        pass

class Item:
    def __init__(self, note, text, checked=False):
        self.id, self.text, self.checked = note + "/" + text, text, checked
    def delete(self):
        print("deleted " + self.id, file=sys.stderr)

class Note:
    def __init__(self, made):
        self.title = made["title"]
        self.trashed = made.get("trashed", False)
        self.archived = made.get("archived", False)

class List(Note):
    def __init__(self, made):
        super().__init__(made)
        self.items = [Item(self.title, "oregano"), Item(self.title, "milk", True)]

class node:
    List = List

class Keep:
    def authenticate(self, *args, **kwargs):
        pass
    def all(self):
        with open(os.path.join(HERE, "notes.json")) as file:
            rounds = json.load(file)
        # One set of notes for each round; the last one stays.
        notes = rounds.pop(0) if len(rounds) > 1 else rounds[0]
        with open(os.path.join(HERE, "notes.json"), "w") as file:
            json.dump(rounds, file)
        return [(Note if made.get("plain") else List)(made) for made in notes]
    def sync(self):
        print("synced", file=sys.stderr)
`;

type Made = { title: string; plain?: boolean; archived?: boolean; trashed?: boolean };
const HELPER = join(import.meta.dirname, 'keep', 'helper.py');

function standIns(dir: string, ...rounds: Made[][]) {
  writeFileSync(join(dir, 'gkeepapi.py'), GKEEPAPI);
  writeFileSync(join(dir, 'gpsoauth.py'), '');
  writeFileSync(join(dir, 'notes.json'), JSON.stringify(rounds));
}

function helper(notes: Made[], request: Record<string, unknown>) {
  const dir = mkdtempSync(join(tmpdir(), 'julia-keep-'));
  try {
    standIns(dir, notes);
    const ran = spawnSync('python3', ['-B', HELPER], { input: JSON.stringify({ email: 'a@b.test', token: 'made-up', device: 'd', ...request }), encoding: 'utf8', env: { NODE_ENV: 'test', PATH: '/usr/bin:/bin', PYTHONPATH: dir } });
    assert.equal(ran.status, 0, ran.stderr);
    return { answer: JSON.parse(ran.stdout), did: ran.stderr.split('\n').filter(Boolean) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const READ: Made[] = [{ title: 'shopping' }, { title: ' Shopping ' }, { title: 'Shopping list' }, { title: 'SHOPPING LIST' }];
const LEFT: Made[] = [
  { title: 'shoppage' }, { title: 'shopping 2016' }, { title: 'my shopping' }, { title: 'shopping lists' },
  { title: 'shopping', archived: true }, { title: 'shopping', trashed: true }, { title: 'shopping', plain: true },
];

test('the open lists titled shopping or Shopping list are read and cleared, and no other', () => {
  const items = READ.map(({ title }) => ({ id: `${title}/oregano`, text: 'oregano' }));
  assert.deepEqual(helper([...LEFT, ...READ], { op: 'list' }).answer, { items });
  const everyLine = [...LEFT, ...READ].map(({ title }) => ({ id: `${title}/oregano`, text: 'oregano' }));
  assert.deepEqual(helper([...LEFT, ...READ], { op: 'clear', items: everyLine }).did, [...items.map(({ id }) => `deleted ${id}`), 'synced']);
  assert.deepEqual(helper(LEFT, { op: 'list' }).answer, { error: 'list-not-found' });
});

// Loaded into the sync: its waits pass at once on a clock of their own, and each time it asks the
// helper is printed. The fourth ask ends it.
const FAST_CLOCK = `
import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import timers from 'node:timers/promises';

const real = Date.now;
let passed = 0, asked = 0;
Date.now = () => real() + passed;
timers.setTimeout = async ms => { passed += ms; };
// Each look for a sign-in code left by the page is printed too.
const fetch = globalThis.fetch;
globalThis.fetch = (url, init) => {
  if (String(url).endsWith('/keepSignIn/pending') && (init?.method ?? 'GET') === 'GET') console.log('looked');
  return fetch(url, init);
};
const spawn = childProcess.spawn;
childProcess.spawn = (command, ...rest) => {
  if (command.endsWith('/venv/bin/python')) {
    console.log('asked ' + Date.now());
    if (++asked === 4) process.exit(0);
  }
  return spawn(command, ...rest);
};
syncBuiltinESMExports();
`;

/** Runs the sync on a clock of its own until it has asked Google four times: when it asked, in seconds, and how often it looked for a sign-in. */
async function watchedRun(home: string, env: Record<string, string> = {}) {
  const venv = join(home, '.local/share/julia-keep-sync/venv/bin');
  mkdirSync(venv, { recursive: true });
  writeFileSync(join(venv, 'python'), `#!/bin/sh\nPYTHONPATH='${home}' exec python3 -B "$@"\n`, { mode: 0o755 });
  writeFileSync(join(home, 'fast-clock.mjs'), FAST_CLOCK);
  const { stdout } = await promisify(execFile)(process.execPath, ['--import', join(home, 'fast-clock.mjs'), join(import.meta.dirname, 'keep-sync.ts')], {
    env: { NODE_ENV: 'test', HOME: home, PATH: '/usr/bin:/bin', JULIA_KEEP_EMULATOR: emulators.env.FIRESTORE_EMULATOR_HOST, JULIA_KEEP_PROJECT: emulators.stack.projectId, ...env },
    timeout: 60_000,
  });
  const lines = stdout.split('\n');
  return {
    asked: lines.filter(line => line.startsWith('asked ')).map(line => Number(line.slice(6)) / 1000),
    looked: lines.filter(line => line === 'looked').length,
  };
}

test('once the list is found it is read about every 90 seconds, after 15 minutes while a person was needed', async () => {
  const home = mkdtempSync(join(tmpdir(), 'julia-keep-'));
  const documents = `http://${emulators.env.FIRESTORE_EMULATOR_HOST}/v1/projects/${emulators.stack.projectId}/databases/(default)/documents`;
  try {
    // As the first sign-in left it: a person was needed, and no round has been good since.
    const written = await fetch(`${documents}/keepSync/status`, { method: 'PATCH', headers: { Authorization: 'Bearer owner' }, body: JSON.stringify({ fields: { startedAt: { stringValue: HOURS_AGO }, needsPerson: { booleanValue: true } } }) });
    assert.equal(written.status, 200);
    // No list in the first round. The second finds one, so it asks twice: to read it, then to clear it.
    standIns(home, [{ title: 'shoppage' }], [{ title: 'shopping' }]);
    const { asked } = await watchedRun(home, { JULIA_KEEP_TOKEN: 'made-up' });
    const [refused, found] = [asked[1] - asked[0], asked[3] - asked[1]];
    assert.ok(refused >= 900 && refused < 960, `${refused} s with no list`);
    assert.ok(found >= 90 && found < 120, `${found} s with the list`);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('once a sign-in from the page is accepted, a list that is not found is looked for at the ordinary pace', async () => {
  const home = mkdtempSync(join(tmpdir(), 'julia-keep-'));
  const documents = `http://${emulators.env.FIRESTORE_EMULATOR_HOST}/v1/projects/${emulators.stack.projectId}/databases/(default)/documents`;
  const put = async (path: string, fields: Record<string, unknown>) => assert.equal((await fetch(`${documents}/${path}`, { method: 'PATCH', headers: { Authorization: 'Bearer owner' }, body: JSON.stringify({ fields }) })).status, 200);
  try {
    await put('keepSync/status', { startedAt: { stringValue: HOURS_AGO }, needsPerson: { booleanValue: true } });
    await put('keepSignIn/pending', { code: { stringValue: 'oauth2_4/made-up' }, email: { stringValue: 'a@b.test' }, sentAt: { stringValue: new Date().toISOString() } });
    standIns(home, [{ title: 'shoppage' }]);
    writeFileSync(join(home, 'gpsoauth.py'), "def exchange_token(email, code, device):\n    return {'Token': 'made-up'}\n");
    // The first ask signs in; the rest look for the list.
    const { asked, looked } = await watchedRun(home);
    const gaps = [asked[2] - asked[1], asked[3] - asked[2]];
    assert.ok(gaps.every(gap => gap >= 90 && gap < 120), `${gaps.join(' and ')} s with no list`);
    // Each of the three rounds looks once; nothing looks between them.
    assert.equal(looked, 3);
    const saved = await (await fetch(`${documents}/keepSync/status`, { headers: { Authorization: 'Bearer owner' } })).json() as { fields: { needsPerson: { booleanValue: boolean } } };
    assert.equal(saved.fields.needsPerson.booleanValue, false);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
