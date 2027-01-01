import assert from 'node:assert/strict';
import { afterEach, beforeEach, mock, test } from 'node:test';

import { newItem, type ShoppingItem } from './list.ts';
import { EVERY, FOR, GRACE, PATIENCE, READING, SILENT, secondLook, THEN, type Change, type Way } from './second-look.ts';

// The page as the look asks about it: in view or not, with a signal or not.
const page = Object.assign(new EventTarget(), { visibilityState: 'visible' });
const net = { onLine: true };
Object.defineProperty(globalThis, 'document', { value: page, configurable: true });
Object.defineProperty(globalThis, 'window', { value: new EventTarget(), configurable: true });
Object.defineProperty(globalThis, 'navigator', { value: net, configurable: true });

const NOW = Date.parse('2026-12-31T12:00:00.000Z');
const item = (name: string, done = false): ShoppingItem => ({ ...newItem(name.toLowerCase(), name, new Date(NOW).toISOString())!, done });

const stops: (() => void)[] = [];
beforeEach(() => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: NOW });
  page.visibilityState = 'visible';
  net.onLine = true;
});
afterEach(() => {
  stops.splice(0).forEach(stop => stop());
  mock.timers.reset();
});

const show = (visibility: string) => {
  page.visibilityState = visibility;
  page.dispatchEvent(new Event('visibilitychange'));
};

const after = <T>(milliseconds: number, value: () => T) =>
  milliseconds ? new Promise<T>(done => { setTimeout(() => done(value()), milliseconds); }) : Promise.resolve(value());

/** A list whose server holds `server`, and whose listener has brought `heard` from it; none when null. */
function list(heard: ShoppingItem[] | null = [], way: Way = 'open') {
  const state = {
    server: heard ?? [] as ShoppingItem[], sending: new Set<string>(), mine: new Map<string, Partial<ShoppingItem> | 'removed'>(),
    counted: 0, read: 0, told: [] as string[], failed: [] as string[], changes: [] as string[],
    answer: undefined as undefined | (() => Promise<unknown[]>),
    /** How long each request takes, counts and list alike; a list read its own time where set. */
    takes: 0,
    noSum: false,
    hungSum: false,
    readTakes: undefined as number | undefined,
  };
  const look = secondLook({
    way,
    counts: () => { state.counted += 1; return after(state.takes, () => [state.server.length, state.server.filter(one => one.done).length] as [number, number]); },
    edits: () => state.hungSum ? new Promise<number>(() => {}) : state.noSum ? Promise.reject(Object.assign(new Error('no sum'), { name: 'NoSum' })) : after(state.takes, () => state.server.reduce((sum, one) => sum + (one.edits ?? 0), 0)),
    read: () => { state.read += 1; return state.answer ? state.answer() : after(state.readTakes ?? state.takes, () => state.server); },
    sending: () => state.sending,
    mine: () => state.mine,
    changed: () => {},
    missed: (how, seconds) => { state.told.push(`${how} ${seconds}`); },
    silent: () => { state.told.push('silent'); },
    failed: thrown => { state.failed.push((thrown as Error).name); },
    found: (changes: Change[]) => { state.changes.push(...changes.map(([change, one]) => `${change} ${one.name}`)); },
  });
  stops.push(look.stop);
  const hear = (items: ShoppingItem[], stale = false) => look.heard(items, stale);
  if (heard) hear(heard);
  const now = () => look.merge().map(one => `${one.name}${one.done ? ' (done)' : ''}`).sort();
  return { state, hear, look, now };
}

/** Moves time on, letting each answer be heard as it arrives. */
async function pass(milliseconds: number) {
  for (let gone = 0; gone < milliseconds; gone += 250) {
    mock.timers.tick(250);
    for (let turn = 0; turn < 30; turn += 1) await Promise.resolve();
  }
}

test('a quiet opening asks for counts every 1.5 s until 32 s, reads nothing and stops', async () => {
  const { state } = list([item('Milk')]);
  await pass(5 * 60_000);
  assert.deepEqual([state.counted, state.read], [Math.floor(FOR / EVERY), 0]);
});

