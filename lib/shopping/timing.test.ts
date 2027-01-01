import assert from 'node:assert/strict';
import { afterEach, beforeEach, mock, test } from 'node:test';

import { parseRecipeEvent } from '../recipe-events.ts';
import { shoppingTiming, WAIT, type Half, type TimingOptions } from './timing.ts';

const page = Object.assign(new EventTarget(), { visibilityState: 'visible' });
const net = { onLine: true };
Object.defineProperty(globalThis, 'document', { value: page, configurable: true });
Object.defineProperty(globalThis, 'window', { value: new EventTarget(), configurable: true });
Object.defineProperty(globalThis, 'navigator', { value: net, configurable: true });

const NOW = Date.parse('2027-01-01T12:00:00.000Z');
const row = (id: string, at: number, done = false) => ({ id, createdAt: new Date(at).toISOString(), done });

beforeEach(() => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: NOW });
  page.visibilityState = 'visible';
  net.onLine = true;
});
afterEach(() => mock.timers.reset());

async function timing(options: Partial<TimingOptions> = {}) {
  const state = { sent: [] as Half[], faults: 0 };
  const made = shoppingTiming({
    send: halves => { state.sent.push(...halves); },
    clock: async () => ({ offset: 1000, rtt: 80 }),
    fault: () => { state.faults += 1; },
    painted: done => { setTimeout(done, 16); },
    ...options,
  });
  const list = made.list('open');
  await settle();
  return { ...state, state, made, list };
}
const settle = async () => { for (let i = 0; i < 5; i += 1) await Promise.resolve(); };
const send = async () => { mock.timers.tick(WAIT + 16); await settle(); };

test('a change made here is reported with its tap and how long the server took, on the server’s clock', async () => {
  const { state, made, list } = await timing();
  let answer = () => {};
  made.wrote('add', 'a', new Promise(done => { answer = done; }), new Date(NOW).toISOString());
  list.heard([row('a', NOW)], false, new Set(['a']));
  mock.timers.tick(120);
  answer();
  await settle();
  await send();
  assert.deepEqual(state.sent, [{ kind: 'sent', op: 'add', made: NOW, tap: NOW + 1000, took: 120, mark: undefined, link: 'auto', at: undefined, since: undefined, rtt: 80 }]);
});

test('a change made offline or hidden, or interrupted before the server answers, is marked', async () => {
  const { state, made } = await timing();
  const wrote = async (id: string, during: () => void = () => {}) => {
    let answer = () => {};
    made.wrote('add', id, new Promise(done => { answer = done; }), new Date(NOW).toISOString());
    during();
    answer();
    await settle();
    net.onLine = true;
    page.visibilityState = 'visible';
  };
  net.onLine = false;
  await wrote('a');
  page.visibilityState = 'hidden';
  await wrote('b');
  await wrote('c', () => { page.visibilityState = 'hidden'; page.dispatchEvent(new Event('visibilitychange')); });
  await wrote('d', () => { net.onLine = false; window.dispatchEvent(new Event('offline')); });
  await send();
  assert.deepEqual(state.sent.map(half => half.mark), ['offline', 'hidden', 'hidden', 'offline']);
});

test('a page hidden or offline after hearing a change and before painting it is marked', async () => {
  const { state, list } = await timing();
  list.heard([], false);
  list.heard([row('a', NOW + 1)], false);
  page.visibilityState = 'hidden';
  page.dispatchEvent(new Event('visibilitychange'));
  mock.timers.tick(300_000);
  page.visibilityState = 'visible';
  list.heard([row('a', NOW + 1), row('b', NOW + 2)], false);
  net.onLine = false;
  window.dispatchEvent(new Event('offline'));
  mock.timers.tick(16);
  net.onLine = true;
  await send();
  assert.deepEqual(state.sent.map(half => half.mark), ['hidden', 'offline']);
});

