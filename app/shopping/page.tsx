'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import KeepOffline from '../keep-offline';
import { newRecipeId as newId } from '../../lib/recipe-record.js';
import { STANDARD_ORDER, type AisleOrder } from '../../lib/shopping/aisle-order';
import { AISLES, type AisleId } from '../../lib/shopping/aisles';
import { keepWarning, uncheckedSince, type KeepStatus } from '../../lib/shopping/keep';
import { combine, groupList, lineChange, MAX_AMOUNT, MAX_NAME, newItem, type Line, type ShoppingItem } from '../../lib/shopping/list';
import { placeOf, renamedAisle, type AisleMemory } from '../../lib/shopping/memory';
import AisleOrderEditor from './aisle-order';
import { ManyRecipes, OneRecipe } from './sources';
import { useSwipe } from './swipe';
import { useShoppingSource } from './shopping-provider';
import type { ShoppingSource } from '../../lib/shopping/source';
import styles from './shopping.module.css';

const UNDO_MILLISECONDS = 2500;
// A removal takes the line off the screen, so its Undo waits longer.
const REMOVED_MILLISECONDS = 5000;
// A fresh page is unconfirmed for a moment even with a good signal, so only a lasting wait is said.
const PATIENCE = 4000;
// About what fits on a phone's line. Where the name's last word and the amount are no longer than this
// together, the amount never leaves that word; else it stays whole and may take a line of its own.
const ONE_LINE = 24;
const staysWithName = (name: string, amount: string) => name.split(' ').at(-1)!.length + amount.length <= ONE_LINE;

function useNoSignal(stale: boolean) {
  const [offline, setOffline] = useState(false);
  const [unconfirmed, setUnconfirmed] = useState(false);
  useEffect(() => {
    const look = () => setOffline(!navigator.onLine);
    look();
    window.addEventListener('online', look);
    window.addEventListener('offline', look);
    return () => {
      window.removeEventListener('online', look);
      window.removeEventListener('offline', look);
    };
  }, []);
  useEffect(() => {
    if (!stale) return setUnconfirmed(false);
    const timer = setTimeout(() => setUnconfirmed(true), PATIENCE);
    return () => clearTimeout(timer);
  }, [stale]);
  return offline || unconfirmed;
}

/** Says when what was said to Google may be missing from the list, and tells the logs once. */
function KeepWarning({ source }: { source: ShoppingSource }) {
  const [status, setStatus] = useState<KeepStatus | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const told = useRef(new Set<string>());

  useEffect(() => source.subscribeKeep?.(setStatus), [source]);
  // The list goes stale by time alone.
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);

  const warning = keepWarning(status, now);
  useEffect(() => {
    if (!warning || told.current.has(warning)) return;
    told.current.add(warning);
    source.report('keep-sync', { code: warning });
  }, [source, warning]);

  if (!status || !warning) return null;
  return (
    <p className={styles.problem} role="alert">
      {warning === 'needs-person'
        ? 'Voice adding needs a person: Google has turned Julia away. What you say to Google stays in Google Keep until this is fixed.'
        : `Julia has not checked Google Keep since ${new Date(uncheckedSince(status)).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })}. Something you added by voice may be missing from this list.`}
    </p>
  );
}