test('what the other phone adds, ticks, un-ticks and removes is shown within one look', async () => {
  const { state, now } = list([item('Milk'), item('Eggs', true), item('Rice')]);
  for (const [server, shown] of [
    [[item('Milk'), item('Eggs', true), item('Rice'), item('Bagels')], ['Bagels', 'Eggs (done)', 'Milk', 'Rice']],
    [[item('Milk', true), item('Eggs', true), item('Rice'), item('Bagels')], ['Bagels', 'Eggs (done)', 'Milk (done)', 'Rice']],
    [[item('Milk', true), item('Eggs'), item('Rice'), item('Bagels')], ['Bagels', 'Eggs', 'Milk (done)', 'Rice']],
    [[item('Milk', true), item('Eggs'), item('Bagels')], ['Bagels', 'Eggs', 'Milk (done)']],
  ]) {
    state.server = server as ShoppingItem[];
    await pass(EVERY);
    assert.deepEqual(now(), shown);
  }
  assert.deepEqual(state.changes, ['add Bagels', 'tick Milk', 'untick Eggs', 'remove Rice']);
});

test('opening with a listener that has brought nothing from the server, the first look reads the list', async () => {
  const silent = list(null);
  silent.state.server = [item('Milk')];
  const kept = list(null);
  kept.hear([item('Old')], true);
  kept.state.server = [item('Milk')];
  await pass(EVERY);
  assert.deepEqual([silent.now(), silent.look.shows(), kept.now()], [['Milk'], true, ['Milk']]);
});

test('the first look on coming back reads the whole list, though both counts are as they were', async () => {
  const { state, now } = list([item('Milk')]);
  show('hidden');
  state.server = [item('Oregano')];
  show('visible');
  await pass(250);
  assert.deepEqual([now(), state.counted], [['Oregano'], 0]);
});

test('what a read brought goes when it is removed elsewhere, and a tick that was undone', async () => {
  const added = list([item('Milk')]);
  added.state.server = [item('Milk'), item('Cumin')];
  await pass(EVERY);
  added.state.server = [item('Milk')];
  await pass(EVERY);
  const ticked = list([item('Milk')]);
  ticked.state.server = [item('Milk', true)];
  await pass(EVERY);
  ticked.state.server = [item('Milk')];
  await pass(EVERY);
  assert.deepEqual([added.now(), ticked.now()], [['Milk'], ['Milk']]);
});

test('an override goes on past 32 s, is checked, and goes when the server agrees again', async () => {
  const { state, now } = list([item('Milk')]);
  state.server = [item('Milk'), item('Cumin')];
  await pass(FOR);
  assert.deepEqual(now(), ['Cumin', 'Milk']);
  state.server = [item('Milk')];
  await pass(11_000);
  assert.deepEqual(now(), ['Milk']);
  const read = state.read;
  await pass(5 * 60_000);
  assert.equal(state.read, read);
});

test('a listener silent for 2 minutes is told of once, and the list keeps what was read, read once a minute', async () => {
  const { state, now } = list([item('Milk')]);
  state.server = [item('Oregano'), item('Tea')];
  await pass(SILENT + 5000);
  assert.deepEqual(state.told, ['open 3', 'silent']);
  const read = state.read;
  await pass(5 * THEN);
  assert.deepEqual([now(), state.read - read, state.told.length], [['Oregano', 'Tea'], 5, 2]);
});

test('when the listener speaks, its word rules and one fresh read follows', async () => {
  const { state, hear, now } = list([item('Milk')]);
  state.server = [item('Milk'), item('Cumin')];
  await pass(FOR + 1000);
  const read = state.read;
  state.server = [item('Eggs')];
  hear([]);
  await pass(1000);
  assert.deepEqual([now(), state.read - read], [['Eggs'], 1]);
});

test('an answer asked before the listener spoke is dropped, so a removed item does not come back', async () => {
  const { state, hear, now } = list([item('Milk')]);
  let answer: (items: unknown[]) => void = () => {};
  state.answer = () => new Promise(done => { answer = done; });
  state.server = [item('Milk'), item('Eggs')];
  await pass(EVERY);
  hear([]);
  answer([item('Milk'), item('Eggs')]);
  await pass(250);
  assert.deepEqual(now(), []);
});

