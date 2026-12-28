// The shopping changes this device has made and not yet seen settle. Firestore keeps a queued
// write over a reload and sends it, but drops a refused one without a word to the new page. So
// each change is noted here, and a later page asks the household whether it arrived.
export type Op = 'add' | 'tick' | 'undo' | 'clear';
export type Unsent = { key: string; uid: string; page: string; id: string; op: Op };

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

function save(store: Store, changes: Unsent[]) {
  try {
    if (changes.length) store.setItem(KEY, JSON.stringify(changes));
    else store.removeItem(KEY);
  } catch {
    // A browser that denies storage still sends the change; only the check after a reload is lost.
  }
}

export function forgetChanges(store: Store, changes: Pick<Unsent, 'key'>[]) {
  const gone = new Set(changes.map(change => change.key));
  save(store, all(store).filter(change => !gone.has(change.key)));
}

/** Notes a change, and returns what to call once its write has settled either way. */
export function noteChange(store: Store, uid: string, id: string, op: Op, page: string = PAGE): () => void {
  const key = crypto.randomUUID();
  save(store, [...all(store), { key, uid, page, id, op }]);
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
 * Which changes the household's list shows were refused: at most one per item. The other phone
 * may since have ticked or cleared an item, which is not a refusal.
 */
export function refusedChanges(changes: Pick<Unsent, 'id' | 'op'>[], item: (id: string) => { done: boolean } | null): Op[] {
  const byItem = new Map<string, Op[]>();
  for (const { id, op } of changes) byItem.set(id, [...(byItem.get(id) ?? []), op]);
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
