import assert from 'node:assert/strict';
import { afterEach, beforeEach, mock, test } from 'node:test';

import { newItem, type ShoppingItem } from './list.ts';
import { GRACE, LOOKS, PATIENCE, secondLook, type Way } from './second-look.ts';

// The page as the look asks about it: in view or not, with a signal or not.
const page = Object.assign(new EventTarget(), { visibilityState: 'visible' });
const net = { onLine: true };
Object.defineProperty(globalThis, 'document', { value: page, configurable: true });
Object.defineProperty(globalThis, 'window', { value: new EventTarget(), configurable: true });
Object.defineProperty(globalThis, 'navigator', { value: net, configurable: true });

const NOW = Date.parse('2026-12-31T12:00:00.000Z');
const item = (name: string, at = NOW): ShoppingItem => newItem(name.toLowerCase(), name, new Date(at).toISOString())!;
const names = (items: ShoppingItem[]) => items.map(one => `${one.name}${one.done ? ' (done)' : ''}`);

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

/** A list whose server holds `server`, and whose listener has shown `listed`. */
function list(listed: ShoppingItem[] = [], way: Way = 'open') {
  const state = {
    server: [] as ShoppingItem[], listed, shown: listed, mine: new Map<string, boolean | 'removed'>(),
    asked: [] as string[], told: [] as string[], failed: [] as string[], answer: undefined as undefined | (() => Promise<unknown[]>),
  };
  const look = secondLook({
    way,
    read: since => {
      state.asked.push(since);
      return state.answer ? state.answer() : Promise.resolve(state.server.filter(one => one.createdAt > since));
    },
    mine: () => state.mine,
    changed: () => { state.shown = look.merge(state.listed); },
    missed: (how, seconds) => { state.told.push(`${how} ${seconds}`); },
    failed: thrown => { state.failed.push((thrown as Error).name); },
  });
  stops.push(look.stop);
  const hear = (next: ShoppingItem[]) => {
    state.listed = next;
    state.shown = look.merge(next);
  };
  hear(listed);
  return { state, hear, look, now: () => names(state.shown) };
}

/** Moves time on, letting each answer be heard as it arrives. */
async function pass(milliseconds: number) {
  for (let gone = 0; gone < milliseconds; gone += 250) {
    mock.timers.tick(250);
    for (let turn = 0; turn < 5; turn += 1) await Promise.resolve();
  }
}

test('it looks 5, 10, 17 and 25 seconds after the list starts, and then no more', async () => {
  const { state } = list();
  const at: number[] = [];
  for (let second = 1; second <= 60; second += 1) {
    const before = state.asked.length;
    await pass(1000);
    if (state.asked.length > before) at.push(second);
  }
  assert.deepEqual(at, LOOKS.map(after => after / 1000));
});

test('what the listener has not brought is added once, and told of once, with how long it waited', async () => {
  const { state, now } = list([item('Milk')], 'first');
  state.server = [item('Milk'), item('Eggs', NOW + 1000)];
  await pass(LOOKS[0] + GRACE);
  assert.deepEqual(now(), ['Milk', 'Eggs']);
  state.server.push(item('Rice', NOW + 7000));
  await pass(LOOKS[3]);
  assert.deepEqual(now(), ['Milk', 'Eggs', 'Rice']);
  assert.deepEqual(state.told, ['first 5']);
});

test('what the listener brings in the second a look gives it is neither added nor told of', async () => {
  const { state, hear, now } = list();
  state.server = [item('Eggs')];
  await pass(LOOKS[0]);
  hear([item('Eggs')]);
  await pass(60_000);
  assert.deepEqual([now(), state.told], [['Eggs'], []]);
});

test('when the listener brings an added item there is one row, and the listener\'s word holds', async () => {
  const { state, hear, now } = list();
  state.server = [item('Eggs')];
  await pass(LOOKS[0] + GRACE);
  hear([{ ...item('Eggs'), done: true }]);
  assert.deepEqual(now(), ['Eggs (done)']);
  await pass(60_000);
  assert.deepEqual(now(), ['Eggs (done)']);
});

test('an item removed here never comes back, whether the listener showed it or a look added it', async () => {
  const { state, hear, now } = list([item('Milk')]);
  state.server = [item('Milk'), item('Eggs', NOW + 1)];
  await pass(LOOKS[0] + GRACE);
  state.mine.set('milk', 'removed').set('eggs', 'removed');
  hear([]);
  // The server has not had the removals yet.
  await pass(60_000);
  assert.deepEqual(now(), []);
});

