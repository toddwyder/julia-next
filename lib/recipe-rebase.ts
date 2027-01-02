// One person's edit, made again on a newer copy of the recipe. Only what they
// changed is carried over: a title, one box of one ingredient, one step's words,
// a line added or removed.

import { amountText, openedNote } from './import-review.ts';
import { enteredYield } from './servings.ts';
import type { Draft, IngredientEdit, IngredientRow } from './recipe-edit.ts';

type Row = { key: string; words: string };

/**
 * For each row of `one`, its place in `other`: the lines with the same words in
 * order, then, between two of those, the changed lines one for one.
 */
function pair(one: Row[], other: Row[]): Map<string, number> {
  const length = one.map(() => Array.from({ length: other.length }, () => 0));
  const at = (i: number, j: number) => length[i]?.[j] ?? 0;
  for (let i = one.length - 1; i >= 0; i--) {
    for (let j = other.length - 1; j >= 0; j--) length[i][j] = one[i].words === other[j].words ? at(i + 1, j + 1) + 1 : Math.max(at(i + 1, j), at(i, j + 1));
  }
  const places = new Map<string, number>();
  let gap: [number, number] = [0, 0];
  const fill = (i: number, j: number) => {
    for (let k = 0; gap[0] + k < i && gap[1] + k < j; k++) places.set(one[gap[0] + k].key, gap[1] + k);
  };
  for (let i = 0, j = 0; i < one.length && j < other.length;) {
    if (one[i].words === other[j].words) {
      fill(i, j);
      places.set(one[i].key, j);
      gap = [++i, ++j];
    } else if (at(i + 1, j) >= at(i, j + 1)) i++;
    else j++;
  }
  fill(one.length, other.length);
  return places;
}

/** The boxes of one ingredient that the person left different from what they opened. */
function changedBoxes(row: IngredientRow, edit: IngredientEdit = {}): IngredientEdit {
  const read = row.read!;
  const was = { quantity: amountText(read.quantity), unit: read.unit ?? '', name: read.name, notes: openedNote(read, row.words) ?? '', icon: read.icon };
  return Object.fromEntries(Object.entries(edit).filter(([box, value]) => value !== was[box as keyof typeof was])) as IngredientEdit;
}

/** `current` with the changes made from `opened` to `mine`. */
export function rebase(opened: Draft, mine: Draft, current: Draft): Draft {
  const title = mine.title === opened.title ? current.title : mine.title;
  const edits: Draft['edits'] = {};

  const ingredients = [...current.ingredients];
  const places = pair(opened.ingredients, current.ingredients);
  for (const was of opened.ingredients) {
    // What Julia read keeps its id however the line moves.
    const place = was.read && current.hasReading ? current.ingredients.findIndex(row => row.read?.id === was.read!.id) : places.get(was.key) ?? -1;
    const theirs = current.ingredients[place];
    const row = mine.ingredients.find(item => item.key === was.key);
    const boxes = row?.read ? changedBoxes(was, mine.edits[row.read.id]) : {};
    const changed = !row || row.words !== was.words || Object.keys(boxes).length > 0;
    if (!changed) continue;
    if (!theirs) {
      // They removed what this person changed: the last Save wins, so it comes back.
      if (row) {
        ingredients.push({ ...row, added: true });
        if (row.read) edits[row.read.id] = mine.edits[row.read.id] ?? {};
      }
    } else if (!row) ingredients.splice(ingredients.indexOf(theirs), 1);
    else {
      if (row.words !== was.words) ingredients[ingredients.indexOf(theirs)] = { ...theirs, words: row.words };
      if (theirs.read && Object.keys(boxes).length) edits[theirs.read.id] = boxes;
    }
  }
  for (const row of mine.ingredients.filter(item => item.added)) {
    ingredients.push(row);
    if (row.read && mine.edits[row.read.id]) edits[row.read.id] = mine.edits[row.read.id];
  }

  const steps = [...current.steps];
  const stepPlaces = pair(opened.steps, current.steps);
  for (const was of opened.steps) {
    const theirs = current.steps[stepPlaces.get(was.key) ?? -1];
    const row = mine.steps.find(item => item.key === was.key);
    if (row && row.words === was.words) continue;
    if (!theirs) {
      if (row) steps.push(row);
    } else if (!row) steps.splice(steps.indexOf(theirs), 1);
    else steps[steps.indexOf(theirs)] = { ...theirs, words: row.words };
  }
  steps.push(...mine.steps.filter(row => !opened.steps.some(was => was.key === row.key)));

  // An entered number goes into the words as they are now, so it loses their "about" too.
  const servings = mine.servings === opened.servings ? current.servings : mine.servings;
  const entered = mine.servings === opened.servings ? undefined : enteredYield(current.yield, mine.servings);
  // The time this person left alone is the one stored now; one they typed or emptied replaces it.
  const time = mine.time === opened.time ? current.time : mine.time;
  return { ...current, title, yield: entered === undefined ? current.yield : entered, servings, time, ingredients, steps, edits };
}
