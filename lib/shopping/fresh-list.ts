// The shopping list is asked for with one of many queries picked at random, so that its listener
// seldom resumes what the last openings left: resuming is the likely cause of its sitting silent for
// 30 s (JUL-513). A query picked again, typically hundreds of openings later, resumes that old copy.
// The SDK keeps a record of every query on the device, so the set is fixed to bound them: with a
// 50-item list, 500 records took about 13 MB and 1,000 about 26 MB (measured on the emulator).
import { collection, documentId, query, where, type Firestore } from 'firebase/firestore';

export const MARKS = 500;

/** The id the query leaves out, which names no item. */
export const listMark = (random = Math.random()) => `julia-list-${Math.floor(random * MARKS)}`;

export const freshList = (db: Firestore, from: string) => query(collection(db, from), where(documentId(), '!=', listMark()));
