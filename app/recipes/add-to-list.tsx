'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { newRecipeId as newId } from '../../lib/recipe-record.js';
import { isStaple, itemsFromRecipe, matchingStaples, stapleName, type Addable } from '../../lib/shopping/from-recipe';
import { combine, MAX_NAME, sourcesOf, type Line, type ShoppingItem } from '../../lib/shopping/list';
import type { ShoppingSource, Staple } from '../../lib/shopping/source';
import type { System } from '../../lib/units';
import { useShoppingSource } from '../shopping/shopping-provider';
import styles from '../shopping/shopping.module.css';
import recipeStyles from './recipes.module.css';

// How long a list or the staples this device kept may go unconfirmed before they are used anyway.
const PATIENCE = 4000;

type Read<T> = { held: T; stale: boolean } | 'failed' | null;

/** The list and the staples, while the checklist is open. */
function useWhatIsHeld(source: ShoppingSource | null, open: boolean) {
  const [list, setList] = useState<Read<ShoppingItem[]>>(null);
  const [staples, setStaples] = useState<Read<Staple[]>>(null);
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    if (!source || !open) return;
    setList(null);
    setStaples(null);
    setWaited(false);
    const timer = setTimeout(() => setWaited(true), PATIENCE);
    const stops = [
      source.subscribe({ items: (held, stale) => setList({ held, stale }), error: () => setList('failed') }),
      source.subscribeStaples({ staples: (held, stale) => setStaples({ held, stale }), error: () => setStaples('failed') }),
    ];
    return () => {
      clearTimeout(timer);
      stops.forEach(stop => stop());
    };
  }, [source, open]);
  // With no signal nothing will confirm it, so what this device kept is what there is.
  const answered = (read: Read<unknown>) => read === 'failed' || read !== null && (!read.stale || waited || !navigator.onLine);
  return {
    items: list && list !== 'failed' ? list.held : [],
    staples: staples && staples !== 'failed' ? staples.held : [],
    listFailed: list === 'failed',
    staplesFailed: staples === 'failed',
    ready: answered(list) && answered(staples),
  };
}

const toggle = (held: ReadonlySet<string>, key: string) => {
  const next = new Set(held);
  if (!next.delete(key)) next.add(key);
  return next;
};

const Jar = ({ filled }: { filled: boolean }) => (
  <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" fill="none">
    <rect x="7" y="2.5" width="10" height="3.5" rx="1" fill={filled ? 'currentColor' : 'none'} />
    <path d="M8 6v1.5C6.5 8.5 5.5 10 5.5 12v7a2.5 2.5 0 0 0 2.5 2.5h8a2.5 2.5 0 0 0 2.5-2.5v-7c0-2-1-3.5-2.5-4.5V6" fill={filled ? 'currentColor' : 'none'} />
  </svg>
);

