// The shopping changes this device has made and not yet seen settle. Firestore keeps a queued
// write over a reload and sends it, but drops a refused one without a word to the new page. So
// each change is noted here, and a later page asks the household whether it arrived.
//
// A page that is left at once may not even have queued its writes: Firestore stores them one by
// one, after the call returns. So an added item is noted whole, to be written again.
import type { ShoppingItem } from './list.ts';

export type Op = 'add' | 'tick' | 'undo' | 'clear' | 'edit' | 'remove' | 'restore';
/** A change by hand, a removal or its Undo: what it writes, and the count of `edits` once it has. */
export type ByHand = { fields: Partial<ShoppingItem>; edits: number };
/** `item` is the whole of an added or un-ticked item, or of one a removal's Undo puts back. */
export type Unsent = { key: string; uid: string; page: string; id: string; op: Op; item?: ShoppingItem; by?: ByHand };

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

const KEY = 'julia.unsent-shopping.v1';
const PAGE = crypto.randomUUID();

function all(store: Store): Unsent[] {
  try {
    const kept = JSON.parse(store.getItem(KEY) ?? '[]');
    return Array.isArray(kept) ? kept : [];
  } catch {
    return [];
  }
}

/** Whether the browser kept the notes. */
function save(store: Store, changes: Unsent[]): boolean {
  try {
    if (changes.length) store.setItem(KEY, JSON.stringify(changes));
    else store.removeItem(KEY);
    return true;
  } catch {
    // unreported: a browser that denies storage still sends the change, and `tracked` reports an add
    return false;
  }
}

export function forgetChanges(store: Store, changes: Pick<Unsent, 'key'>[]) {
  const gone = new Set(changes.map(change => change.key));
  save(store, all(store).filter(change => !gone.has(change.key)));
}

/** Notes a change, and returns what to call once its write has settled either way. `unkept` hears at once of a note the browser refused. */
export function noteChange(store: Store, uid: string, id: string, op: Op, page: string = PAGE, item?: ShoppingItem, unkept?: () => void, by?: ByHand): () => void {
  const key = crypto.randomUUID();
  if (!save(store, [...all(store), { key, uid, page, id, op, item, by }])) unkept?.();
  return () => forgetChanges(store, [{ key }]);
}

/** What an earlier page of this person's left unsettled. */
export function leftovers(store: Store, uid: string, page: string = PAGE): Unsent[] {
  return all(store).filter(change => change.uid === uid && change.page !== page);
}

/** Drops every note, and says how many there were. */
export function discardUnsent(store: Store): number {
  const { length } = all(store);
  save(store, []);
  return length;
}

/**
 * Writes again the added items of an earlier page that this device never stored. One it did
 * store, or has since seen cleared, is left alone: `stored` answers for it. One it never
 * stored was never sent, so writing it cannot bring back an item someone cleared.
 */
export async function writeLost(changes: Pick<Unsent, 'op' | 'item'>[], stored: (id: string) => Promise<unknown>, write: (item: ShoppingItem) => void): Promise<void> {
  await Promise.all(changes.map(async ({ op, item }) => {
    if (op !== 'add' || !item) return;
    try {
      await stored(item.id);
    } catch {
      // unreported: not being on this device is the answer asked for
      write(item);
    }
  }));
}

/**
 * The changes by hand, removals and their Undos of an earlier page, once whatever the device had
 * queued has arrived. One the item does not show never got there: it is sent again, unless somebody
 * has changed the item since, and then it is reported instead of written over theirs. Answers what
 * is to be reported. One for an item since deleted lost nothing.
 */
