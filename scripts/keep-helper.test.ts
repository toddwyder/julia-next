// Google Keep sends the server every note, so the helper must let nothing of one out: not into an
// answer, the journal or a file, and not when it breaks. Each case runs the real helper through
// askKeep, as the sync does, with stand-ins for its two libraries that fail in one way each and put
// a marker, which stands for another note, into what they say. No Google account is used.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const MARKER = 'another-note-marker';

const GKEEPAPI = `
import ctypes, logging, os, sys, warnings

HERE = os.path.dirname(__file__)
MARKER, STAGE, HOW = "${MARKER}", os.environ["STAGE"], os.environ["HOW"]

class exception:
    class LoginException(Exception):
        pass

def at(stage):
    if stage != STAGE:
        return
    if HOW == "raise": raise ValueError(MARKER)
    if HOW == "refused": raise exception.LoginException(MARKER)
    if HOW == "interrupt": raise KeyboardInterrupt(MARKER)
    if HOW == "warning": logging.getLogger("gkeepapi.node").warning("Unknown node kind: %s", MARKER)
    if HOW == "error": logging.getLogger("urllib3").error(MARKER)
    if HOW == "warn": warnings.warn(MARKER)
    if HOW == "print": print(MARKER)
    if HOW == "stderr": print(MARKER, file=sys.stderr)
    if HOW == "native": os.write(2, MARKER.encode())
    if HOW == "abort": os.abort()

class Item:
    id, checked = "item", False
    @property
    def text(self):
        at("read")
        return "oregano"
    def delete(self):
        at("delete")

class List:
    id = "shop"
    trashed = archived = False
    title = "Shopping list"
    items = [Item()]

class Api:
    def changes(self, nodes=(), labels=None):
        with open(os.path.join(HERE, "sent"), "a") as file:
            file.write(",".join(n["id"] for n in nodes) + ("+labels" if labels else "") + ";")

# What a library might take to be changed: a note, a label, and the shopping list.
DIRTY = [{"id": "other"}, {"id": "shop"}, {"id": "item"}]

class node:
    List = List

class Keep:
    def __init__(self):
        self._keep_api = Api()

    def authenticate(self, *args, **kwargs):
        # 0 means the kernel makes no core dump of this process, whoever would take it.
        with open(os.path.join(HERE, "dumpable"), "w") as file:
            file.write(str(ctypes.CDLL(None).prctl(3, 0, 0, 0, 0)))
        at("authenticate")
        self._keep_api.changes(nodes=DIRTY, labels=[{"id": "label"}])
    def all(self):
        at("all")
        return [List()]
    def sync(self):
        at("sync")
        self._keep_api.changes(nodes=DIRTY, labels=[{"id": "label"}])
`;

/** One request as the sync makes it: what it was answered, everything it printed, and the files left. */
function ask(stage: string, how: string, op: 'list' | 'clear', more: Record<string, string> = {}) {
  const home = mkdtempSync(join(tmpdir(), 'julia-keep-'));
  try {
    writeFileSync(join(home, 'gkeepapi.py'), GKEEPAPI);
    writeFileSync(join(home, 'gpsoauth.py'), '');
    for (const [name, text] of Object.entries(more)) writeFileSync(join(home, name), text);
    const venv = join(home, '.local/share/julia-keep-sync/venv/bin');
    mkdirSync(venv, { recursive: true });
    writeFileSync(join(venv, 'python'), `#!/bin/sh\nPYTHONPATH='${home}' exec python3 -B "$@"\n`, { mode: 0o755 });
    const request = { op, email: 'a@b.test', token: 'made-up', device: 'd', items: [{ id: 'item', text: 'oregano' }] };
    const ran = spawnSync(process.execPath, ['--input-type=module', '-e', `
      const { askKeep } = await import(${JSON.stringify(join(import.meta.dirname, 'keep-helper.ts'))});
      console.log(JSON.stringify(await askKeep(${JSON.stringify(request)}).catch(thrown => thrown.message)));
    `], { encoding: 'utf8', cwd: home, env: { NODE_ENV: 'test', HOME: home, PATH: '/usr/bin:/bin', STAGE: stage, HOW: how }, timeout: 60_000 });
    const kept = readdirSync(home, { recursive: true, withFileTypes: true })
      .filter(file => file.isFile() && file.name !== 'gkeepapi.py')
      .map(file => readFileSync(join(file.parentPath, file.name), 'utf8'));
    const left = (name: string) => existsSync(join(home, name)) ? readFileSync(join(home, name), 'utf8') : null;
    return { status: ran.status, said: ran.stdout + ran.stderr, answer: JSON.parse(ran.stdout), kept, dumpable: left('dumpable'), sent: left('sent') };
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

const STAGES = [['authenticate', 'list'], ['all', 'list'], ['read', 'list'], ['delete', 'clear'], ['sync', 'clear']] as const;
const HOWS = ['raise', 'refused', 'interrupt', 'warning', 'error', 'warn', 'print', 'stderr', 'native', 'abort'];
const FINE = ['warning', 'error', 'warn', 'print', 'stderr', 'native'];

for (const [stage, op] of STAGES) {
  test(`nothing of another note gets out when the helper breaks at ${stage}`, () => {
    for (const how of HOWS) {
      const { status, said, answer, kept, dumpable } = ask(stage, how, op);
      const where = `${how} at ${stage}: ${said}`;
      assert.equal(status, 0, where);
      assert.ok(![said, ...kept].some(text => text.includes(MARKER)), where);
      assert.equal(dumpable, '0', where);
      if (FINE.includes(how)) assert.deepEqual(answer, op === 'list' ? { items: [{ id: 'item', text: 'oregano' }] } : { cleared: true }, where);
      else assert.equal(answer, `Google Keep: ${how === 'refused' ? 'rejected' : 'failed'}`, where);
    }
  });
}

test('a read sends Google nothing, and a clear only the shopping list and its lines', () => {
  assert.equal(ask('none', 'none', 'list').sent, ';');
  assert.equal(ask('none', 'none', 'clear').sent, ';shop,item;');
});

test('when a core dump cannot be ruled out, nothing of Keep is read', () => {
  // A stand-in for the C library whose prctl refuses.
  const refusing = 'class CDLL:\n    def __init__(self, name):\n        pass\n    def prctl(self, *args):\n        return -1\n';
  const { answer, dumpable, sent } = ask('none', 'none', 'list', { 'ctypes.py': refusing });
  assert.deepEqual({ answer, dumpable, sent }, { answer: 'Google Keep: unguarded', dumpable: null, sent: null });
});
