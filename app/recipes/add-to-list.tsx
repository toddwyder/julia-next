'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { newRecipeId as newId } from '../../lib/recipe-record.js';
import { isStaple, itemsFromRecipe, type Addable } from '../../lib/shopping/from-recipe';
import { combine, sourcesOf, type ShoppingItem } from '../../lib/shopping/list';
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
    // A millisecond apart, so the list keeps the recipe's order.
    setOffered(itemsFromRecipe(recipe, factor, system).map((item, index) => ({ ...item, id: newId(), done: false, createdAt: new Date(now + index).toISOString() })));
  }

  const onList = new Map(combine(held.items.filter(item => !item.done)).map(line => [line.key, line]));
  const lines = combine(offered ?? []).map(line => {
    const staple = line.items.some(item => isStaple(item, held.staples));
    return { ...line, staple, checked: staple === toggled.has(line.key), already: onList.get(line.key) };
  });
  const chosen = lines.filter(line => line.checked);

  function add() {
    if (!source) return;
    for (const item of chosen.flatMap(line => line.items)) {
      // Not waited for: with no signal a write settles much later.
      // unreported: the shopping source reports a refused write
      source.add(item).catch(() => setRefused(true));
    }
    setAdded(chosen.length);
    setOffered(null);
  }

  return (
    <div className={recipeStyles.addToList}>
      <button type="button" className={recipeStyles.startCooking} disabled={!source} onClick={open}>Add to shopping list</button>
      {refused ? <p className={styles.problem} role="alert">Julia could not add those to the list.</p>
        : added !== null ? <p role="status">{added === 1 ? '1 item' : `${added} items`} added. <Link href="/shopping">See the shopping list</Link></p> : null}
      <dialog ref={dialog} className={`${styles.dialog} ${styles.checklist}`} aria-labelledby="add-title" onClose={() => setOffered(null)}>
        <h2 id="add-title">Add to shopping list</h2>
        <p>Untick what you already have. Tap a line to see its recipes.</p>
        {held.listFailed ? <p className={styles.problem} role="alert">Julia could not read the shopping list, so nothing here is checked against it.</p> : null}
        {held.staplesFailed ? <p className={styles.problem} role="alert">Julia could not read your pantry staples, so none are unticked.</p> : null}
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