test('what this phone has not yet sent is never undone by a read', async () => {
  const { state, hear, now } = list([item('Milk'), item('Eggs', true)]);
  // Ticked, removed and added here: the listener shows them, the server does not have them.
  state.sending = new Set(['milk', 'eggs', 'bagels']);
  state.mine.set('milk', { done: true }).set('eggs', 'removed');
  hear([item('Milk', true), item('Bagels')]);
  state.server = [item('Milk'), item('Eggs', true), item('Tea')];
  await pass(EVERY);
  assert.deepEqual(now(), ['Bagels', 'Milk (done)', 'Tea']);
});

test('a tick made here on a row only a read has brought is shown, and an item removed here stays removed', async () => {
  const { state, now } = list();
  state.server = [item('Eggs')];
  await pass(EVERY);
  state.sending = new Set(['eggs']);
  state.mine.set('eggs', { done: true });
  assert.deepEqual(now(), ['Eggs (done)']);
  state.mine.set('eggs', 'removed');
  assert.deepEqual(now(), []);
});

test('what the listener brings in the second a look gives it is not told of as missed', async () => {
  const { state, hear } = list();
  state.server = [item('Eggs')];
  await pass(EVERY);
  hear([item('Eggs')]);
  await pass(GRACE + 500);
  assert.deepEqual(state.told, []);
});

test('a hidden, offline or closed page reads nothing', async () => {
  const { state, look } = list();
  show('hidden');
  await pass(60_000);
  net.onLine = false;
  show('visible');
  await pass(60_000);
  net.onLine = true;
  look.stop();
  show('visible');
  await pass(60_000);
  assert.deepEqual([state.counted, state.read], [0, 0]);
});

// A change of this phone's own that is sent while a read is under way: the read's answer was asked before it.
for (const [change, before, mine, optimistic, after] of [
  ['tick', [item('Milk')], { done: true }, [item('Milk', true)], ['Milk (done)']],
  ['un-tick', [item('Milk', true)], { done: false }, [item('Milk')], ['Milk']],
  ['add', [], undefined, [item('Milk')], ['Milk']],
  ['removal', [item('Milk')], 'removed', [], []],
] as const) {
  test(`a read under way when this phone's ${change} is sent does not undo it`, async () => {
    const { state, hear, now } = list([...before]);
    let answer: (items: unknown[]) => void = () => {};
    state.sending = new Set(['milk']);
    if (mine !== undefined) state.mine.set('milk', mine);
    hear([...optimistic]);
    // The other phone adds Tea, so the next look reads; the server does not yet have the change made here.
    state.answer = () => new Promise(done => { answer = done; });
    state.server = [...before, item('Tea')];
    await pass(EVERY);
    state.sending = new Set();
    // A listener says nothing when a removal is sent.
    if (mine !== 'removed') hear([...optimistic]);
    answer([...before, item('Tea')]);
    await pass(250);
    // The item changed here is as this phone has it, and the rest of the answer is taken.
    assert.deepEqual([now(), state.changes], [[...after, 'Tea'].sort(), ['add Tea']]);
    state.answer = undefined;
    state.server = [...optimistic, item('Tea')];
    await pass(EVERY);
    assert.deepEqual(now(), [...after, 'Tea'].sort());
  });
}

test('a removal made while a read is under way, of a row only a read had brought, stays removed', async () => {
  const { state, now } = list();
  state.server = [item('Eggs')];
  await pass(EVERY);
  let answer: (items: unknown[]) => void = () => {};
  state.answer = () => new Promise(done => { answer = done; });
  state.server = [item('Eggs'), item('Tea')];
  await pass(EVERY);
  // Removed and sent before the read is answered: the listener never had it, so says nothing.
  state.mine.set('eggs', 'removed');
  answer([item('Eggs'), item('Tea')]);
  await pass(250);
  assert.deepEqual(now(), ['Tea']);
});

test('a tick made while a read is under way, of a row only a read had brought, stays', async () => {
  const { state, now } = list();
  state.server = [item('Eggs')];
  await pass(EVERY);
  let answer: (items: unknown[]) => void = () => {};
  state.answer = () => new Promise(done => { answer = done; });
  state.server = [item('Eggs'), item('Tea')];
  await pass(EVERY);
  state.mine.set('eggs', { done: true });
  answer([item('Eggs'), item('Tea')]);
  await pass(250);
  assert.deepEqual(now(), ['Eggs (done)', 'Tea']);
});