test('what the other phone adds, ticks, un-ticks and removes is reported as it arrives and is painted', async () => {
  const { state, list } = await timing();
  list.heard([row('old', NOW - 60_000)], false);
  mock.timers.tick(3000);
  for (const items of [[row('old', NOW - 60_000), row('a', NOW + 2000)], [row('a', NOW + 2000, true)], [row('a', NOW + 2000)]]) {
    list.heard(items, false);
    mock.timers.tick(16);
  }
  await send();
  assert.deepEqual(state.sent.map(({ op, made }) => `${op} ${made - NOW}`), ['add 2000', 'tick 2000', 'remove -60000', 'untick 2000']);
  const [first] = state.sent;
  assert.deepEqual([first.kind, first.at, first.screen, first.since, first.age, first.way, first.rtt], ['heard', NOW + 4000, 16, NOW + 1000, 3000, 'open', 80]);
});

test('nothing is reported of the list as first opened, of a kept copy, or of this phone’s own removal', async () => {
  const { state, made, list } = await timing();
  list.heard([row('a', NOW - 60_000), row('b', NOW - 30_000)], true);
  list.heard([row('a', NOW - 60_000), row('b', NOW - 30_000)], false);
  made.wrote('remove', 'a', new Promise(() => {}));
  list.heard([row('b', NOW - 30_000)], false);
  await send();
  assert.deepEqual(state.sent, []);
});

test('a hidden page and a clock that cannot be read are marked, and the clock’s failure is told once', async () => {
  const { state, list } = await timing({ clock: async () => { throw new Error('no'); } });
  list.heard([], false);
  page.visibilityState = 'hidden';
  list.heard([row('a', NOW + 1)], false);
  page.visibilityState = 'visible';
  list.heard([row('a', NOW + 1), row('b', NOW + 2)], false);
  await settle();
  await send();
  assert.deepEqual(state.sent.map(half => half.mark), ['hidden', 'no-clock']);
  list.close();
  assert.equal(state.faults, 1);
});

test('a fault of the timing’s own never reaches the list, and is told once', async () => {
  const thrown = () => { throw new Error('broken'); };
  const { state, made, list } = await timing({ painted: thrown, send: thrown });
  list.heard([], false);
  list.heard([row('a', NOW + 1)], false);
  list.heard([row('a', NOW + 1), row('b', NOW + 2)], false);
  made.wrote('add', 'c', Promise.resolve(), new Date(NOW).toISOString());
  await settle();
  await send();
  list.close();
  assert.equal(state.faults, 1);
});

test('the server takes halves of numbers and the timing’s words, and nothing typed on the list', () => {
  const report = (half: object) => parseRecipeEvent({ action: 'shopping-timing', outcome: 'ok', timing: [half] });
  const half = { kind: 'heard', op: 'add', made: NOW, at: NOW, screen: -2, link: 'auto' };
  assert.deepEqual(report(half)?.timing, [half]);
  for (const wrong of [{ ...half, name: 'milk' }, { ...half, way: 'milk' }, { ...half, at: 'milk' }, { op: 'add', made: NOW }]) assert.equal(report(wrong), null);
  assert.equal(parseRecipeEvent({ action: 'shopping-timing', outcome: 'failed', code: 'unknown' })?.code, 'unknown');
});

test('a page hidden or offline after a look showed a change and before painting it is marked', async () => {
  const { state, list } = await timing();
  list.looked([['add', row('a', NOW + 1)]]);
  page.visibilityState = 'hidden';
  page.dispatchEvent(new Event('visibilitychange'));
  mock.timers.tick(300_000);
  page.visibilityState = 'visible';
  list.looked([['add', row('b', NOW + 2)]]);
  net.onLine = false;
  window.dispatchEvent(new Event('offline'));
  mock.timers.tick(16);
  net.onLine = true;
  await send();
  assert.deepEqual(state.sent.map(half => half.mark), ['hidden', 'offline']);
});

test('each change the second look puts on the screen is reported, of all four kinds, once it is painted', async () => {
  const { state, list } = await timing();
  list.looked([['add', row('a', NOW + 1)], ['tick', row('b', NOW + 2)], ['untick', row('c', NOW + 3)], ['remove', row('d', NOW + 4)]]);
  mock.timers.tick(16);
  await send();
  assert.deepEqual(state.sent.map(half => [half.kind, half.op, half.made - NOW, half.screen, half.mark]),
    [['looked', 'add', 1, 16, undefined], ['looked', 'tick', 2, 16, undefined], ['looked', 'untick', 3, 16, undefined], ['looked', 'remove', 4, 16, undefined]]);
});
