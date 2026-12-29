'use client';

import { useRef, useState } from 'react';
import { isStandard, moveAisle, STANDARD_ORDER, type AisleOrder } from '../../lib/shopping/aisle-order';
import { AISLES } from '../../lib/shopping/aisles';
import styles from './shopping.module.css';

const LABELS = new Map<string, string>(AISLES.map(aisle => [aisle.id, aisle.label]));

/** Shows the order the aisles are walked, and moves them. A failed save is said where the person is. */
export default function AisleOrderEditor({ order, save }: { order: AisleOrder; save: (order: AisleOrder) => Promise<void> }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);

  function show() {
    setFailed(false);
    setOpen(true);
    dialog.current?.showModal();
  }

  /** Sends without waiting: with no signal the promise settles only once there is one. */
  function keep(next: AisleOrder) {
    setFailed(false);
    // unreported: the shopping source reports a refused write
    save(next).catch(() => setFailed(true));
  }

  const problem = failed ? <p className={styles.problem} role="alert">Julia could not save the aisle order.</p> : null;
  return (
    <>
      {open ? null : problem}
      <button type="button" className={styles.clear} onClick={show}>Aisle order</button>
      <dialog ref={dialog} className={`${styles.dialog} ${styles.mover}`} aria-labelledby="order-title" onClose={() => setOpen(false)}>
        <h2 id="order-title">Aisle order</h2>
        <p>Put the aisles in the order you walk your store.</p>
        {open ? problem : null}
        <ol className={styles.order}>
          {order.map((id, at) => (
            <li key={id}>
              <span>{LABELS.get(id)}</span>
              <button type="button" aria-label={`Move ${LABELS.get(id)} up`} disabled={at === 0} onClick={() => keep(moveAisle(order, id, -1))}>↑</button>
              <button type="button" aria-label={`Move ${LABELS.get(id)} down`} disabled={at === order.length - 1} onClick={() => keep(moveAisle(order, id, 1))}>↓</button>
            </li>
          ))}
        </ol>
        <div className={styles.choices}>
          <button type="button" disabled={isStandard(order)} onClick={() => keep(STANDARD_ORDER)}>Use standard order</button>
          <button type="button" className={styles.confirm} onClick={() => dialog.current?.close()} autoFocus>Done</button>
        </div>
      </dialog>
    </>
  );
}
