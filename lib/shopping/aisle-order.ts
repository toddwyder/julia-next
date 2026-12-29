// The order the household walks its store. Without one of its own it is the standard order.
import { AISLES, type AisleId } from './aisles.ts';

/** Every aisle once, in the order it is walked. */
export type AisleOrder = readonly AisleId[];

export const STANDARD_ORDER: AisleOrder = AISLES.map(aisle => aisle.id);

const IDS = new Set<unknown>(STANDARD_ORDER);

/**
 * The order kept as `value`, or the standard one when there is none. What is kept may be older
 * than the aisles: an unknown or repeated id is dropped, and an aisle it lacks goes last.
 */
export function readOrder(value: unknown): AisleOrder {
  const kept = Array.isArray(value) ? value.filter((id): id is AisleId => IDS.has(id)) : [];
  return [...new Set([...kept, ...STANDARD_ORDER])];
}

export const isStandard = (order: AisleOrder) => order.every((id, at) => id === STANDARD_ORDER[at]);

/** The order with one aisle a step earlier or later. At either end nothing moves. */
export function moveAisle(order: AisleOrder, id: AisleId, step: -1 | 1): AisleOrder {
  const from = order.indexOf(id);
  const to = from + step;
  if (from < 0 || to < 0 || to >= order.length) return order;
  const moved = [...order];
  [moved[from], moved[to]] = [moved[to], moved[from]];
  return moved;
}
