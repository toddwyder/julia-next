'use client';

import { useEffect, useRef } from 'react';

import { amountText, shareWords } from '../../../lib/import-review';
import { readingAmounts } from '../../../lib/recipe-display';
import { isHeading, linesOf } from '../../../lib/recipe-reading/shape';
import { flagsFor } from '../../../lib/recipe-reading/validate';
import styles from '../recipes.module.css';
import IconPicker from './icon-picker';

const words = text => new Map(linesOf(text).map(line => [line.line, line.text]));

function Flags({ flags }) {
  return flags.map((flag, index) => <p key={index} className={styles.readingFlag}>{flag.text}</p>);
}

/**
 * What the AI read, each line under the words it was read from, to be checked
 * and put right before Keep. `edited` is the reading with the changes laid over
 * it, which is what is flagged, shown under the steps and saved.
 */
export default function ReadingPanel({ reading, edited, edits, badAmounts, onEdit, locked, text, standIn, stale }) {
  const heading = useRef(null);
  useEffect(() => {
    // The answer arrives on its own, so it must not pull someone out of a box.
    if (document.activeElement?.matches('input, textarea')) return;
    heading.current?.focus({ preventScroll: true });
    heading.current?.scrollIntoView({ block: 'start' });
  }, [reading]);

  const ingredientWords = words(text.ingredients);
  const stepWords = words(text.steps);
  const flags = flagsFor(edited, text);
  const flagsOn = (list, line) => flags.filter(flag => flag.list === list && flag.line === line);
  const amounts = readingAmounts(edited);
  const names = new Map(edited.ingredients.map(({ id, name }) => [id, name]));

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
        const change = changes => onEdit(ingredient.id, changes);
        const box = (name, label, value, props) => <label className={styles[`reading${label}`]}>{label}
          <input type="text" autoComplete="off" value={value} onChange={event => change({ [name]: event.target.value })} {...props} />
        </label>;
        return <li key={ingredient.id} data-flagged={flagged.length || bad ? '' : undefined}>
          <p className={styles.readingWritten}>{written}</p>
          <fieldset className={styles.readingFields} disabled={locked} aria-label={written}>
            <IconPicker icon={ingredient.icon} onPick={icon => change({ icon })} />
            {box('quantity', 'Amount', edit.quantity ?? amountText(ingredient.quantity), { id: `reading-amount-${ingredient.id}`, 'aria-invalid': bad || undefined })}
            {box('unit', 'Unit', edit.unit ?? ingredient.unit ?? '', { maxLength: 40, autoCapitalize: 'off' })}
            {box('name', 'Name', edit.name ?? ingredient.name, { maxLength: 200 })}
          </fieldset>
          {ingredient.notes ? <p className={styles.readingNotes}>Note: {ingredient.notes}</p> : null}
          {bad ? <p className={styles.readingFlag}>Write the amount as a number, such as 2 or 1/2, or leave it empty.</p> : null}
          <Flags flags={flagged} />
        </li>;
      })}
    </ul>

    <h3>Preparation</h3>
    <ol className={styles.readingSteps}>
      {edited.steps.map(step => {
        const rows = amounts.steps.get(`written-${step.line}`);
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
