// One reading of an ingredient line: what each figure in it is, and where it stands.
// A correction changes the figures this is sure of and nothing else.

import { agreeWord, COUNTING, NUMBER, numberOf, SIZE_UNITS, SPOKEN_NUMBER, UNIT_WORDS } from './scale.ts';
import { unitOf, type Unit } from './units.ts';

/** `same` is the total again in another measure; `unsure` is left as it is written, like all but these two. */
export type Role = 'total' | 'same' | 'extra' | 'share' | 'size' | 'choice' | 'unsure';
export type Span = { start: number; end: number };
export type Figure = Span & {
  role: Role;
  /** The number or range alone. Empty where a line gives the size of one and no count: "14-oz can". */
  number: Span;
  value: number;
  high: number | null;
  /** The word of the unit, without its full stop. It may stand away from the number: "2 garlic cloves". */
  word: (Span & { text: string }) | null;
};

const COUNTS = [...Object.entries(COUNTING).flat(), 'boxes', 'box', 'leaf', 'leaves', 'clove', 'cloves', 'piece', 'pieces', 'slice', 'slices', 'stick', 'sticks', 'sprig', 'sprigs', 'rib', 'ribs', 'stalk', 'stalks'];
const WORDS = String.raw`(?:${UNIT_WORDS}|${[...COUNTS].sort((a, b) => b.length - a.length).join('|')})(?![\p{L}]|-size)`;
// "1 and ½", "1 and a half": one number said with a word in it.
const AND = String.raw`\d+\s+and\s+(?:\d+/\d+|[½¼¾⅓⅔⅛]|a\s+(?:half|quarter)(?![\p{L}]))`;
const ONE = String.raw`(?:${AND}|${NUMBER}|${SPOKEN_NUMBER}|(?<![\p{L}])(?:half(?:\s+an?)?|an?(?=\s+(?:(?:small|medium|large|big|good|heaping|generous|scant)\s+)?(?:${WORDS})))(?![\p{L}]))`;
const NUMBERS = new RegExp(String.raw`(?<![\p{L}\p{N}]|\p{N}[./])(${ONE})(?:(?:\s*[-–—]\s*|\s+(?:to|or)\s+)(${ONE}))?(?![%\p{N}]|/\p{N})`, 'giu');
const UNIT_NEXT = new RegExp(String.raw`^(\s*-?\s*)(${WORDS})\.?`, 'iu');
// What may stand before the amount a line opens with.
const LEAD = /^(?:[^\p{L}\p{N}½¼¾⅓⅔⅛⅜⅝⅞⅙⅚⅕⅖⅗⅘(.]|\.(?!\d))*(?:(?:about|approximately|approx\.?|around|roughly|scant|heaping|generous|a(?=\s+(?:scant|heaping|generous)))\s+|(?:juice|zest)\s+(?:from|of)\s+)*/iu;
// What may stand between a count and its unit and is no part of either: "(14 oz)", "14-oz", "7\"", "heaping".
const BETWEEN = new RegExp(String.raw`^(?:\s*\([^)]*\)|\s*[x×]|\s*(?:heaping|heaped|scant|rounded|level|packed|generous|good|large|small|medium|big)(?![\p{L}])|\s*(?:\d+\s+)?[\d½¼¾⅓⅔⅛][\d½¼¾⅓⅔⅛./x]*[\s-]?(?:(?:${SIZE_UNITS}|inch(?:es)?|cm|mm)(?![\p{L}])\.?|["″”]))*`, 'iu');
const LENGTH = /^\.?\s*[)\]]?\s*-?\s*(?:(?:inch(?:es)?|cm|mm|thick)(?![\p{L}])|["″°])/iu;
const PER_ONE = /^\.?\s*[)\]]?\s*(?:each|apiece|per)(?![\p{L}])/iu;
const CONTAINER_NEXT = /^\.?\s*[)\]]?\s*(?:cans?|tins?|jars?|bags?|packets?|packages?|packs?|bottles?|box(?:es)?|blocks?)(?![\p{L}])/iu;
const FOR_SOMETHING = /^\.?\s*[([]?\s*(?:(?:for|to)(?![\p{L}])|more(?![\p{L}]))/iu;
const ABOUT = String.raw`(?:(?:about|approximately|approx\.?|around|roughly)\s*)?`;
// How a figure is tied to the total it says again: "/ 240 g", "(240 g", ", about 240 g", "or 240 g".
const TIED = new RegExp(String.raw`(?:^\.?\s*[/=|]|[([]|(?:^|[,;])\s*(?=about|approx|around|roughly))\s*${ABOUT}$|^\.?\s*[,;]\s*$`, 'iu');
const OR = new RegExp(String.raw`(?:^|[^\p{L}])or\s+${ABOUT}$`, 'iu');
const MORE = /\bplus\b|\+|\bmore\b/i;

/** The measure a unit's word names. A stick is butter's, 113 g. */
export function measureOf(word: string | null | undefined): Pick<Unit, 'kind' | 'size'> | null {
  return unitOf(word) ?? (/^sticks?$/i.test(word ?? '') ? { kind: 'weight', size: 113 } : null);
}

/** Whether two words name one unit: "cup" and "cups", "tbsp" and "tablespoon". */
export function sameUnit(one: string | null | undefined, other: string | null | undefined): boolean {
  const [a, b] = [unitOf(one), unitOf(other)];
  if (a && b) return a.kind === b.kind && a.size === b.size;
  return agreeWord((one ?? '').toLowerCase(), 1) === agreeWord((other ?? '').toLowerCase(), 1);
}

const value = (said: string): number => {
  const [whole, part] = said.split(/\s+and\s+/i);
  if (part) return value(whole) + (/half$/i.test(part) ? 0.5 : /quarter$/i.test(part) ? 0.25 : numberOf(part));
  return /^an?$/i.test(said) ? 1 : /^half/i.test(said) ? 0.5 : numberOf(said);
};

/** Every number of `line`, each with the unit written straight after it. */
export function figuresIn(line: string): Figure[] {
  // One character for one, so that places in `text` are places in `line`.
  const text = line.replaceAll('⁄', '/');
  return [...text.matchAll(NUMBERS)].flatMap(found => {
    const [said, low, high] = found;
    // "00 flour" is a grade.
    if (/^0\d/.test(said)) return [];
    const start = found.index;
    let end = start + said.length;
    const number = { start, end };
    // "2 1/2-inch slices" are two slices half an inch thick.
    const parted = /^(\d+)(\s+)(\d+\/\d+|[½¼¾⅓⅔⅛⅜⅝⅞])$/.exec(said);
    if (parted && LENGTH.test(text.slice(end))) {
      const [, count, gap] = parted;
      return [[start, start + count.length, count], [start + count.length + gap.length, end, parted[3]]]
        .map(([from, to, own]) => ({ role: 'unsure' as const, start: from as number, end: to as number, number: { start: from as number, end: to as number }, value: value(own as string), high: null, word: null }));
    }
    const unit = UNIT_NEXT.exec(text.slice(end));
    const word = unit ? { start: end + unit[1].length, end: end + unit[1].length + unit[2].length, text: unit[2] } : null;
    if (unit) end += unit[0].length;
    return [{ role: 'unsure' as const, start, end, number, value: value(low), high: high ? value(high) : null, word }];
  });
}

const base = (figure: Figure) => figure.value * (measureOf(figure.word?.text)?.size ?? 1);

/** The figures that go on from `from` as one amount with it, "1 lb 4 oz" or "50 g + 50 g". */
function joined(line: string, figures: Figure[], from: number): Figure[] {
  const parts = [figures[from]];
  // Shares of a divided amount are also listed: "(50 g; 50 g), divided".
  const joins = /\bdivided\b/i.test(line) ? /^\.?\s*(\+|&|and|plus|to|[-–;,])?\s*$/i : /^\.?\s*(\+|&|and|plus|to|[-–])?\s*$/i;
  const kind = measureOf(figures[from].word?.text)?.kind;
  for (const next of figures.slice(from + 1)) {
    const last = parts.at(-1)!;
    const gap = joins.exec(line.slice(last.end, next.start));
    const measure = measureOf(next.word?.text);
    if (!kind || !gap || measure?.kind !== kind || FOR_SOMETHING.test(line.slice(next.end)) || PER_ONE.test(line.slice(next.end))) break;
    if (!gap[1] && measure.size >= measureOf(last.word!.text)!.size) break;
    parts.push(next);
  }
  return parts;
}

/** The amount in base units that `parts` come to: a range counts at its low end. */
const sum = (line: string, parts: Figure[]) => parts.reduce((total, part, at) =>
  (at && /(?:\bto\b|[-–])\s*$/i.test(line.slice(0, part.start)) ? total : total + base(part)), 0);

/** The amount the line opens with or, failing that, the one figure further in that is the row's. */
function totalOf(line: string, figures: Figure[], row: Row): number {
  const lead = LEAD.exec(line)![0].length;
  const first = figures.findIndex(figure => figure.start === lead);
  // "1-inch piece ginger (15 g)": the length is no amount of a weight or a volume.
  if (first >= 0 && !(unitOf(row.unit) && LENGTH.test(line.slice(figures[first].number.end)))) return first;
  if (row.quantity === null) return -1;
  const matching = figures.flatMap((figure, at) => {
    const unit = figure.word?.text ?? null;
    const said = Math.abs(figure.value - row.quantity!) < 0.01 && (unit ? sameUnit(unit, row.unit) : !unitOf(row.unit));
    return said && !LENGTH.test(line.slice(figure.number.end)) ? [at] : [];
  });
  return matching.length === 1 ? matching[0] : -1;
}

/** The count word further on: "2 garlic cloves", "2 (30 g) tablespoons". */
function wordAfter(line: string, figure: Figure, row: Row): Figure['word'] {
  const from = figure.number.end + BETWEEN.exec(line.slice(figure.number.end))![0].length;
  const unit = UNIT_NEXT.exec(line.slice(from));
  if (unit) return { start: from + unit[1].length, end: from + unit[1].length + unit[2].length, text: unit[2] };
  // A count word after another number is that number's: "1 onion cut in 8 pieces".
  const near = /^(?:[^,;()\d]|\([^)]*\))*/.exec(line.slice(from))![0];
  // "thumb-size" is how big, not what is counted.
  const count = [...near.matchAll(/\p{L}+/gu)].slice(0, 4).find(({ 0: word, index }) => COUNTS.includes(word.toLowerCase())
    && !near.startsWith('-size', index + word.length) && (!row.unit || sameUnit(word, row.unit)));
  return count ? { start: from + count.index, end: from + count.index + count[0].length, text: count[0] } : null;
}

export type Row = { quantity: number | null; unit: string | null };

/**
 * `line` with each of its figures given a role. The roles come from the line's
 * own words, so a total Julia misread still takes its other measures with it.
 */
export function readLine(line: string, row: Row): Figure[] {
  const figures = figuresIn(line);
  const at = totalOf(line, figures, row);
  if (at < 0) return figures;
  let total = figures[at];
  const sizeOfOne = LENGTH.test(line.slice(total.number.end)) || line.slice(total.number.end, total.word?.start ?? total.number.end).startsWith('-');
  if (sizeOfOne && !unitOf(row.unit)) {
    // "14-oz can": one of them, which the line does not write.
    const { start } = total;
    total = { role: 'total', start, end: start, number: { start, end: start }, value: 1, high: null, word: null };
    total.word = wordAfter(line, { ...total, number: { start: figures[at].end, end: figures[at].end } }, row);
    figures.splice(at, 0, total);
  } else if (!total.word) {
    total.word = wordAfter(line, total, row);
  }
  total.role = 'total';
  const measure = measureOf(total.word?.text);
  const divided = /\bdivided\b/i.test(line);
  // "1 cup plus 2 tbsp" is one amount, unless the recipe shares it out.
  const parts = measure && total.end > total.number.end && !divided ? joined(line, figures, at) : [total];
  for (const part of parts) part.role = 'total';
  const amount = sum(line, parts);
  let tied = parts.at(-1)!.end;
  for (let next = at + (sizeOfOne && !unitOf(row.unit) ? 1 : parts.length); next < figures.length;) {
    const figure = figures[next];
    const group = joined(line, figures, next);
    const after = line.slice(group.at(-1)!.end);
    const own = measureOf(figure.word?.text);
    const gap = line.slice(tied, figure.start);
    const or = OR.test(gap);
    // "cocoa or 30 g carob": words on both sides of "or" name another thing.
    const another = or && /\p{L}.*\bor\b/iu.test(gap) && /^\.?\s*(?!total)\p{L}/iu.test(after);
    const role: Role = LENGTH.test(line.slice(figure.number.end)) || PER_ONE.test(after) || CONTAINER_NEXT.test(after)
      || line.slice(figure.number.end).startsWith('-') ? 'size'
      : FOR_SOMETHING.test(after) || MORE.test(line.slice(parts.at(-1)!.end, figure.start)) ? 'extra'
        : divided && group.length > 1 ? 'share'
          : another ? 'choice'
            : measure && own && (or || TIED.test(gap))
              && (own.kind !== measure.kind || Math.abs(sum(line, group) - amount) < amount * 0.18) ? 'same' : 'unsure';
    for (const part of group) part.role = role;
    if (role === 'same') tied = group.at(-1)!.end;
    next += group.length;
  }
  return figures;
}

// What ties a figure to the words before it, and goes with it.
const BEFORE = /(?:\s*(?:[/=|,;+&]|(?<![\p{L}])(?:or|and|plus|to|about|approximately|approx\.?|around|roughly))(?![\p{L}]))+\s*$/iu;

/** `text` without the figures at `spans`, and without what only joined them to it. */
export function without(text: string, spans: Span[]): string {
  for (const { start, end } of [...spans].sort((a, b) => b.start - a.start)) {
    let head = text.slice(0, start).replace(BEFORE, '').replace(/\s+$/, '');
    let tail = text.slice(end).replace(/^\.?(?:\s+total(?![\p{L}]))?/iu, '');
    if (/[([]$/.test(head)) {
      tail = tail.replace(/^\s*(?:[,;/|+&]|(?:or|and|plus)(?![\p{L}]))?\s*/iu, '');
      // Brackets with nothing left in them go too.
      if (/^[)\]]/.test(tail)) [head, tail] = [head.slice(0, -1).trimEnd(), tail.slice(1)];
    } else if (head && !/^[\s,;.)\]/]/.test(tail) && tail) {
      head += ' ';
    }
    text = head ? head + tail : tail.replace(/^[\s,;]+/, '');
  }
  return text;
}