test('a record on the server that is not a shopping item is read for once, not at every look', async () => {
  const { state } = list([item('Milk')]);
  state.server = [item('Milk'), {} as ShoppingItem];
  await pass(3 * EVERY);
  assert.deepEqual([state.counted, state.read], [3, 1]);
});

test('a tick on a row only a read brought stays on the screen when a later tick of another item is sent', async () => {
  const { state, hear, now } = list([item('Milk')]);
  state.server = [item('Milk'), item('Eggs')];
  await pass(EVERY);
  state.sending = new Set(['eggs', 'milk']);
  state.mine.set('eggs', { done: true }).set('milk', { done: true });
  hear([item('Milk', true)]);
  // Both are sent; the listener never had Eggs, so it speaks only of Milk.
  state.sending = new Set();
  hear([item('Milk', true)]);
  assert.deepEqual(now(), ['Eggs (done)', 'Milk (done)']);
});

test('a read taken after a send is not undone by the listener speaking of something else', async () => {
  const { state, hear, now } = list([item('Milk')]);
  state.sending = new Set(['milk']);
  state.mine.set('milk', { done: true });
  hear([item('Milk', true)]);
  // Sent, and the listener said so before the phone's own note of it was cleared. Then the other person un-ticks.
  state.sending = new Set();
  state.server = [item('Milk'), item('Tea')];
  await pass(EVERY);
  state.sending = new Set(['rice']);
  hear([item('Milk', true), item('Rice')]);
  assert.deepEqual(now(), ['Milk', 'Rice', 'Tea']);
});

test('an item ticked again here stays ticked once sent, over an older read that showed it un-ticked', async () => {
  const { state, hear, now } = list([item('Milk')]);
  const tick = async () => {
    state.sending = new Set(['milk']);
    state.mine.set('milk', { done: true });
    hear([item('Milk', true)]);
    state.sending = new Set();
    hear([item('Milk', true)]);
  };
  await tick();
  // The other person un-ticks it: a read shows that, and the listener says nothing.
  state.server = [item('Milk')];
  await pass(EVERY);
  await tick();
  assert.deepEqual(now(), ['Milk (done)']);
});

test('a tick being sent from here does not hide the other person’s tick of another item', async () => {
  const { state, hear, now } = list([item('Milk'), item('Eggs')]);
  state.sending = new Set(['eggs']);
  state.mine.set('eggs', { done: true });
  hear([item('Milk'), item('Eggs', true)]);
  // One tick each: the server's counts and the screen's are the same.
  state.server = [item('Milk', true), item('Eggs')];
  await pass(EVERY);
  assert.deepEqual(now(), ['Eggs (done)', 'Milk (done)']);
});

/** Eggs only a read has brought, and a second read, for Tea, that is still to be answered. */
async function readUnderWay() {
  const made = list();
  made.state.server = [item('Eggs')];
  await pass(EVERY);
  let answer: (items: unknown[]) => void = () => {};
  made.state.answer = () => new Promise(done => { answer = done; });
  made.state.server = [item('Eggs'), item('Tea')];
  await pass(EVERY);
  /** Ticks Eggs here, which the listener says nothing about, and answers the read as it was before. */
  const tickAndAnswer = async (sent: boolean) => {
    made.state.sending = new Set(sent ? [] : ['eggs']);
    made.state.mine.set('eggs', { done: true });
    answer([item('Eggs'), item('Tea')]);
    made.state.answer = undefined;
    await pass(250);
  };
  return { ...made, tickAndAnswer };
}

test('a difference that the counts have since agreed about is read for again when it returns', async () => {
  const { state, now, tickAndAnswer } = await readUnderWay();
  await tickAndAnswer(true);
  state.server = [item('Eggs', true), item('Tea')];
  await pass(EVERY);
  // The other person un-ticks it: the numbers are those the answered read had.
  state.server = [item('Eggs'), item('Tea')];
  await pass(EVERY);
  assert.deepEqual(now(), ['Eggs', 'Tea']);
});

