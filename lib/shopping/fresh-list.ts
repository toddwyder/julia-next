// The shopping list is asked for with a query never asked before, so its listener cannot resume:
// a resumed one has likely been what sat silent for 30 s (JUL-513). Each asking reads the whole list.
//
// The SDK keeps a record of every query on the device, and drops old ones only once the cached
// documents pass 40 MB, which Julia's never will. So this removes the records of lists nothing is
// listening to any more. It edits the SDK's own IndexedDB stores, never the one holding unsent
// writes; `shopping.e2e.ts` fails if an SDK upgrade changes them.
import { collection, documentId, query, where, type Firestore } from 'firebase/firestore';

/** In the query's filter, and so in the SDK's record of it. It names no item. */
const MARK = 'julia-list-';

export function freshList(db: Firestore, from: string, failed: (thrown: unknown) => void) {
  const mark = `${MARK}${crypto.randomUUID()}`;
  let release = () => {};
  // Made before the lock is asked for, which may be granted after the listening has stopped.
  const released = new Promise<void>(resolve => { release = resolve; });
  // Held while listening, so that no tab removes the record of another's list.
  if (navigator.locks) {
    navigator.locks.request(mark, () => released).catch(failed);
    forgetOldLists(`firestore/${db.app.name}/${db.app.options.projectId}/main`).catch(failed);
  }
  return { query: query(collection(db, from), where(documentId(), '!=', mark)), release };
}

const done = <T>(request: IDBRequest<T>) => new Promise<T>((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

async function forgetOldLists(name: string) {
  const opening = indexedDB.open(name);
  // Not there yet: leave it for the SDK to make.
  let absent = false;
  opening.onupgradeneeded = () => {
    absent = true;
    opening.transaction!.abort();
  };
  const database = await done(opening).catch(thrown => {
    if (absent) return null;
    throw thrown;
  });
  if (!database) return;
  try {
    const targets = await done<{ targetId: number; canonicalId: string }[]>(database.transaction('targets').objectStore('targets').getAll());
    // Read after the records: a list's lock is asked for before its record is written.
    const held = (await navigator.locks.query()).held!.map(lock => lock.name!);
    const old = targets.filter(target => {
      const mark = new RegExp(`${MARK}[0-9a-f-]{36}`).exec(target.canonicalId)?.[0];
      return mark && !held.includes(mark);
    });
    if (!old.length) return;
    const write = database.transaction(['targets', 'targetDocuments', 'targetGlobal'], 'readwrite');
    const written = new Promise<void>((resolve, reject) => {
      write.oncomplete = () => resolve();
      write.onabort = () => reject(write.error);
    });
    for (const { targetId } of old) {
      write.objectStore('targets').delete(targetId);
      // Every [targetId, path] row: an array sorts after any path.
      write.objectStore('targetDocuments').delete(IDBKeyRange.bound([targetId], [targetId, []]));
    }
    const counts = write.objectStore('targetGlobal').openCursor();
    counts.onsuccess = () => {
      const cursor = counts.result;
      cursor?.update({ ...cursor.value, targetCount: Math.max(0, cursor.value.targetCount - old.length) });
    };
    await written;
  } finally {
    database.close();
  }
}