/** "Add to shopping list": a checklist first, and only what is left ticked goes on. */
export default function AddToList({ recipe, factor, system }: { recipe: Addable; factor: number; system: System }) {
  const source = useShoppingSource();
  const dialog = useRef<HTMLDialogElement>(null);
  // The items the open checklist offers, or null while it is closed.
  const [offered, setOffered] = useState<ShoppingItem[] | null>(null);
  // The lines the person has ticked or un-ticked against how they started.
  const [toggled, setToggled] = useState<ReadonlySet<string>>(new Set());
  const [shown, setShown] = useState<ReadonlySet<string>>(new Set());
  const [added, setAdded] = useState<number | null>(null);
  const [refused, setRefused] = useState(false);
  // The checklist last confirmed, so a refusal can bring it back; opening another makes it stale.
  const attempt = useRef(0);
  // When each item was first added: a retry must write what the first try wrote, or the rules refuse it.
  const stamps = useRef(new Map<string, string>());
  const [unsaved, setUnsaved] = useState(false);
  const held = useWhatIsHeld(source, offered !== null);

  useEffect(() => {
    if (offered) dialog.current?.showModal();
    else dialog.current?.close();
  }, [offered]);

  if (!itemsFromRecipe(recipe, factor, system).length) return null;

  function open() {
    const now = Date.now();
    setToggled(new Set());
    setShown(new Set());
    setAdded(null);
    setRefused(false);
    attempt.current += 1;
    setUnsaved(false);
    // A millisecond apart, so the list keeps the recipe's order.
    setOffered(itemsFromRecipe(recipe, factor, system).map((item, index) => ({ ...item, id: newId(), done: false, createdAt: new Date(now + index).toISOString() })));
  }

  // Without the offered ones: a retry finds some of its own there already.
  const offeredIds = new Set(offered?.map(item => item.id));
  const onList = new Map(combine(held.items.filter(item => !item.done && !offeredIds.has(item.id))).map(line => [line.key, line]));
  const lines = combine(offered ?? []).map(line => {
    const staple = line.items.some(item => isStaple(item, held.staples));
    return { ...line, staple, checked: staple === toggled.has(line.key), already: onList.get(line.key) };
  });
  const chosen = lines.filter(line => line.checked);

  /** Kept at once, whether or not anything is then added to the list. */
  function pantry(line: Line) {
    if (!source) return;
    const matched = [...new Set(line.items.flatMap(item => matchingStaples(item, held.staples)))];
    const writes = matched.length ? matched.map(staple => source.removeStaple(staple.id))
      : [source.addStaple({ id: newId(), name: stapleName(line.items[0]).slice(0, MAX_NAME).trim(), createdAt: new Date().toISOString() })];
    setUnsaved(false);
    // The tick follows the icon, whatever was ticked by hand before.
    setToggled(current => new Set([...current].filter(key => key !== line.key)));
    // unreported: the shopping source reports a refused write
    for (const write of writes) write.catch(() => setUnsaved(true));
  }

  /** A refusal brings the checklist back as it was, and a retry writes the same ids again. */
  function add() {
    if (!source || !offered) return;
    const checklist = offered;
    const mine = ++attempt.current;
    setRefused(false);
    // Stamped as they are added, not as the checklist opened: the other phone times their arrival.
    const now = Date.now();
    for (const [index, offer] of chosen.flatMap(line => line.items).entries()) {
      const item = { ...offer, createdAt: stamps.current.get(offer.id) ?? new Date(now + index).toISOString() };
      stamps.current.set(item.id, item.createdAt);
      // Not waited for: with no signal a write settles much later.
      // unreported: the shopping source reports a refused write
      source.add(item).catch(() => {
        if (attempt.current !== mine) return;
        setAdded(null);
        setRefused(true);
        setOffered(checklist);
      });
    }
    setAdded(chosen.length);
    setOffered(null);
  }

  const problem = refused ? <p className={styles.problem} role="alert">Julia could not add those to the list.</p> : null;

  return (
    <div className={recipeStyles.addToList}>
      <button type="button" className={recipeStyles.startCooking} disabled={!source} onClick={open}>Add to shopping list</button>
      {!offered && problem ? problem : added !== null ? <p role="status">{added === 1 ? '1 item' : `${added} items`} added. <Link href="/shopping">See the shopping list</Link></p> : null}
      <dialog ref={dialog} className={`${styles.dialog} ${styles.checklist}`} aria-labelledby="add-title" onClose={() => setOffered(null)}>
        <h2 id="add-title">Add to shopping list</h2>
        <p>Untick what you already have. Tap a line to see its recipes.</p>
        {held.listFailed ? <p className={styles.problem} role="alert">Julia could not read the shopping list, so nothing here is checked against it.</p> : null}
        {held.staplesFailed ? <p className={styles.problem} role="alert">Julia could not read your pantry staples, so none are unticked.</p> : null}
        {unsaved ? <p className={styles.problem} role="alert">Julia could not save that pantry change.</p> : null}
        {offered ? problem : null}
        {!held.ready ? <p role="status">Checking your list and staples...</p> : null}
        <ul aria-label="What will be added">
          {lines.map(line => (
            <li key={line.key}>
              <div className={styles.checkLine}>
                <input type="checkbox" aria-label={`${line.name}${line.amount ? `, ${line.amount}` : ''}`} checked={line.checked} onChange={() => setToggled(current => toggle(current, line.key))} />
                <button type="button" className={styles.checkText} aria-expanded={shown.has(line.key)} onClick={() => setShown(current => toggle(current, line.key))}>
                  <span>{line.name}</span>
                  {line.amount ? <strong className={styles.amount}>{line.amount}</strong> : null}
                  {line.staple ? <span className={styles.note}>Pantry staple</span> : null}
                  {line.already ? <span className={styles.note}>
                    {line.already.amount ? `${line.already.amount} already on the list, makes ${combine([...line.already.items, ...line.items])[0].amount}` : 'Already on the list'}
                  </span> : null}
                </button>
                <button type="button" className={styles.pantry} disabled={!held.ready || held.staplesFailed} onClick={() => pantry(line)}
                  aria-label={line.staple ? `Remove ${stapleName(line.items[0])} from pantry` : `Add ${stapleName(line.items[0])} to pantry`}>
                  <Jar filled={line.staple} />
                </button>
              </div>
              {shown.has(line.key) ? <ul className={styles.sources}>
                {sourcesOf([...line.already?.items ?? [], ...line.items]).map(from => <li key={from.id}>{from.recipe}{from.amount ? `: ${from.amount}` : ''}</li>)}
              </ul> : null}
            </li>
          ))}
        </ul>
        <div className={styles.choices}>
          <button type="button" onClick={() => setOffered(null)}>Cancel</button>
          <button type="button" className={styles.confirm} disabled={!held.ready || !chosen.length} onClick={add}>
            {chosen.length === 1 ? 'Add 1 item' : `Add ${chosen.length} items`}
          </button>
        </div>
      </dialog>
    </div>
  );
}
