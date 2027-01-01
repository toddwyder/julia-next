// Two phones with the real second look, on a made-up server and mocked time (JUL-513). Both change
// one list in random ordinary ways, renaming, moving and removing single items too (JUL-536), while their listeners are silent or late. The seed is fixed, so a
// failing sequence fails again: its number is in the message. One in four goes on past 32 s, ticking and
// adding while a read still differs from the listener; the looks end by design, so from there only what
// leaves a screen is checked.
import assert from 'node:assert/strict';
import { mock, test } from 'node:test';

import type { ShoppingItem } from './list.ts';
import { EVERY, FOR, secondLook, type Mine } from './second-look.ts';

const page = Object.assign(new EventTarget(), { visibilityState: 'visible' });
Object.defineProperty(globalThis, 'document', { value: page, configurable: true });
Object.defineProperty(globalThis, 'window', { value: new EventTarget(), configurable: true });
Object.defineProperty(globalThis, 'navigator', { value: { onLine: true }, configurable: true });

const NOW = Date.parse('2026-12-31T12:00:00.000Z');
const STEP = 100;
const SEQUENCES = Number(process.env.JULIA_SEQUENCES) || 600;

type Rows = Map<string, ShoppingItem>;
const copy = (rows: Rows): Rows => new Map([...rows].map(([id, row]) => [id, { ...row }]));
// A removed row is gone from every screen.
const said = (row: ShoppingItem | undefined) => (row && !row.removed ? `${row.done ? 'done' : 'open'} ${row.name} in ${row.aisle}` : 'gone');
const editsIn = (rows: ShoppingItem[]) => rows.reduce((sum, row) => sum + (row.edits ?? 0), 0);
const totals = (rows: Iterable<ShoppingItem>) => { const all = [...rows]; return `${all.length} ${all.filter(row => row.done).length} ${editsIn(all)}`; };