test('a read answered while a tick made here is still being sent is not remembered', async () => {
  const { state, now, tickAndAnswer } = await readUnderWay();
  await tickAndAnswer(false);
  // Sent, and un-ticked by the other person, before the next look.
  state.sending = new Set();
  state.server = [item('Eggs'), item('Tea')];
  await pass(EVERY);
  assert.deepEqual(now(), ['Eggs', 'Tea']);
});

// In a supermarket a request can take over 2 s: each has its own time to be answered in, not the two together.
test('a count and a read of 2.25 s each still show what was added, within 7.5 s', async () => {
  const { state, now } = list([item('Milk')]);
  state.takes = 2250;
  state.server = [item('Milk'), item('Bagels')];
  await pass(7500);
  assert.deepEqual([now(), state.failed], [['Bagels', 'Milk'], []]);
});

test('a list put away while the counts are coming is not read', async () => {
  const { state } = list([item('Milk')]);
  state.takes = 1000;
  state.server = [item('Milk'), item('Bagels')];
  await pass(EVERY + 500);
  show('hidden');
  await pass(60_000);
  assert.deepEqual([state.counted, state.read], [1, 0]);
});

test('a count that is out of time starts no read when it arrives late: the next look reads the list', async () => {
  const { state } = list([item('Milk')]);
  state.takes = PATIENCE + 1000;
  state.server = [item('Milk'), item('Bagels')];
  await pass(EVERY + PATIENCE + 1500);
  assert.deepEqual([state.counted, state.read, state.failed], [1, 1, []]);
  await pass(2 * (PATIENCE + EVERY));
  assert.deepEqual(state.failed, ['TimeoutError']);
});

test('where every count is out of time, the list is read and shows what was added', async () => {
  const { state, now } = list([item('Milk')]);
  state.takes = 4_500;
  state.readTakes = 2250;
  await pass(4000);
  state.server = [item('Milk'), item('Bagels')];
  await pass(4250);
  assert.deepEqual([now(), state.failed], [['Bagels', 'Milk'], []]);
  await pass(2 * (PATIENCE + EVERY));
  assert.deepEqual(state.failed, ['TimeoutError']);
});

test('a read of the whole list gets longer than a count to be answered, and the looks still stop', async () => {
  const { state, hear, now } = list([item('Milk')]);
  state.takes = 4_500;
  state.server = [item('Milk'), item('Bagels')];
  await pass(10_500);
  assert.deepEqual([now(), state.failed], [['Bagels', 'Milk'], []]);
  // The listener catches up: nothing differs, so the looks end with the 32 s.
  hear(state.server);
  await pass(FOR);
  const asked = [state.counted, state.read];
  await pass(5 * 60_000);
  assert.deepEqual([state.counted, state.read, state.failed], [...asked, ['TimeoutError']]);
});

// In the shop: ten items ticked one after another, while the other person adds one and the listener is silent.
for (const send of [300, 1000, 3000]) {
  test(`ten ticks 0.8 s apart, each sent in ${send / 1000} s, leave the other person's add on screen within 5 s`, async context => {
    const times: number[] = [];
    for (let phase = 0; phase < 1500; phase += 150) {
      const names = Array.from({ length: 10 }, (_, index) => `Item${index}`);
      const here = names.map(name => item(name));
      const there = [...names.map(name => item(name)), item('Oregano')];
      const sending = new Set<string>();
      const mine = new Map<string, Partial<ShoppingItem>>();
      const later = <T>(value: T) => new Promise<T>(done => setTimeout(() => done(value), send / 2));
      let seen: number | undefined;
      const began = Date.now();
      const look = secondLook({
        way: 'open', sending: () => new Set(sending), mine: () => new Map(mine),
        counts: () => later<[number, number]>([there.length, there.filter(one => one.done).length]),
        edits: () => later(0),
        read: () => later(there.map(one => ({ ...one }))),
        changed: () => { if (seen === undefined && look.merge().some(one => one.id === 'oregano')) seen = Date.now() - began; },
        missed: () => {}, silent: () => {}, failed: () => {},
      });
      look.heard([...here], false);
      names.forEach((name, index) => setTimeout(() => {
        const id = name.toLowerCase();
        sending.add(id);
        mine.set(id, { done: true });
        here[index] = item(name, true);
        look.heard([...here], false);
        setTimeout(() => {
          sending.delete(id);
          there[index] = item(name, true);
          look.heard([...here], false);
        }, send);
      }, phase + index * 800));
      for (let gone = 0; gone < 40_000 && seen === undefined; gone += 50) {
        mock.timers.tick(50);
        for (let turn = 0; turn < 10; turn += 1) await Promise.resolve();
      }
      look.stop();
      mock.timers.tick(40_000);
      times.push(seen ?? Infinity);
    }
    context.diagnostic(`send ${send} ms: ${times.map(time => (time / 1000).toFixed(1)).join(', ')} s`);
    assert.ok(Math.max(...times) <= 5_000, `slowest ${Math.max(...times)} ms`);
  });
}

