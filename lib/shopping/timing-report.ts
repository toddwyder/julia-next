// What may be reported of a shopping-list change's timing (lib/shopping/timing.ts): numbers and the
// words below only, so that nothing typed on the list can reach Axiom.
export type TimingHalf = Record<string, string | number>;

const WORDS: Record<string, string[]> = {
  kind: ['sent', 'heard', 'looked'], op: ['add', 'tick', 'untick', 'remove'], way: ['first', 'open', 'return'],
  mark: ['offline', 'hidden', 'no-clock'], link: ['auto', 'long-polling'],
};
const NUMBERS = ['made', 'tap', 'took', 'at', 'screen', 'since', 'age', 'rtt'];
export const TIMING_FIELDS = [...Object.keys(WORDS), ...NUMBERS];

/** The halves with their known fields, or null when anything else was sent. */
export function parseTiming(given: unknown): TimingHalf[] | null {
  if (!Array.isArray(given) || !given.length || given.length > 50) return null;
  const halves = given.map(one => {
    const half: TimingHalf = {};
    for (const [name, value] of Object.entries(one && typeof one === 'object' ? one : {})) {
      const word = Object.hasOwn(WORDS, name) && WORDS[name].includes(value as string);
      // Below nothing is let in: a clock a little behind can make a short time read so.
      const number = NUMBERS.includes(name) && Number.isInteger(value) && Math.abs(value as number) <= 1e13;
      if (!word && !number) return null;
      half[name] = value as string | number;
    }
    return half.kind && half.op && half.made !== undefined ? half : null;
  });
  return halves.every(Boolean) ? halves as TimingHalf[] : null;
}