test('an item removed by an earlier page, not yet sent, is not added', async () => {
  const { state, now } = list();
  state.mine.set('eggs', 'removed');
  state.server = [item('Eggs')];
  await pass(60_000);
  assert.deepEqual([now(), state.told], [[], []]);
});

test('an item the listener showed and then dropped is not brought back', async () => {
  const { state, hear, now } = list([item('Milk')]);
  state.server = [item('Milk')];
  hear([]);
  await pass(60_000);
  assert.deepEqual(now(), []);
});

test('a tick made here on an added row, not yet on the server, is kept', async () => {
  const { state, hear, now } = list();
  state.server = [item('Eggs')];
  await pass(LOOKS[0] + GRACE);
  state.mine.set('eggs', true);
  hear([]);
  await pass(60_000);
  assert.deepEqual(now(), ['Eggs (done)']);
  state.mine.set('eggs', false);
  hear([]);
  assert.deepEqual(now(), ['Eggs']);
});

test('a row added and then removed by the other member goes at the next look', async () => {
  const { state, now } = list();
  state.server = [item('Eggs')];
  await pass(LOOKS[0] + GRACE);
  state.server = [];
  await pass(LOOKS[1]);
  assert.deepEqual(now(), []);
});

test('a tick by the other member on an added row is taken at the next look', async () => {
  const { state, now } = list();
  state.server = [item('Eggs')];
  await pass(LOOKS[0] + GRACE);
  state.server = [{ ...item('Eggs'), done: true }];
  await pass(LOOKS[1]);
  assert.deepEqual(now(), ['Eggs (done)']);
});

test('it asks from a little before the newest item shown, and for an empty list from before it opened', async () => {
  const shown = list([item('Milk', NOW - 3_600_000)]);
  const empty = list();
  await pass(LOOKS[0]);
  assert.equal(shown.state.asked[0], new Date(NOW - 3_610_000).toISOString());
  assert.equal(empty.state.asked[0], new Date(NOW - 60_000).toISOString());
});

test('a list the listener has not answered is not read', async () => {
  let asked = 0;
  stops.push(secondLook({ way: 'open', read: async () => { asked += 1; return []; }, mine: () => new Map(), changed: () => {}, missed: () => {}, failed: () => {} }).stop);
  await pass(60_000);
  assert.equal(asked, 0);
});

test('a hidden or closed page reads nothing, and switching quickly does not pile looks up', async () => {
  const { state, look } = list();
  const show = (visibility: string) => {
    page.visibilityState = visibility;
    page.dispatchEvent(new Event('visibilitychange'));
  };
  show('hidden');
  await pass(60_000);
  assert.equal(state.asked.length, 0);
  for (let i = 0; i < 20; i += 1) {
    show('visible');
    await pass(1000);
    show('hidden');
  }
  assert.equal(state.asked.length, 0);
  show('visible');
  show('visible');
  await pass(60_000);
  assert.equal(state.asked.length, LOOKS.length);
  show('visible');
  look.stop();
  show('visible');
  await pass(60_000);
  assert.equal(state.asked.length, LOOKS.length);
});

test('a return to view looks again and says it was a return', async () => {
  const { state } = list();
  await pass(60_000);
  page.visibilityState = 'hidden';
  page.dispatchEvent(new Event('visibilitychange'));
  state.server = [item('Eggs', Date.now())];
  page.visibilityState = 'visible';
  page.dispatchEvent(new Event('visibilitychange'));
  await pass(LOOKS[0] + GRACE);
  assert.deepEqual(state.told, ['return 6']);
});

test('with no signal nothing is read', async () => {
  const { state } = list();
  net.onLine = false;
  await pass(60_000);
  assert.equal(state.asked.length, 0);
});

test('a read that fails or is not answered is told of once, leaves the list, and the next still runs', async () => {
  const failing = list([item('Milk')]);
  failing.state.answer = () => Promise.reject(Object.assign(new Error('refused'), { name: 'PermissionError' }));
  const silent = list();
  silent.state.answer = () => new Promise(() => {});
  await pass(LOOKS[3] + PATIENCE + 1000);
  assert.deepEqual([failing.state.failed, failing.now(), failing.state.asked.length], [['PermissionError'], ['Milk'], 4]);
  assert.deepEqual(silent.state.failed, ['TimeoutError']);
  assert.ok(silent.state.asked.length > 1);
});