test('a row only a read has brought stays on the screen while its tick is being sent, over the next read', async () => {
  const { state, now } = list();
  state.server = [item('Eggs')];
  await pass(EVERY);
  state.sending = new Set(['eggs']);
  state.mine.set('eggs', { done: true });
  state.server = [item('Eggs'), item('Tea')];
  await pass(EVERY);
  assert.deepEqual(now(), ['Eggs (done)', 'Tea']);
});

test('the listener speaking after 32 s starts no look on a page that is out of view or has no signal', async () => {
  for (const away of [() => show('hidden'), () => { net.onLine = false; window.dispatchEvent(new Event('offline')); }]) {
    const { state, hear } = list([item('Milk')]);
    state.server = [item('Milk'), item('Cumin')];
    await pass(FOR + 1000);
    away();
    const asked = [state.counted, state.read];
    hear([item('Milk'), item('Tea')]);
    await pass(3 * THEN);
    assert.deepEqual([state.counted, state.read, state.told.includes('silent')], [...asked, false]);
    net.onLine = true;
    page.visibilityState = 'visible';
  }
});

test('opening with a silent listener, what was there before is not timed, and a missed one is counted from the opening', async () => {
  const { state, look } = list(null);
  const old = (name: string) => ({ ...item(name), createdAt: new Date(NOW - 86_400_000).toISOString() });
  state.server = [old('Milk'), item('Tea')];
  await pass(EVERY + GRACE + 250);
  assert.deepEqual([state.changes, state.told, look.merge().length], [['add Tea'], ['open 3'], 2]);
  // From the second read on, a difference is a change made while this list was looking.
  state.server = [{ ...old('Milk'), done: true }, item('Tea')];
  await pass(EVERY);
  assert.deepEqual(state.changes, ['add Tea', 'tick Milk']);
});

test('coming back, the first read times only an add made since, and a missed one is counted from the return', async () => {
  const { state, now } = list([item('Milk')]);
  show('hidden');
  await pass(60_000);
  show('visible');
  // Milk was ticked and Tea added while this phone was away; Rice was added after it came back.
  const rice = { ...item('Rice'), createdAt: new Date(Date.now()).toISOString() };
  state.server = [item('Milk', true), item('Tea'), rice];
  await pass(GRACE + 250);
  assert.deepEqual([now(), state.changes, state.told], [['Milk (done)', 'Rice', 'Tea'], ['add Rice'], ['return 1']]);
});

test('once the listener has brought the server’s list, a tick the first read finds is timed, also when the late copy comes', async () => {
  const { state, hear, now } = list([item('Milk')]);
  state.server = [item('Milk', true)];
  await pass(EVERY);
  assert.deepEqual([now(), state.changes], [['Milk (done)'], ['tick Milk']]);
  hear([item('Milk', true)]);
  await pass(GRACE + 250);
  assert.deepEqual([now(), state.changes, state.told], [['Milk (done)'], ['tick Milk'], []]);
});