export async function resendLost(changes: Pick<Unsent, 'id' | 'op' | 'by'>[], held: (id: string) => Partial<ShoppingItem> | undefined, send: (id: string, fields: Partial<ShoppingItem>) => Promise<void>): Promise<Op[]> {
  // What one page did to one item, in the order it did it.
  const byItem = new Map<string, ByHand & { op: Op }>();
  for (const { id, op, by } of changes) if (by) byItem.set(id, { op, edits: by.edits, fields: { ...byItem.get(id)?.fields, ...by.fields } });
  const lost = await Promise.all([...byItem].map(async ([id, { op, edits, fields }]): Promise<Op[]> => {
    const item = held(id);
    // The tick goes with a removal, and another phone may since have ticked or un-ticked.
    if (!item || Object.entries(fields).every(([key, value]) => key === 'done' || item[key as keyof ShoppingItem] === value)) return [];
    if ((item.edits ?? 0) >= edits) return [op];
    try {
      await send(id, fields);
      return [];
    } catch {
      // unreported: handed back, and reported by the caller
      return [op];
    }
  }));
  return lost.flat();
}

/**
 * Which ticks, adds and clears the household's list shows were refused: at most one per item. The
 * other phone may since have ticked or cleared an item, which is not a refusal. A change by hand, a
 * removal and its Undo are `resendLost`'s.
 */
export function refusedChanges(changes: Pick<Unsent, 'id' | 'op' | 'by'>[], item: (id: string) => { done: boolean } | null): Op[] {
  const byItem = new Map<string, Op[]>();
  for (const { id, op, by } of changes) if (!by) byItem.set(id, [...(byItem.get(id) ?? []), op]);
  return [...byItem].flatMap(([id, ops]) => {
    const last = ops[ops.length - 1];
    const held = item(id);
    if (last === 'clear') return held?.done ? [last] : [];
    if (!held) {
      const lost = ops.filter(op => op === 'add' || op === 'undo').pop();
      return lost ? [lost] : [];
    }
    if (last === 'add') return [];
    return held.done === (last === 'tick') ? [] : [last];
  });
}

let toldUnkept = false;

/** One report for a tap, however many items it added: a recipe's are all added in one turn. */
function onceATap(report: () => void) {
  if (toldUnkept) return;
  toldUnkept = true;
  queueMicrotask(() => { toldUnkept = false; });
  report();
}

/**
 * Runs a write under its note. `refused` hears of a failure, also one thrown at once, as a
 * database that has stopped working does where a refused write would reject.
 *
 * It also hears, before the write is made, of an add, a change by hand, a removal or its Undo whose
 * note the browser would not keep: a cook who leaves at once may lose it, and no later page would
 * know. The write goes on. Writes made in one tap share one such report.
 */
export function tracked(store: Store, uid: string, id: string, op: Op, write: () => Promise<void>, refused: (thrown: unknown) => void, item?: ShoppingItem, by?: ByHand): Promise<void> {
  const settled = noteChange(store, uid, id, op, PAGE, item, op === 'add' || by ? () => onceATap(() => refused({ code: 'not-kept' })) : undefined, by);
  let written: Promise<void>;
  try {
    written = write();
  } catch (thrown) {
    written = Promise.reject(thrown);
  }
  return written.then(settled, thrown => {
    settled();
    refused(thrown);
    throw thrown;
  });
}

/** Hands out, for each change to an item, a question: has this page changed that item again since? */
export function latestChanges(): (id: string) => () => boolean {
  const latest = new Map<string, number>();
  return id => {
    const mine = (latest.get(id) ?? 0) + 1;
    latest.set(id, mine);
    return () => latest.get(id) !== mine;
  };
}

/**
 * What to make of a refused tick. Nothing was lost if the item has been un-ticked here since, or
 * the other phone has cleared it; the refusal alone does not say which (firestore.rules judges a
 * write to a missing item as a new one).
 */
export async function tickRefused(thrown: unknown, superseded: () => boolean, exists: () => Promise<boolean>): Promise<void> {
  if (superseded()) return;
  let there: boolean;
  try {
    there = await exists();
  } catch {
    there = true;
  }
  if (there && !superseded()) throw thrown;
}