/** One sequence. Says what went wrong, or that only two changes that leave both counts equal hid something. */
async function sequence(seed: number): Promise<{ wrong?: string; hidden: boolean }> {
  let state = seed * 2_654_435_761 >>> 0;
  const random = () => {
    state = state + 0x6d2b79f5 >>> 0;
    let value = Math.imul(state ^ state >>> 15, 1 | state);
    value ^= value + Math.imul(value ^ value >>> 7, 61 | value);
    return ((value ^ value >>> 14) >>> 0) / 4_294_967_296;
  };
  const between = (from: number, to: number) => from + Math.round(random() * (to - from));

  let ids = 0;
  const item = (done: boolean): ShoppingItem => {
    const id = `item${ids += 1}`;
    return { id, name: id, aisle: 'bakery', done, createdAt: new Date(Date.now()).toISOString() };
  };
  const server: Rows = new Map(Array.from({ length: between(1, 4) }, () => item(random() < 0.4)).map(row => [row.id, row]));
  /** What is due, by time; run in order of asking. */
  const due: [number, () => void][] = [];
  const after = (milliseconds: number, run: () => void) => { due.push([Date.now() + milliseconds, run]); };
  const answer = <T>(value: () => T) => new Promise<T>(done => after(between(1, 3) * STEP, () => done(value())));
  /** The server's changes, for the check of what the other phone shows. */
  const changes: { at: number; by: number; id: string }[] = [];
  let sendingLeft = 0;
  /** Each name the server has held, by the order it arrived there. */
  const arrived = new Map<string, number>();
  let renames = 0;
  /** What somebody has removed: only these may leave a screen. */
  const removed = new Set<string>();

  const phones = [0, 1].map(number => {
    // Most listeners bring the list and then go silent; some never bring it; some wake up later.
    const brings = random() < 0.8;
    const wakes = random() < 0.3 ? Date.now() + between(2_000, 20_000) : Infinity;
    let brought = brings;
    let cached: Rows = brings ? copy(server) : new Map();
    const leftovers = new Map<string, { what: Partial<ShoppingItem> | 'removed' | 'add'; count: number }>();
    const here = new Map<string, Partial<ShoppingItem> | 'removed'>();
    const touched = new Set<string>();
    /**
     * Items this phone may show stale, or not at all, until the next read: a write of its own refused, or
     * an un-tick of one cleared within the same second.
     */
    const turnedAway = new Set<string>();
    let applied = 0;
    let settled = 0;
    const look = secondLook({
      way: 'open',
      counts: () => answer(() => { const [all, done] = totals(server.values()).split(' ').map(Number); return [all, done] as [number, number]; }),
      edits: () => answer(() => editsIn([...server.values()])),
      read: () => answer(() => [...copy(server).values()]),
      sending: () => new Set(leftovers.keys()),
      mine: (): Mine => new Map([...[...leftovers].flatMap(([id, { what }]) => (what === 'add' ? [] : [[id, what] as const])), ...here]),
      changed: () => {}, missed: () => {}, silent: () => {}, failed: thrown => { throw thrown; },
    });
    const hear = () => look.heard([...copy(cached).values()], !brought);
    if (brings) hear();

    /** Shows the change here at once, takes it to the server, and later hears that it is there. */
    const write = (id: string, what: Partial<ShoppingItem> | 'removed' | 'add', local: () => boolean, remote: () => boolean) => {
      touched.add(id);
      const before = cached.get(id);
      let refused = false;
      leftovers.set(id, { what, count: (leftovers.get(id)?.count ?? 0) + 1 });
      const prior = here.get(id);
      if (what !== 'add') here.set(id, what === 'removed' || prior === 'removed' || what.edits !== undefined ? what : { ...prior, ...what });
      const shown = local();
      if (shown) hear();
      const send = between(1, 30) * STEP;
      // One phone's writes arrive, and are answered, in the order they were made.
      applied = Math.max(applied + STEP, Date.now() + Math.ceil(send / 2));
      settled = Math.max(settled + STEP, applied, Date.now() + send);
      sendingLeft += 1;
      after(applied - Date.now(), () => { refused = !remote(); if (refused) turnedAway.add(id); });
      after(settled - Date.now(), () => {
        sendingLeft -= 1;
        const saidFirst = send % 200 === 0;
        const done = () => {
          const left = leftovers.get(id)!;
          if ((left.count -= 1) === 0) leftovers.delete(id);
        };
        if (!saidFirst) done();
        // A refused write is taken back from what the phone shows.
        if (refused && shown && !leftovers.has(id)) {
          if (before) cached.set(id, before);
          else cached.delete(id);
        }
        // The listener says nothing when a removal is answered.
        if (shown && (refused || what !== 'removed')) hear();
        if (saidFirst) done();
      });
    };
    const store = (row: ShoppingItem) => { server.set(row.id, row); changes.push({ at: Date.now(), by: number, id: row.id }); return true; };
    const drop = (id: string) => {
      // The rules let only a ticked item be removed.
      const row = server.get(id);
      if (row && !row.done && !row.removed) return false;
      if (server.delete(id)) changes.push({ at: Date.now(), by: number, id });
      return true;
    };
    /** A person's change of name or aisle, which counts up `edits` where it arrives. One already gone stays gone. */
    const change = (row: ShoppingItem, fields: Partial<ShoppingItem>) => {
      const over = (held: ShoppingItem) => ({ ...held, ...fields, edits: (held.edits ?? 0) + 1 });
      const { done: _, ...seen } = row;
      write(row.id, { ...seen, ...fields, edits: (row.edits ?? 0) + 1 }, () => { const held = cached.get(row.id); if (held) cached.set(row.id, over(held)); return !!held; },
        () => {
          const there = server.get(row.id);
          if (there && fields.name) arrived.set(fields.name, arrived.size + 1);
          return !!there && store(over(there));
        });
    };
    /** One item from its line's menu: marked removed, and kept until something is cleared. */
    const removeItem = (row: ShoppingItem) => {
      removed.add(row.id);
      change(row, { removed: true, done: true });
    };
    const remove = (row: ShoppingItem) => {
      removed.add(row.id);
      write(row.id, 'removed', () => cached.delete(row.id), () => drop(row.id));
    };

    return {
      look, touched, turnedAway,
      wake() {
        if (Date.now() < wakes) return false;
        const next = copy(server);
        // What is still being sent stays as this phone has it.
        for (const id of leftovers.keys()) {
          const row = cached.get(id);
          if (row) next.set(id, row);
          else next.delete(id);
        }
        const news = !brought || next.size !== cached.size || [...next].some(([id, row]) => said(cached.get(id)) !== said(row));
        brought = true;
        cached = next;
        if (news) hear();
        return news;
      },
      /** One thing a person does with what is on their screen. */
      act(kinds = 13) {
        const all = look.merge();
        const rows = all.filter(row => !row.removed);
        const ticked = rows.filter(row => row.done);
        const open = rows.filter(row => !row.done);
        const pick = (from: ShoppingItem[]) => from[between(0, from.length - 1)];
        const kind = between(0, kinds);
        if (kind < 3 || !rows.length) {
          const row = item(false);
          write(row.id, 'add', () => { cached.set(row.id, row); return true; }, () => store({ ...row }));
        } else if (kind < 6 && open.length) {
          const row = pick(open);
          // A tick is written over what is there; the phone shows it at once only for an item its listener has.
          write(row.id, { done: true }, () => { const held = cached.get(row.id); if (held) cached.set(row.id, { ...held, done: true }); return !!held; },
            () => { const there = server.get(row.id); return !!there && store({ ...there, done: true }); });
        } else if (kind < 8 && ticked.length) {
          const row = { ...pick(ticked), done: false };
          // An un-tick writes the tick alone; a row since cleared is written whole again.
          write(row.id, { done: false }, () => { cached.set(row.id, { ...(cached.get(row.id) ?? row), done: false }); return true; },
            () => {
              const there = server.get(row.id);
              // Cleared by the other person within the same second: written back whole, and until the next
              // look this screen may show its listener's own older row.
              if (!there) turnedAway.add(row.id);
              return store(there ? { ...there, done: false } : { ...row });
            });
        } else if (kind < 10 && ticked.length) {
          if (kind === 8) remove(pick(ticked));
          // Clear completed takes what was removed from a menu with it.
          else [...ticked, ...all.filter(row => row.removed)].forEach(remove);
        } else if (kind === 10 || kind === 11) {
          const row = pick(rows);
          change(row, { name: `${row.id} named ${renames += 1}` });
        } else if (kind === 12) {
          change(pick(rows), { aisle: random() < 0.5 ? 'dairy' : 'frozen' });
        } else if (kind === 13) {
          removeItem(pick(rows));
        }
      },
    };
  });

  let actions = between(3, 8);
  let nextAction = Date.now() + between(500, 3_000);
  const firstShown = [new Map<(typeof changes)[number], boolean>(), new Map<(typeof changes)[number], boolean>()];
  let quietSince: number | undefined;
  let wrong: string | undefined;
  let hidden = false;
  /** Whether this phone shows the item as the server has it; true too when only equal counts could hide it. */
  const check = (number: number, id: string) => {
    const rows = phones[number].look.merge();
    if (said(rows.find(row => row.id === id)) === said(server.get(id))) return true;
    if (totals(rows) !== totals(server.values())) return false;
    hidden = true;
    return true;
  };
  const ends = () => {
    for (const number of [0, 1]) {
      for (const id of new Set([...server.keys(), ...phones[number].look.merge().map(row => row.id)])) {
        if (!check(number, id)) wrong ??= `phone ${number} ends with ${id} ${said(phones[number].look.merge().find(row => row.id === id))}, the server ${said(server.get(id))}`;
      }
    }
  };
  const onScreen = (phone: (typeof phones)[number]) => phone.look.merge().filter(row => !row.removed);
  const shown = phones.map(phone => new Set(onScreen(phone).map(row => row.id)));
  /** The newest of the server's names each phone has shown, by item. */
  const newest = [new Map<string, number>(), new Map<string, number>()];
  /** The part after 32 s, in one sequence of four. */
  let late = false;
  for (;;) {
    mock.timers.tick(STEP);
    due.sort(([a], [b]) => a - b);
    while (due.length && due[0][0] <= Date.now()) due.shift()![1]();
    for (let turn = 0; turn < 8; turn += 1) await Promise.resolve();
    const news = phones.map(phone => phone.wake()).includes(true);
    if (actions && Date.now() >= nextAction) {
      actions -= 1;
      // Late on, only adds and ticks.
      phones[between(0, 1)].act(late ? 5 : 13);
      nextAction = Date.now() + between(300, 3_000);
    }
    phones.forEach((phone, number) => {
      const now = new Set(onScreen(phone).map(row => row.id));
      for (const id of shown[number]) {
        if (!now.has(id) && !removed.has(id) && !phone.turnedAway.has(id)) wrong ??= `${id}, which nobody removed, left phone ${number}'s screen at ${(Date.now() - NOW) / 1000} s`;
      }
      shown[number] = now;
      for (const row of onScreen(phone)) {
        const order = arrived.get(row.name) ?? (row.name === row.id ? 0 : undefined);
        const before = newest[number].get(row.id) ?? 0;
        // A change made to an item the other has removed shows the listener's row until it is refused.
        if (order === undefined || !server.has(row.id) || phone.turnedAway.has(row.id)) continue;
        if (order < before) wrong ??= `phone ${number} shows an older name of ${row.id} at ${(Date.now() - NOW) / 1000} s`;
        else newest[number].set(row.id, order);
      }
    });
    // The other person's change to an item this phone did not touch shows within 5 s.
    for (const change of late ? [] : changes) {
      const number = 1 - change.by;
      if (phones[number].touched.has(change.id) || firstShown[number].has(change)) continue;
      const later = changes.some(one => one !== change && one.id === change.id && one.at >= change.at);
      const rows = phones[number].look.merge();
      if (later || said(rows.find(row => row.id === change.id)) === said(server.get(change.id))) firstShown[number].set(change, true);
      else if (Date.now() - change.at >= 5_000) {
        firstShown[number].set(change, false);
        if (!check(number, change.id)) wrong ??= `phone ${number} did not show the other's change to ${change.id} within 5 s`;
      }
    }
    if (actions || sendingLeft || news) quietSince = undefined;
    else quietSince ??= Date.now();
    // Two looks after the last send, or after a late listener's last word: it drops the answer under way.
    if (quietSince === undefined || Date.now() - quietSince < 2 * EVERY + 600) continue;
    if (late) break;
    ends();
    if (seed % 4) break;
    late = true;
    actions = between(2, 4);
    nextAction = Math.max(Date.now(), NOW + FOR) + between(1_000, 12_000);
    quietSince = undefined;
  }
  phones.forEach(phone => phone.look.stop());
  return { wrong, hidden };
}

test(`two phones changing one list end as the server has it, ${SEQUENCES} random sequences`, async context => {
  const wrong: string[] = [];
  let hidden = 0;
  for (let seed = 1; seed <= SEQUENCES; seed += 1) {
    mock.timers.enable({ apis: ['setTimeout', 'Date'], now: NOW });
    const found = await sequence(seed);
    mock.timers.reset();
    if (found.wrong) wrong.push(`${seed}: ${found.wrong}`);
    else if (found.hidden) hidden += 1;
  }
  context.diagnostic(`${wrong.length} wrong; in ${hidden} something stayed hidden only because both counts were equal`);
  assert.equal(wrong.length, 0, `${wrong.length} of ${SEQUENCES} sequences:\n${wrong.slice(0, 8).join('\n')}`);
});
