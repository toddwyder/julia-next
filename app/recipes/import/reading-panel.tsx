'use client';

import { useEffect, useRef } from 'react';

import { shareWords } from '../../../lib/import-review';
import { scaledReading } from '../../../lib/scaled-recipe';
import type { IngredientEdit } from '../../../lib/recipe-edit';
import { isHeading, linesOf, type Reading } from '../../../lib/recipe-reading/shape';
import { readingFlags } from '../../../lib/recipe-reading/whole-amounts';
import styles from '../recipes.module.css';
import IngredientFields from './ingredient-fields';

const words = (text: string): Map<number, string> => new Map(linesOf(text).map((line: { line: number; text: string }) => [line.line, line.text] as const));

type Flag = { list: string; line: number; text: string };

function Flags({ flags }: { flags: Flag[] }) {
  return flags.map((flag, index) => <p key={index} className={styles.readingFlag}>{flag.text}</p>);
}

/**
 * What the AI read, each line under the words it was read from, to be checked
 * and put right before Keep. `edited` is the reading with the changes laid over
 * it, which is what is flagged, shown under the steps and saved.
 */
type Props = {
  reading: Reading; edited: Reading; edits: Record<string, IngredientEdit>; badAmounts: string[];
  onEdit: (id: string, changes: IngredientEdit) => void; locked: boolean;
  text: { ingredients: string; steps: string }; standIn: boolean; stale: boolean;
};

export default function ReadingPanel({ reading, edited, edits, badAmounts, onEdit, locked, text, standIn, stale }: Props) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    // The answer arrives on its own, so it must not pull someone out of a box.
    if (document.activeElement?.matches('input, textarea')) return;
    heading.current?.focus({ preventScroll: true });
    heading.current?.scrollIntoView({ block: 'start' });
  }, [reading]);

  const ingredientWords = words(text.ingredients);
  const stepWords = words(text.steps);
  const flags = readingFlags(edited, text) as Flag[];
  const flagsOn = (list: string, line: number) => flags.filter(flag => flag.list === list && flag.line === line);
  const amounts = scaledReading(edited, 1);
  const names = new Map(edited.ingredients.map(({ id, name }) => [id, name] as const));

  return <section className={styles.reading} aria-labelledby="reading-heading" data-testid="reading">
    <h2 id="reading-heading" ref={heading} tabIndex={-1}>How Julia read it</h2>
    {stale ? <p className={styles.importAlert} role="alert">You changed the ingredients or the preparation after this. It is out of date and will not be saved, and neither will any changes you made here.</p> : null}
    {standIn ? <p className={styles.importAlert}>These answers are made up by a stand-in, not by an AI.</p> : null}
    <p>Each line is shown as written, with what Julia read under it. Put right anything that is wrong. The red flags are only a helper: they can miss mistakes and can point at lines that are fine.</p>

    <h3>Ingredients</h3>
    <ul className={styles.readingLines}>
      {edited.ingredients.map(ingredient => {
        const flagged = flagsOn('ingredients', ingredient.line);
        const written = ingredientWords.get(ingredient.line);
        if (isHeading(ingredient)) return <li key={ingredient.id} data-flagged={flagged.length ? '' : undefined}>
          <p className={styles.readingHeading}>{written}</p>
          <Flags flags={flagged} />
        </li>;
        const edit = edits[ingredient.id] ?? {};
        const bad = badAmounts.includes(ingredient.id);
        return <li key={ingredient.id} data-flagged={flagged.length || bad ? '' : undefined}>
          <p className={styles.readingWritten}>{written}</p>
          <IngredientFields label={written!} ingredient={ingredient} edit={edit} icon={ingredient.icon} bad={bad} disabled={locked} onChange={changes => onEdit(ingredient.id, changes)} />
          {ingredient.notes ? <p className={styles.readingNotes}>Note: {ingredient.notes}</p> : null}
          {bad ? <p className={styles.readingFlag}>Write the amount as a number, such as 2 or 1/2, or leave it empty.</p> : null}
          <Flags flags={flagged} />
        </li>;
      })}
    </ul>

    <h3>Preparation</h3>
    <ol className={styles.readingSteps}>
      {edited.steps.map(step => {
        const rows = amounts.steps.get(`written-${step.line}`)!;
        return <li key={step.line}>
          <p>{stepWords.get(step.line)}</p>
          {step.uses.length ? <ul>
            {step.uses.map((use, index) => <li key={index}>
              <strong>{names.get(use.ingredientId)}</strong>: {shareWords(use.share)}{rows[index].amount ? ` (${rows[index].amount})` : ''}
            </li>)}
          </ul> : <p className={styles.readingBlank}>No ingredients</p>}
          <Flags flags={flagsOn('steps', step.line)} />
        </li>;
      })}
    </ol>
  </section>;
}
