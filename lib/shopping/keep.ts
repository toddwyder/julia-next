// What the Google Keep sync (scripts/keep-sync.ts) and the shopping screen share: which items
// said to Google go on the list, and when the screen has to warn that the list may be missing some.
import { newItem, sameName, type ShoppingItem } from './list.ts';

/** One unticked line of the Keep list "Shopping list". */
export type KeepItem = { id: string; text: string };

/** How the last tries went, kept at keepSync/status. Times are ISO strings. */
export type KeepStatus = {
  startedAt: string; lastSyncAt?: string; needsPerson: boolean;
  /** The last sign-in the sync took (lib/keep-sign-in.ts), by when it was sent, and what Google said. */
  codeAt?: string; codeRefused?: boolean;
};

export const STALE_AFTER = 3 * 60 * 60 * 1000;

/**
 * The list item a Keep line becomes, or null when the list already has it: an item of that name
 * added by hand or by voice and not ticked off. A line with nothing but space is null too.
 */
export function itemFor(id: string, text: string, list: readonly Pick<ShoppingItem, 'name' | 'done' | 'recipeId'>[], now?: string): ShoppingItem | null {
  const item = newItem(id, text, now);
  if (!item) return null;
  const has = list.some(held => !held.done && held.recipeId === undefined && sameName(held.name) === sameName(item.name));
  return has ? null : item;
}

export function isKeepStatus(value: unknown): value is KeepStatus {
  const status = value as Partial<KeepStatus> | null | undefined;
  return typeof status === 'object' && status !== null && typeof status.startedAt === 'string'
    && typeof status.needsPerson === 'boolean' && (status.lastSyncAt === undefined || typeof status.lastSyncAt === 'string');
}

/** Since when nothing has been known to be complete: the last good check, or the first try. */
export const uncheckedSince = (status: KeepStatus) => status.lastSyncAt ?? status.startedAt;

/** What the screen has to say about voice adding, if anything. */
export function keepWarning(status: KeepStatus | null, now: number): 'needs-person' | 'stale' | null {
  if (!status) return null;
  if (status.needsPerson) return 'needs-person';
  return now - Date.parse(uncheckedSince(status)) > STALE_AFTER ? 'stale' : null;
}