export default function ShoppingPage() {
  const source = useShoppingSource();
  const [items, setItems] = useState<ShoppingItem[] | null>(null);
  const [stale, setStale] = useState(false);
  const [problem, setProblem] = useState('');
  const [typed, setTyped] = useState('');
  const [memory, setMemory] = useState<AisleMemory>(new Map());
  const [order, setOrder] = useState<AisleOrder>(STANDARD_ORDER);
  // The row swiped, and the aisle it is in, while the person picks another.
  const [moving, setMoving] = useState<{ line: Line; from: AisleId } | null>(null);
  // Just ticked here: each stays in its aisle, with its own Undo, until its time is up, even if
  // the other phone clears it meanwhile.
  const [lingering, setLingering] = useState<ReadonlyMap<string, ShoppingItem>>(new Map());
  // The line whose menu is open, the aisle it stands in, and whether its name and amount are being changed.
  const [chosen, setChosen] = useState<{ line: Line; from: AisleId; changing?: boolean } | null>(null);
  // Just removed here, each with its own Undo. Ticked at once, and off this screen while it can be undone.
  const [removed, setRemoved] = useState<ReadonlyMap<string, Line>>(new Map());
  const menu = useRef<HTMLDialogElement>(null);
  /** The list as last heard, for what runs after a wait. */
  const latest = useRef<ShoppingItem[]>([]);
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const field = useRef<HTMLInputElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const mover = useRef<HTMLDialogElement>(null);
  const swipe = useSwipe();
  const noSignal = useNoSignal(stale);

  useEffect(() => source?.subscribe({
    items: (next, unconfirmed) => {
      latest.current = next;
      setItems(next);
      setStale(unconfirmed);
    },
    error: () => setProblem('Julia could not open the shopping list.'),
  }), [source]);

  useEffect(() => source?.subscribeAisles(setMemory), [source]);
  useEffect(() => source?.subscribeAisleOrder(setOrder), [source]);

  useEffect(() => {
    if (moving) mover.current?.showModal();
    else mover.current?.close();
  }, [moving]);

  useEffect(() => {
    if (!chosen) menu.current?.close();
    else if (!menu.current?.open) menu.current?.showModal();
  }, [chosen]);

  useEffect(() => {
    const pending = timers.current;
    return () => pending.forEach(clearTimeout);
  }, []);

  const settle = useCallback((id: string) => {
    clearTimeout(timers.current.get(id));
    timers.current.delete(id);
    setLingering(current => new Map([...current].filter(([other]) => other !== id)));
  }, []);

  /** Sends a write without waiting for it. */
  const send = (write: Promise<void>) => {
    setProblem('');
    // unreported: the shopping source reports a refused write
    write.catch(() => setProblem('Julia could not save that change.'));
  };

  function add(event: FormEvent) {
    event.preventDefault();
    const item = newItem(newId(), typed);
    field.current?.focus();
    if (!source || !item) return;
    send(source.add(item));
    setTyped('');
  }

  /** Ticks or un-ticks a row, and every item said in it. */
  function tick(line: Line) {
    if (!source) return;
    for (const item of line.items) {
      // Written at once, so a phone locked in the next moment still has it.
      send(source.setDone(item, !line.done));
      settle(item.id);
      if (line.done) continue;
      setLingering(current => new Map(current).set(item.id, { ...item, done: true }));
      timers.current.set(item.id, setTimeout(() => settle(item.id), UNDO_MILLISECONDS));
    }
  }

  const hidden = new Set([...removed.values()].flatMap(line => line.items.map(item => item.id)));
  // One the other person un-ticks meanwhile shows again.
  const list = (items ?? []).filter(item => !(item.done && hidden.has(item.id)));
  const clearedElsewhere = [...lingering.values()].filter(item => !list.some(held => held.id === item.id));
  const shown = [...list, ...clearedElsewhere];
  const { aisles, done } = groupList(shown, new Set(lingering.keys()), item => placeOf(item, memory), order);
  const ticked = list.filter(item => item.done);
  const undoable = combine(shown.filter(item => item.done && lingering.has(item.id)));
  const tickedRows = combine(ticked).length;

  function clearCompleted() {
    dialog.current?.close();
    for (const item of ticked) {
      settle(item.id);
      // Each on its own: one refused delete does not stop the rest.
      if (source) send(source.remove(item.id));
    }
    field.current?.focus();
  }

  /** The items the cook saw on the line that are still open, as they are now. */
  const itemsOf = (line: Line) => line.items.flatMap(item => list.find(held => held.id === item.id && !held.done) ?? []);

  function move(to: AisleId) {
    const held = moving ? itemsOf(moving.line) : [];
    // As a swipe always has: the aisle is remembered for the name.
    if (source && held.length) send(source.setAisle(held[0].name, to));
    setMoving(null);
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const typed = new FormData(event.currentTarget);
    const held = chosen ? itemsOf(chosen.line) : [];
    const fields = chosen && held.length ? lineChange(chosen.line, held, String(typed.get('name')), String(typed.get('amount'))) : null;
    if (source && fields) {
      send(source.change(held, fields));
      // The road a swipe takes, so that a renamed line does not jump aisles.
      const aisle = fields.name ? renamedAisle(held[0], fields.name, memory) : null;
      if (aisle) send(source.setAisle(fields.name!, aisle));
    }
    setChosen(null);
  }

  const forget = useCallback((key: string) => {
    clearTimeout(timers.current.get(`removed ${key}`));
    setRemoved(current => new Map([...current].filter(([other]) => other !== key)));
  }, []);

  /** Ticks the line's items, and deletes them once its Undo is past. */
  function remove(line: Line) {
    setChosen(null);
    const held = itemsOf(line);
    if (!source || !held.length) return;
    const ticks = held.map(item => source.setDone(item, true));
    ticks.forEach(send);
    let arrived = false;
    // unreported: `send` has each of these
    void Promise.all(ticks).then(() => { arrived = true; }, () => {});
    const key = held[0].id;
    // Removed again within its seconds, after the other person un-ticked it: they start afresh.
    clearTimeout(timers.current.get(`removed ${key}`));
    setRemoved(current => new Map(current).set(key, { ...line, key, items: held }));
    timers.current.set(`removed ${key}`, setTimeout(() => {
      // With the tick not yet through, or no signal, each stays an ordinary ticked item under Done.
      // One the other person has un-ticked stays: the household's rules refuse it, and the test household's would not.
      const ticked = held.filter(item => latest.current.some(now => now.id === item.id && now.done));
      if (arrived && navigator.onLine) for (const item of ticked) send(source.remove(item.id));
      forget(key);
    }, REMOVED_MILLISECONDS));
    field.current?.focus();
  }

  function restore(line: Line) {
    // As it is now where the list still has it: the whole item is written only if it is gone.
    if (source) for (const item of line.items) send(source.setDone({ ...(items?.find(held => held.id === item.id) ?? item), done: true }, false));
    forget(line.key);
  }

  /** `aisle` is where the row stands, or absent in the done list, which has no aisles to move between. */
  const row = (line: Line, aisle?: AisleId) => (
    <li key={line.key} className={styles.line}>
      <label
        className={[styles.row, line.done ? styles.ticked : '', aisle ? styles.swipes : ''].filter(Boolean).join(' ')}
        {...(aisle ? swipe(() => setMoving({ line, from: aisle })) : {})}
      >
        <input type="checkbox" checked={line.done} onChange={() => tick(line)} />
        <span>{line.name}</span>
        {line.amount ? (
          <>
            {staysWithName(line.name, line.amount) ? '\u00a0' : ' '}
            <strong className={staysWithName(line.name, line.amount) ? styles.gluedAmount : styles.wholeAmount}>{line.amount}</strong>
          </>
        ) : null}
        <OneRecipe items={line.items} />
      </label>
      {aisle && !line.done ? (
        <button type="button" className={styles.more} aria-label={`Menu for ${line.name}`} aria-haspopup="dialog" onClick={() => setChosen({ line, from: aisle })}>⋮</button>
      ) : null}
      <ManyRecipes items={line.items} name={line.name} />
    </li>
  );

  return (
    <main className={styles.page}>
      <KeepOffline onFailed={source ? thrown => source.report('shopping-offline', thrown) : undefined} />
      <h1 className={styles.heading}>Shopping List</h1>
      {noSignal ? (
        <p className={styles.signal} role="status">
          {source?.shared === false ? 'No signal; this practice list is kept on this phone' : 'No signal; changes will sync'}
        </p>
      ) : null}
      {source ? <KeepWarning source={source} /> : null}
      <form className={styles.add} onSubmit={add}>
        <input
          ref={field}
          aria-label="Add an item"
          placeholder="Add an item"
          value={typed}
          onChange={event => setTyped(event.target.value)}
          maxLength={MAX_NAME}
          autoComplete="off"
          enterKeyHint="enter"
          disabled={!source}
        />
        <button type="submit" disabled={!source}>Add</button>
      </form>
      {problem ? <p className={styles.problem} role="alert">{problem}</p> : null}
      {items === null && !problem ? <p className={styles.quiet} role="status">Opening the shopping list...</p> : null}
      {items?.length === 0 ? <p className={styles.quiet}>Nothing on the list yet.</p> : null}
      {items?.length && !aisles.length ? <p className={styles.quiet}>Everything is ticked off.</p> : null}
      {aisles.map(aisle => (
        <section key={aisle.id} className={styles.aisle} aria-labelledby={`aisle-${aisle.id}`}>
          <h2 id={`aisle-${aisle.id}`}>{aisle.label}</h2>
          <ul>{aisle.lines.map(line => row(line, aisle.id))}</ul>
        </section>
      ))}
      {done.length ? (
        <details className={styles.done}>
          <summary>Done ({done.length})</summary>
          <ul>{done.map(line => row(line))}</ul>
        </details>
      ) : null}
      {ticked.length ? (
        <button type="button" className={styles.clear} onClick={() => dialog.current?.showModal()}>Clear completed</button>
      ) : null}
      {source ? <AisleOrderEditor order={order} save={source.setAisleOrder} /> : null}
      <dialog ref={dialog} className={styles.dialog} aria-labelledby="clear-title">
        <h2 id="clear-title">Clear completed items?</h2>
        <p>{tickedRows === 1 ? '1 ticked item' : `${tickedRows} ticked items`} will be removed from the list.</p>
        <div className={styles.choices}>
          <button type="button" onClick={() => dialog.current?.close()} autoFocus>Cancel</button>
          <button type="button" className={styles.confirm} onClick={clearCompleted}>Clear</button>
        </div>
      </dialog>
      <dialog ref={mover} className={`${styles.dialog} ${styles.mover}`} aria-labelledby="move-title" onClose={() => setMoving(null)}>
        <h2 id="move-title">Move {moving?.line.name} to</h2>
        <div className={styles.aisleChoices}>
          {AISLES.map(({ id, label }) => (
            <button key={id} type="button" aria-current={moving?.from === id || undefined} onClick={() => move(id)}>{label}</button>
          ))}
        </div>
        <div className={styles.choices}>
          <button type="button" onClick={() => setMoving(null)} autoFocus>Cancel</button>
        </div>
      </dialog>
      <dialog ref={menu} className={styles.dialog} aria-labelledby="line-title" onClose={() => setChosen(null)}>
        <h2 id="line-title">{chosen?.line.name}</h2>
        {chosen?.changing ? (
          <form className={styles.change} onSubmit={save}>
            <label>Name<input name="name" defaultValue={chosen.line.name} maxLength={MAX_NAME} required autoComplete="off" autoFocus /></label>
            <label>Amount<input name="amount" defaultValue={chosen.line.amount} maxLength={MAX_AMOUNT} autoComplete="off" /></label>
            <div className={styles.choices}>
              <button type="button" onClick={() => setChosen(null)}>Cancel</button>
              <button type="submit" className={styles.confirm}>Save</button>
            </div>
          </form>
        ) : chosen ? (
          <>
            <div className={styles.menuChoices}>
              <button type="button" aria-label={`Change name or amount of ${chosen.line.name}`} onClick={() => setChosen({ ...chosen, changing: true })} autoFocus>Change name or amount</button>
              <button type="button" aria-label={`Move to another aisle: ${chosen.line.name}`} onClick={() => { setChosen(null); setMoving(chosen); }}>Move to another aisle</button>
              <button type="button" aria-label={`Remove ${chosen.line.name}`} onClick={() => remove(chosen.line)}>Remove</button>
            </div>
            <div className={styles.choices}>
              <button type="button" onClick={() => setChosen(null)}>Cancel</button>
            </div>
          </>
        ) : null}
      </dialog>
      <div className={styles.toasts} role="status">
        {[...removed.values()].map(line => (
          <div key={line.key} className={styles.toast}>
            <span>Removed {line.name}</span>
            <button type="button" aria-label={`Undo removing ${line.name}`} onClick={() => restore(line)}>Undo</button>
          </div>
        ))}
        {undoable.map(line => (
          <div key={line.key} className={styles.toast}>
            <span>Ticked off {line.name}</span>
            <button type="button" aria-label={`Undo ticking ${line.name}`} onClick={() => tick(line)}>Undo</button>
          </div>
        ))}
      </div>
    </main>
  );
}