test('a look that fails or is not answered is told of once, leaves the list, and the next still runs', async () => {
  const failing = list(null);
  failing.hear([item('Milk')], true);
  failing.state.answer = () => Promise.reject(Object.assign(new Error('refused'), { name: 'PermissionError' }));
  const silent = list(null);
  silent.state.answer = () => new Promise(() => {});
  await pass(EVERY + 2 * (READING + EVERY));
  assert.deepEqual([failing.state.failed, silent.state.failed], [['PermissionError'], ['TimeoutError']]);
  assert.ok(failing.state.read > 2 && silent.state.read > 1);
  assert.deepEqual([failing.now(), failing.look.shows()], [['Milk'], true]);
});

// A reload cuts off the request under way, and the browser says it failed.
test('one look that fails is not told of, the second is, once, and coming back starts the count again', async () => {
  const { state } = list([item('Milk')]);
  const refused = () => Promise.reject(Object.assign(new Error('cut off'), { name: 'UnknownError' }));
  state.server = [item('Milk'), item('Eggs')];
  state.answer = refused;
  await pass(EVERY);
  assert.deepEqual(state.failed, []);
  state.answer = undefined;
  await pass(EVERY);
  state.server = [item('Milk')];
  state.answer = refused;
  await pass(EVERY);
  assert.deepEqual(state.failed, ['UnknownError']);
  await pass(5 * EVERY);
  assert.deepEqual(state.failed, ['UnknownError']);
  show('hidden');
  show('visible');
  await pass(250);
  assert.deepEqual(state.failed, ['UnknownError']);
  await pass(EVERY);
  assert.deepEqual(state.failed, ['UnknownError', 'UnknownError']);
});

/** An item as it is once somebody has changed it by hand. */
const edited = (one: ShoppingItem, fields: Partial<ShoppingItem>) => ({ ...one, ...fields, edits: (one.edits ?? 0) + 1 });

for (const [change, fields] of [['rename', { name: 'Oat milk' }], ['typed amount', { typed: '2 litres' }], ['move', { aisle: 'frozen' as const }], ['removal', { removed: true, done: true }], ['removal\'s Undo', { removed: false, done: false }]] as const) {
  test(`a ${change} by the other person is seen within 5 s by a silent listener, though both counts are as they were`, async () => {
    const { state, look } = list([item('Milk'), item('Rice')]);
    await pass(10_000);
    state.server = [edited(item('Milk'), fields), item('Rice')];
    await pass(5_000);
    assert.deepEqual(look.merge().find(one => one.id === 'milk'), edited(item('Milk'), fields));
    // The same change made again is another one.
    state.server = [edited(edited(item('Milk'), fields), { name: 'Soy milk' }), item('Rice')];
    await pass(5_000);
    assert.equal(look.merge().find(one => one.id === 'milk')?.name, 'Soy milk');
  });
}

test('a change of this phone\'s that is not yet sent is not undone by an older read, over a listener row or a read one', async () => {
  const { state, hear, now } = list([item('Milk')]);
  // Bagles is known here by a read alone: the listener never brought it.
  state.server = [item('Milk'), item('Bagles')];
  await pass(EVERY);
  state.sending = new Set(['milk', 'bagles']);
  state.mine.set('milk', { name: 'Oat milk', edits: 1 }).set('bagles', { name: 'Bagels', edits: 1 });
  hear([edited(item('Milk'), { name: 'Oat milk' })]);
  // The server has neither yet, and another add makes the looks read.
  state.server = [item('Milk'), item('Bagles'), item('Tea')];
  await pass(3 * EVERY);
  assert.deepEqual(now(), ['Bagels', 'Oat milk', 'Tea']);
});

test('the sum of changes failing alone leaves the counts doing their work, and is told of once', async () => {
  const { state, now } = list([item('Milk')]);
  state.noSum = true;
  await pass(3 * EVERY);
  assert.deepEqual([state.read, state.failed], [0, ['NoSum']]);
  state.server = [item('Milk'), item('Cumin')];
  await pass(EVERY + 250);
  assert.deepEqual([now(), state.read], [['Cumin', 'Milk'], 1]);
});

test('counts that differ are read for at once, without waiting for a sum that is not answered', async () => {
  const { state, now } = list([item('Milk')]);
  state.takes = 100;
  await pass(10_000);
  state.hungSum = true;
  state.server = [item('Milk'), item('Cumin')];
  await pass(EVERY + 500);
  assert.deepEqual(now(), ['Cumin', 'Milk']);
});
